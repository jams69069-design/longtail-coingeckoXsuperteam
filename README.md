# 24/7 Macro

**Wall Street closes. Solana doesn't.**

**[Open the live demo](#)** · [Off-Hours Gap Monitor](#) · [Treasury Risk Score](#) · [Latest weekend bulletin](#) · [Demo video (3 min)](#)

<!-- Hero images: one weekend gap card and one treasury risk card, each linking to its provenance file in data/. -->

24/7 Macro tracks two places where traditional finance and Solana meet. The first is **tokenized stocks, ETFs and commodities**, which keep trading on Solana after the NYSE closes. The second is **public companies holding BTC, ETH or SOL** on their balance sheets. For each tokenized asset it shows how far the Solana price has moved since the last market close, and whether that move held when Wall Street reopened. For each company it shows how far its coin can fall before the holding is worth less than the company paid for it.

Built for **Long Tail: a CoinGecko API Hackathon on Solana** (Superteam Earn, 1–15 December 2026), track **Analytics, Data & Media**.

### Try one weekend

> _To be filled with a real recorded weekend before submission. No sample numbers are shown until they come from a saved CoinGecko response._
>
> On **[date]**, the NYSE closed at 16:00 ET and **[asset]** kept trading on Solana. By Sunday night its tokenized price was **[x]%** away from Friday's close, off-hours liquidity had dropped **[y]%**, and the issuers disagreed by up to **[z]%**. On Monday at 09:30 ET the stock opened **[w]%** from the price Solana implied. [Replay the weekend](#) · [Download the evidence CSV](#) · [Check the anchoring transaction](#)

## What you can do with it

### Off-Hours Gap Monitor
Pick any tokenized stock, ETF or commodity with liquidity on Solana and see:

- **Gap vs last close:** the current Solana price compared with the asset's price at the last NYSE regular-session close.
- **Issuer parity:** when several issuers tokenize the same asset, how far each token's price is from the group median.
- **Off-hours liquidity:** pool liquidity and trade count on Solana during weekends and after-hours, compared with market hours.
- **Monday check:** whether the weekend tokenized price (Sunday 23:00 ET) anticipated the tokenized price at 10:00 ET on Monday. The recorder logs it live and the [backfill](#weekend-backfill-and-the-monday-check-scoreboard) scores the past weekends in public.

### Treasury Risk Score
Pick any company or government with a crypto treasury on CoinGecko and see:

- **Cushion:** how far BTC, ETH or SOL can fall before the holding goes below its average purchase price.
- **Cushion in standard deviations:** that distance divided by the coin's recent volatility, so the same 30% cushion counts for more on BTC than on a more volatile coin.
- **Context:** how much of the company's value is crypto, its mNAV (market cap divided by the value of its crypto) and whether it has been buying or selling over the last 30 days.
- **A 0–100 score** that lists the factors driving it, with every component visible.

### Bulletins and cards
- **Automatic bulletins** at the NYSE open (09:30 ET), the NYSE close (16:00 ET) and every weekend: biggest gaps, parity breaks, liquidity drops and treasury risk changes.
- **Cards per asset and per company**, sized for X and LinkedIn, plus alerts when a gap or parity break crosses a threshold.
- **Copy, PNG and CSV exports.** The CSV includes every price observation, the capture time and the exact API URL used.

## Reproduce the numbers

**Session close:** the tokenized asset's price at the last NYSE regular-session close (16:00 ET), using the NYSE calendar with holidays for 2025–2026.

```
gap          = 100 × (price_now − session_close) / session_close
parity_break = 100 × (price_issuer − median_price_all_issuers) / median_price_all_issuers
liquidity    = off-hours (liquidity, trade count) / same metrics during the last regular session
monday_check = 100 × (monday_open − weekend_implied) / weekend_implied
```

`weekend_implied` and `monday_open` are both **tokenized prices** from CoinGecko's hourly `/rwas/{id}/market_chart`: `weekend_implied` is the price at **Sunday 23:00 ET** and `monday_open` the price at **10:00 ET on the first trading day of the week** (Monday, or Tuesday after a Monday holiday). 10:00 ET is a proxy for the open: it is the first hourly point after 09:30 ET and it uses no source other than the tokenized price. A point only counts if it is within one hour of its target. The NYSE calendar (including holidays) decides which day that is.

An asset is marked **"not enough data"** instead of getting a number unless it has a Monday check, the trades request succeeded (an answered-but-empty list is a known zero, so it still fails the next test) and it has at least 20 off-session trades. Trades are summed over **all** Solana mints of the asset (`/onchain/networks/solana/tokens/{mint}/trades`, last page).

**Which assets:** the top 8 tokenized RWAs by volume plus two pinned ones, tokenized MSTR (`microstrategy`) and COIN (`coinbase`), so the desk and the treasury section line up.

**Treasury Risk Score**

```
cushion       = 1 − average_entry_price / current_price
sigma_cushion = cushion / (30-day realized volatility × √horizon)
company_value = m_nav × total_treasury_value_usd            # CoinGecko /public_treasury/{entity_id}
exposure      = crypto holdings value / company_value
mnav          = m_nav                                       # as reported by CoinGecko
flow          = 30-day change in holdings

score (0–100, higher = more fragile) = weighted mix of the four drivers below
```

Drivers, each in [0, 1]:

```
sigma driver    = 1 / (1 + e^(sigma_cushion / 3))     # 0.5 at the entry price; →1 the deeper under water; →0 with a big cushion
exposure driver = clamp(exposure, 0, 1)
mnav driver     = clamp((2.2 − mnav) / 1.6, 0, 1)
flow driver     = clamp(−flow / 0.15, 0, 1)           # only selling raises it
```

CoinGecko defines mNAV as market cap over total treasury value, so `m_nav × total_treasury_value_usd` is the company's market cap as CoinGecko sees it. Some companies have `m_nav: null`; then the list's `market_cap` is used if it exists, and otherwise exposure and mNAV are unknown (driver 0) and the card says so. The weights live in `api-rs/src/score.rs` and are shown on every card. The score is a heuristic for comparing companies; it is not financial advice. The flow factor is the net change in holdings over 30 days, from CoinGecko's treasury transaction history.

### Weekend backfill and the Monday Check scoreboard

`docker compose run --rm backfill` (tools profile) pulls the hourly `/rwas/{id}/market_chart?days=90&interval=hourly` history of every desk asset and writes [`data/backfill/weekends.json`](data/backfill/weekends.json). For each weekend and asset it takes three exact hourly tokenized prices (Friday 16:00 ET, Sunday 23:00 ET, 10:00 ET on the first trading day) and records the weekend-implied error against that Monday proxy, the error of a "no move" forecast (Friday's price carried over) and whether the direction was right. Weekends with a missing point are skipped for that asset and the reason is listed. The file carries its own methodology text, window, per-asset summaries and the pooled summary; this README does not repeat any of those numbers. The API serves the file at `/api/backfill` and the **Monday Check** tab renders it, with the methodology on top. The prices are tokenized prices, the Monday point is a 10:00 ET proxy rather than the official open, and the sample is small.

Every number in the app links to the CoinGecko call that produced it. Saved responses for the recorded weekends are kept in `data/`, so the replays work offline and can be rechecked against the live API.

### Weekend Oracle (devnet)

The `oracle` compose service is the only one that mounts the devnet keypair (read-only, `KEYPAIR_DIR`). On the first trading day after a weekend (Tuesday after a Monday holiday) it commits the last recorded tokenized price of every desk asset, captured at or before 09:25 ET, together with the Friday close it will be compared to and the snapshot file and sha256, as a Memo `247macro:v1:<sha256>` of kind `commit` on devnet. A commit that has not been sent by 09:30 ET is marked `missed` and is never sent late. After 10:00 ET the first snapshot at or after 10:00 ET is the open proxy; the `resolve` record uses the same error formulas as the backfill, names the commit by signature and hash, and is anchored too. State is `data/oracle.json` (atomic), served read-only at `GET /api/oracle`, and shown on top of the **Monday Check** tab; the backfill stays below it, labelled historical. `docker compose run --rm --no-deps --entrypoint oracle oracle simulate [--day YYYY-MM-DD]` runs both steps against recorded snapshots and sends and writes nothing; `docker compose run --rm --no-deps --entrypoint oracle oracle verify` recomputes every commit and resolve from the chain. This README reports no oracle result: the numbers are in `/api/oracle`.

## How CoinGecko data is used

CoinGecko is the only market data source. All calls run server-side with caching, and the key never reaches the browser. The table lists only the endpoints the app actually calls today.

| Endpoint | Used for |
|---|---|
| `GET /rwas/markets` | List of tokenized stocks, ETFs and commodities (top 8 by volume) |
| `GET /rwas/{id}?tokens=true` | Issuers and tokens of the same asset (parity, Solana mints) |
| `GET /rwas/{id}/market_chart` | Hourly tokenized prices: last 16:00 ET close, weekend implied, Monday check |
| `GET /coins/markets` | Price of each issuer token |
| `GET /onchain/networks/solana/tokens/{address}/trades` * | Off-hours trade counts |
| `GET /companies/public_treasury/{coin_id}` | Companies holding BTC, ETH or SOL (entry, current value, holdings) |
| `GET /entities/list` | CoinGecko entity id, matched on the exchange symbol |
| `GET /public_treasury/{entity_id}/transaction_history` * | 30-day net flow and the purchases timeline |
| `GET /coins/{id}/market_chart` | 30-day realized volatility of BTC, ETH and SOL |
| `GET /insights` * | Bulletin context, kept only when the insight mentions BTC, ETH, SOL, a desk RWA, or a tokenized asset |

\* Analyst plan or higher (covered by the hackathon key). mNAV uses the company's market cap when CoinGecko provides one; the public treasury list often does not, so that factor is frequently zero. `/public_treasury/{entity}/{coin}/holding_chart` was checked and is not used: transaction history is the source for flow.

Data is attributed wherever it's shown, following the [CoinGecko attribution guide](https://brand.coingecko.com/resources/attribution-guide).

## How Solana is used

- **Onchain data:** off-hours trade counts come from CoinGecko's Solana trades endpoint, for each desk asset that has a Solana mint. Session close, weekend implied prices and the Monday check come from CoinGecko's tokenized market chart, not from a Solana RPC. The off-hours monitor only exists because those tokens trade 24/7 on Solana.
- **Timestamped bulletins:** the `anchor` tool hashes a bulletin plus its snapshot (canonical JSON, sha256) and can write `247macro:v1:<hash>` to Solana **devnet** with the Memo program. The Verificar tab recomputes that hash in the browser and links the explorer transaction (`cluster=devnet`). A layout selftest against devnet succeeded. A real memo transaction has not been sent yet: the public devnet faucet is closed, so the devnet pubkey still needs to be funded (see the open decisions in the repo notes). Mainnet anchoring is undecided and is not used.
- **Wallet view:** connect a Wallet Standard wallet, or paste a public address, to see SPL token balances crossed with the gap of any tokenized RWA the desk covers. It is read-only: nothing is signed. The default RPC is the public mainnet one, for balance reads only (`VITE_SOLANA_RPC` can point it elsewhere).
- **Blinks:** planned, not built yet.

## Run it locally

Everything runs with Docker Compose: a Rust API, a Rust recorder and the web app behind nginx. You need Docker with Compose and a CoinGecko API key (the hackathon Analyst key works).

```bash
git clone https://github.com/jfiora/longtail-coingeckoXsuperteam.git
cd longtail-coingeckoXsuperteam
cp .env.example .env
# Add your key to .env, then:
docker compose up --build
```

| Service | What it does | Address |
|---|---|---|
| `web` | React app behind nginx; proxies `/api/` to the API | http://127.0.0.1:8080 |
| `api` | Rust API: `/health`, `/desk`, `/snapshots`, `/mints`, `/treasury/{id}`, `/bulletins`, `/anchors`, `/status`, `/backfill`, `/oracle`, `/snapshot/{day}/{file}` | http://127.0.0.1:8787 |
| `recorder` | Writes a CoinGecko snapshot to `./data` (every 15 minutes; every minute around the Friday close and the Monday open, see [Recorder cadence](#recorder-cadence)) and restarts on its own | none |

Files in `./data` are written as UID/GID 1000. Set `HOST_UID` and `HOST_GID` in `.env` if yours differ.

### Without Docker

Requires Rust (stable) and Node.js 22 with npm 10+.

```bash
cd api-rs && cargo run --bin api      # API on 127.0.0.1:8787, reads .env
cd api-rs && cargo run --bin record   # recorder; add --once for a single snapshot
npm install && npm run dev            # Vite on http://127.0.0.1:5173, proxies /api to 8787
```

### Tests and checks

```bash
cd api-rs && cargo test --locked      # NYSE calendar, score, anchors, canonical JSON, parity with recorded snapshots
node --test web/src/lib/verify.test.ts  # browser hash check matches the Rust one
npm run typecheck && npm run build    # web
```

The parity test replays every recorded snapshot through the Rust desk and compares it with the desk stored in the file, field by field. `PARITY_LIMIT` (default 100) caps how many files it replays; `data/sample/` is always included.

On some older CPUs `tsc -b` can fail with `Illegal instruction`; CI typechecks on Ubuntu, and `npm run build` does not need that binary.

### Snapshots

Live captures are gitignored; a sample lives in `data/sample/` and the format is documented in [`data/README.md`](data/README.md). Weekend archives used in the demo will be committed before submission.

### Recorder cadence

The recorder works on the New York clock (daylight saving time and the NYSE calendar come from `api-rs/src/session.rs`):

| When | Interval |
|---|---|
| `friday-close`: 15:45–16:15 ET on the last trading day of the week (Friday; Thursday if Friday is a holiday) | 1 minute |
| `monday-open`: 09:15–10:15 ET on the first trading day of the week (Monday; Tuesday if Monday is a holiday) | 1 minute |
| Any other time | 15 minutes |

Window ends are inclusive of the whole end minute. Early closes are not modelled. After every attempt it rewrites `data/status.json` atomically (`lastOkAt`, `lastOkFile`, `lastErrorAt`, `lastError`, `consecutiveFailures`, `cadence`; the error text never contains a URL or the key), and the API serves those fields read-only at `GET /api/status`. In the one-minute windows, cached CoinGecko responses older than 45 seconds are refetched so each snapshot is fresh. Details of the file are in [`data/README.md`](data/README.md#statusjson).

### Devnet anchoring

`docker compose run --rm anchor send --kind live` hashes the latest bulletin and snapshot and writes the hash to Solana **devnet** with the Memo program. The key is a devnet keypair kept outside the repo (`KEYPAIR_DIR`, default `./keys`, gitignored). The tool refuses any non-devnet RPC. Anchors are listed in `data/anchors.json`, and the **Verificar** tab recomputes each hash in the browser. The tool is built; a real send has not been run yet (the public devnet faucet is closed).

### Configuration

| Variable | Description |
|---|---|
| `COINGECKO_API_KEY` | CoinGecko API key (server-only) |
| `COINGECKO_API_PLAN` | `pro` (Analyst, Lite, Pro) or `demo` |
| `WEB_PORT`, `API_PORT` | Host ports for `web` (8080) and `api` (8787), both bound to 127.0.0.1 |
| `HOST_UID`, `HOST_GID` | Owner of files written to `./data` (1000) |
| `RECORD_INTERVAL_MS` | Recorder slow cadence in milliseconds (900000) |
| `RECORD_FAST_INTERVAL_MS` | Recorder cadence inside the Friday and Monday windows (60000) |
| `RECORD_FRIDAY_WINDOW`, `RECORD_MONDAY_WINDOW` | Window as `HH:MM-HH:MM` in ET (`15:45-16:15`, `09:15-10:15`) |
| `RECORD_WINDOWS` | `off` disables the fast windows |
| `VITE_SOLANA_RPC` | RPC the read-only wallet view uses (mainnet public RPC by default); set at web build time |

`.env.example` contains placeholders only. Never commit real keys. Dependencies are scanned with OSV-Scanner in CI (`package-lock.json` and `api-rs/Cargo.lock`).

## Demo pública (Funnel)

The stack can be exposed on the public internet with [Tailscale Funnel](https://tailscale.com/kb/1311/tailscale-funnel), through the `public` Compose profile. Funnel terminates TLS on the `ts` container and proxies **only** to `http://web:8080` (nginx). The API and the recorder are on a separate Docker network, so the Funnel node cannot reach them except through nginx.

Do not start this service until an auth key file exists. There is no key in the repo, and this path is not enabled by `docker compose up`.

### Start and stop

The auth key is a file named `authkey` in a directory outside the repo (default on the recording host: `/home/admin1/dev/env/longtail-ts`). Compose does not expand `~`. Set `TS_AUTHKEY_DIR` in `.env` if the path differs. That directory is mounted read-only; the devnet keypair directory (`~/dev/env/longtail`) is not mounted. The container reads the key as `TS_AUTHKEY=file:/ts-auth/authkey`.

```bash
# Start only the Funnel node. Leaves api, web and the recorder as they are.
docker compose --profile public up -d ts

# Stop only the Funnel node. Do not run `docker compose --profile public down`:
# that would also stop the recorder.
docker compose --profile public stop ts
```

The public URL is `https://longtail-demo.<tailnet>.ts.net` once Funnel is up. Host binds stay on loopback: `http://127.0.0.1:8080` and `http://127.0.0.1:8787`.

### Tailscale ACL prerequisites

In the tailnet policy file, the node must carry `tag:longtail-demo` and that tag must be allowed to use Funnel. The auth key used in `authkey` should be created for the same tag.

```json
"tagOwners": {
  "tag:longtail-demo": ["autogroup:admin"]
},
"nodeAttrs": [
  {
    "target": ["tag:longtail-demo"],
    "attr": ["funnel"]
  }
]
```

`ts` advertises `--advertise-tags=tag:longtail-demo`. If Funnel appears enabled in `tailscale funnel status` but the name does not resolve on the public internet, the `funnel` node attribute is usually missing.

### CSP and a custom RPC

nginx's Content-Security-Policy allows `connect-src` to the default public Solana RPCs (`https://api.devnet.solana.com` and `https://api.mainnet-beta.solana.com`). If you build the web app with a different `VITE_SOLANA_RPC`, add that origin to `web/nginx.conf`.

## Project status

Started on 1 December 2026, during the hackathon. It's written from scratch: it's not a reskin of the Builder Kit's RWA recipe, and no earlier code is reused.

- [x] CoinGecko client and NYSE session calendar
- [x] Off-Hours Gap Monitor: gap, parity and liquidity
- [x] Snapshot recorder into `data/` (weekends still to be archived)
- [x] Treasury Risk Score, including the 30-day flow from CoinGecko transaction history (only selling raises the score; mNAV still uses market cap when it is present)
- [x] Bulletins, PNG cards and CSV exports, generated from recorded snapshots (open, close and weekend cards stay empty until a capture falls near those times)
- [x] Coin Insights as bulletin context, when the insight mentions BTC, ETH, SOL, a desk RWA or a tokenized asset
- [x] Devnet Memo anchoring tool and the Verificar tab (built and self-tested; no real devnet transaction yet, because the public faucet is closed)
- [x] Read-only wallet view (Wallet Standard or a pasted address; no signing)
- [ ] Monday check track record (needs a recorded weekend)
- [ ] Blinks
- [ ] Recorded weekends in `data/`, screenshots and demo video

## Attribution and disclaimer

Data provided by [CoinGecko](https://www.coingecko.com/en/api), including onchain data from [GeckoTerminal](https://www.geckoterminal.com).

For information only. This is not financial advice. Implied prices and risk scores are estimates.
