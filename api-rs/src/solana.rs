//! Minimal Solana client for one job: write a Memo to DEVNET and read it back.
//! Legacy transaction, ed25519 signature, JSON-RPC over HTTPS. The secret key
//! never leaves this module and is never printed.
use std::{fs, io::{Read, Write}, os::unix::fs::OpenOptionsExt, path::Path, time::Duration};

use base64::Engine;
use ed25519_dalek::{Signer, SigningKey};
use serde_json::{json, Value};

pub const MEMO_PROGRAM: &str = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
pub const DEVNET_RPC: &str = "https://api.devnet.solana.com";

pub struct Keypair {
    key: SigningKey,
}

impl Keypair {
    fn from_seed(seed: [u8; 32]) -> Self {
        Self { key: SigningKey::from_bytes(&seed) }
    }

    pub fn pubkey_bytes(&self) -> [u8; 32] {
        self.key.verifying_key().to_bytes()
    }

    pub fn pubkey(&self) -> String {
        bs58::encode(self.pubkey_bytes()).into_string()
    }

    /// Reads a Solana CLI keypair file: a JSON array of 64 bytes (seed + public key).
    pub fn load(path: &Path) -> Result<Self, String> {
        let text = fs::read_to_string(path).map_err(|e| format!("no se pudo leer el keypair ({}): {e}", path.display()))?;
        let bytes: Vec<u8> = serde_json::from_str(&text).map_err(|_| "el keypair no es un arreglo JSON de bytes".to_string())?;
        if bytes.len() != 64 {
            return Err("el keypair debe tener 64 bytes".into());
        }
        let kp = Self::from_seed(bytes[..32].try_into().expect("32 bytes"));
        if kp.pubkey_bytes()[..] != bytes[32..] {
            return Err("el keypair está dañado (la clave pública no coincide)".into());
        }
        Ok(kp)
    }

    /// Creates a new keypair file with mode 0600. Refuses to overwrite.
    pub fn generate(path: &Path) -> Result<Self, String> {
        let mut seed = [0u8; 32];
        fs::File::open("/dev/urandom").and_then(|mut f| f.read_exact(&mut seed)).map_err(|e| format!("sin entropía: {e}"))?;
        let kp = Self::from_seed(seed);
        let mut bytes = seed.to_vec();
        bytes.extend_from_slice(&kp.pubkey_bytes());
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(path)
            .map_err(|e| format!("no se pudo crear el keypair (¿ya existe?): {e}"))?;
        file.write_all(serde_json::to_string(&bytes).expect("json").as_bytes()).map_err(|e| e.to_string())?;
        Ok(kp)
    }
}

fn compact_u16(mut n: usize, out: &mut Vec<u8>) {
    loop {
        let byte = (n & 0x7f) as u8;
        n >>= 7;
        if n == 0 {
            out.push(byte);
            return;
        }
        out.push(byte | 0x80);
    }
}

fn decode32(b58: &str) -> Result<[u8; 32], String> {
    bs58::decode(b58).into_vec().map_err(|e| e.to_string())?.try_into().map_err(|_| "se esperaban 32 bytes".to_string())
}

/// Legacy message: one signer (the payer), the Memo program, one instruction carrying the memo.
pub fn memo_message(payer: [u8; 32], blockhash: [u8; 32], memo: &[u8]) -> Vec<u8> {
    let program = decode32(MEMO_PROGRAM).expect("memo program id");
    let mut m = vec![1, 0, 1]; // signatures, readonly signed, readonly unsigned
    compact_u16(2, &mut m);
    m.extend_from_slice(&payer);
    m.extend_from_slice(&program);
    m.extend_from_slice(&blockhash);
    compact_u16(1, &mut m); // instructions
    m.push(1); // program id index
    compact_u16(1, &mut m);
    m.push(0); // the payer signs the memo
    compact_u16(memo.len(), &mut m);
    m.extend_from_slice(memo);
    m
}

/// Unsigned transaction (zeroed signature) for layout checks against `simulateTransaction`.
pub fn unsigned_memo_transaction(payer: [u8; 32], blockhash: [u8; 32], memo: &str) -> Vec<u8> {
    let mut tx = vec![1];
    tx.extend_from_slice(&[0u8; 64]);
    tx.extend_from_slice(&memo_message(payer, blockhash, memo.as_bytes()));
    tx
}

pub fn memo_transaction(kp: &Keypair, blockhash: [u8; 32], memo: &str) -> Vec<u8> {
    let message = memo_message(kp.pubkey_bytes(), blockhash, memo.as_bytes());
    let signature = kp.key.sign(&message).to_bytes();
    let mut tx = vec![1];
    tx.extend_from_slice(&signature);
    tx.extend_from_slice(&message);
    tx
}

pub struct Rpc {
    url: String,
    http: reqwest::Client,
}

impl Rpc {
    pub fn new(url: &str) -> Self {
        Self { url: url.to_string(), http: reqwest::Client::builder().timeout(Duration::from_secs(30)).build().expect("http client") }
    }

    async fn call(&self, method: &str, params: Value) -> Result<Value, String> {
        let body = json!({"jsonrpc": "2.0", "id": 1, "method": method, "params": params});
        let response = self.http.post(&self.url).json(&body).send().await.map_err(|e| e.without_url().to_string())?;
        let status = response.status();
        let value: Value = response.json().await.map_err(|e| format!("respuesta inválida ({status}): {}", e.without_url()))?;
        if let Some(err) = value.get("error") {
            return Err(err.get("message").and_then(Value::as_str).unwrap_or("error de RPC").to_string());
        }
        value.get("result").cloned().ok_or_else(|| "el RPC no devolvió resultado".to_string())
    }

