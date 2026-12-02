//! Canonical JSON for hashing: keys sorted, no whitespace, numbers printed the
//! way `JSON.stringify` prints them, so a browser can recompute the same bytes
//! with `JSON.stringify` over sorted keys and WebCrypto.
use serde_json::Value;
use sha2::{Digest, Sha256};

/// ECMAScript `Number::toString` for finite doubles.
pub fn js_number(x: f64) -> String {
    if x == 0.0 {
        return "0".into();
    }
    let sign = if x < 0.0 { "-" } else { "" };
    let sci = format!("{:e}", x.abs()); // shortest round-trip digits, e.g. 1.2345e-5
    let (mantissa, exp) = sci.split_once('e').expect("exponent");
    let digits: String = mantissa.chars().filter(|c| *c != '.').collect();
    let k = digits.len() as i32;
    let n = exp.parse::<i32>().expect("exp") + 1;
    let body = if k <= n && n <= 21 {
        format!("{digits}{}", "0".repeat((n - k) as usize))
    } else if 0 < n && n <= 21 {
        format!("{}.{}", &digits[..n as usize], &digits[n as usize..])
    } else if -6 < n && n <= 0 {
        format!("0.{}{digits}", "0".repeat((-n) as usize))
    } else {
        let e = n - 1;
        let es = format!("{}{}", if e < 0 { "-" } else { "+" }, e.abs());
        if k == 1 { format!("{digits}e{es}") } else { format!("{}.{}e{es}", &digits[..1], &digits[1..]) }
    };
    format!("{sign}{body}")
}

fn write(v: &Value, out: &mut String) {
    match v {
        Value::Null => out.push_str("null"),
        Value::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                out.push_str(&i.to_string());
            } else if let Some(u) = n.as_u64() {
                out.push_str(&u.to_string());
            } else {
                let f = n.as_f64().unwrap_or(f64::NAN);
                if f.is_finite() { out.push_str(&js_number(f)) } else { out.push_str("null") }
            }
        }
        Value::String(s) => out.push_str(&serde_json::to_string(s).expect("string")),
        Value::Array(a) => {
            out.push('[');
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write(x, out);
            }
            out.push(']');
        }
        Value::Object(m) => {
            let mut keys: Vec<&String> = m.keys().collect();
            keys.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
            out.push('{');
            for (i, k) in keys.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                out.push_str(&serde_json::to_string(k).expect("key"));
                out.push(':');
                write(&m[*k], out);
            }
            out.push('}');
        }
    }
}

pub fn canonical_string(v: &Value) -> String {
    let mut out = String::new();
    write(v, &mut out);
    out
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

pub fn hash_value(v: &Value) -> String {
    sha256_hex(canonical_string(v).as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn numbers_print_like_javascript() {
        for (x, want) in [
            (1.0, "1"),
            (-0.5, "-0.5"),
            (0.000001, "0.000001"),
            (0.0000001, "1e-7"),
            (123456789.0, "123456789"),
            (1e21, "1e+21"),
            (1.5e300, "1.5e+300"),
            (100.0, "100"),
            (0.1 + 0.2, "0.30000000000000004"),
            (1234.5678, "1234.5678"),
            (1e20, "100000000000000000000"),
            (-1.25e-9, "-1.25e-9"),
        ] {
            assert_eq!(js_number(x), want, "{x}");
        }
    }

    #[test]
    fn keys_are_sorted_and_output_is_compact() {
        let v = json!({"b": [1, 2.5, null], "a": {"z": true, "y": "x\"y"}});
        assert_eq!(canonical_string(&v), r#"{"a":{"y":"x\"y","z":true},"b":[1,2.5,null]}"#);
    }

    #[test]
    fn sha256_matches_the_known_vector() {
        assert_eq!(sha256_hex(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }

    /// Same vector as `web/src/lib/verify.test.ts`: the browser must reproduce this hash.
    #[test]
    fn cross_language_vector() {
        let v = json!({
            "z": [0.1 + 0.2, 1e-7, 123456789.5, 1e21, -0.0, 5, 1.5e300],
            "a": {"é": "ñ\n\"", "b": null, "c": true},
            "m": 100.0
        });
        assert_eq!(
            canonical_string(&v),
            r#"{"a":{"b":null,"c":true,"é":"ñ\n\""},"m":100,"z":[0.30000000000000004,1e-7,123456789.5,1e+21,0,5,1.5e+300]}"#
        );
        assert_eq!(hash_value(&v), "82e315208d8d8757d235cf53f4432b7051788bd7da5f13a06a2fb14a72d90d1d");
    }
}