    pub async fn latest_blockhash(&self) -> Result<[u8; 32], String> {
        let r = self.call("getLatestBlockhash", json!([{"commitment": "finalized"}])).await?;
        decode32(r["value"]["blockhash"].as_str().ok_or("sin blockhash")?)
    }

    pub async fn balance(&self, pubkey: &str) -> Result<u64, String> {
        let r = self.call("getBalance", json!([pubkey, {"commitment": "confirmed"}])).await?;
        r["value"].as_u64().ok_or_else(|| "sin balance".to_string())
    }

    pub async fn airdrop(&self, pubkey: &str, lamports: u64) -> Result<String, String> {
        let r = self.call("requestAirdrop", json!([pubkey, lamports])).await?;
        r.as_str().map(str::to_string).ok_or_else(|| "sin firma".to_string())
    }

    pub async fn send(&self, tx: &[u8]) -> Result<String, String> {
        let encoded = base64::engine::general_purpose::STANDARD.encode(tx);
        let r = self.call("sendTransaction", json!([encoded, {"encoding": "base64", "preflightCommitment": "confirmed"}])).await?;
        r.as_str().map(str::to_string).ok_or_else(|| "sin firma".to_string())
    }

    /// Waits for `confirmed` or `finalized`; returns the slot.
    pub async fn confirm(&self, signature: &str, timeout: Duration) -> Result<u64, String> {
        let started = std::time::Instant::now();
        loop {
            let r = self.call("getSignatureStatuses", json!([[signature], {"searchTransactionHistory": true}])).await?;
            let status = &r["value"][0];
            if !status.is_null() {
                if !status["err"].is_null() {
                    return Err(format!("la transacción falló: {}", status["err"]));
                }
                if matches!(status["confirmationStatus"].as_str(), Some("confirmed" | "finalized")) {
                    return Ok(status["slot"].as_u64().unwrap_or(0));
                }
            }
            if started.elapsed() > timeout {
                return Err("tiempo agotado esperando la confirmación".into());
            }
            tokio::time::sleep(Duration::from_secs(2)).await;
        }
    }

    /// A funded devnet account (a validator identity), used only to simulate the layout.
    pub async fn some_funded_account(&self) -> Result<[u8; 32], String> {
        let r = self.call("getVoteAccounts", json!([{"commitment": "confirmed"}])).await?;
        let node = r["current"][0]["nodePubkey"].as_str().ok_or("sin validadores")?;
        decode32(node)
    }

    /// Simulates an unsigned transaction without checking signatures; returns the program logs.
    pub async fn simulate_unsigned(&self, tx: &[u8]) -> Result<Vec<String>, String> {
        let encoded = base64::engine::general_purpose::STANDARD.encode(tx);
        let r = self.call("simulateTransaction", json!([encoded, {"encoding": "base64", "sigVerify": false, "replaceRecentBlockhash": true, "commitment": "confirmed"}])).await?;
        if !r["value"]["err"].is_null() {
            return Err(format!("la simulación falló: {}", r["value"]["err"]));
        }
        Ok(r["value"]["logs"].as_array().map(|l| l.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default())
    }

    pub async fn transaction(&self, signature: &str) -> Result<Value, String> {
        self.call("getTransaction", json!([signature, {"encoding": "jsonParsed", "commitment": "confirmed", "maxSupportedTransactionVersion": 0}])).await
    }
}

/// The memo text of the first Memo instruction in a `jsonParsed` transaction.
pub fn memo_of(tx: &Value) -> Option<String> {
    tx["transaction"]["message"]["instructions"]
        .as_array()?
        .iter()
        .find(|i| i["programId"] == MEMO_PROGRAM)
        .and_then(|i| i["parsed"].as_str())
        .map(str::to_string)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compact_u16_matches_the_wire_format() {
        let enc = |n| {
            let mut v = vec![];
            compact_u16(n, &mut v);
            v
        };
        assert_eq!(enc(0), [0]);
        assert_eq!(enc(127), [0x7f]);
        assert_eq!(enc(128), [0x80, 0x01]);
        assert_eq!(enc(300), [0xac, 0x02]);
    }

    #[test]
    fn memo_transaction_has_the_legacy_layout_and_a_valid_signature() {
        use ed25519_dalek::{Signature, Verifier};
        let kp = Keypair::from_seed([7u8; 32]);
        let memo = "247macro:v1:abc";
        let tx = memo_transaction(&kp, [9u8; 32], memo);
        assert_eq!(tx[0], 1);
        let sig = Signature::from_bytes(tx[1..65].try_into().unwrap());
        let message = &tx[65..];
        assert!(kp.key.verifying_key().verify(message, &sig).is_ok());
        assert_eq!(&message[..3], &[1, 0, 1]);
        assert_eq!(message[3], 2);
        assert_eq!(&message[4..36], &kp.pubkey_bytes());
        assert_eq!(&message[36..68], &decode32(MEMO_PROGRAM).unwrap());
        assert_eq!(&message[68..100], &[9u8; 32]);
        assert_eq!(&message[100..105], &[1, 1, 1, 0, memo.len() as u8]);
        assert_eq!(&message[105..], memo.as_bytes());
    }

    #[test]
    fn the_memo_program_id_is_32_bytes() {
        assert!(decode32(MEMO_PROGRAM).is_ok());
    }
}
