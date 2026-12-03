# Recorded CoinGecko snapshots

The recorder (`docker compose up recorder`, or `cargo run --bin record` in `api-rs/`) writes one JSON file every 15 minutes (every minute in the windows around the Friday close and the Monday open, see [Recorder cadence](../README.md#recorder-cadence)):

```
data/YYYY-MM-DD/<ISO-timestamp>.json
```

Dates and timestamps are UTC. Colons in the filename are replaced with `-` so the files are portable (`2026-12-02T16-00-00.000Z.json`). Live captures on the recording host are gitignored. `data/sample/` holds two real snapshots so a clone can see the shape: one recorded before the P0 desk change and one after it (the parity test compares the second in full). Weekend archives used in the demo will be committed here before submission — no placeholder numbers.

The document shape is **schema version 1**. Treat it as stable: the Rust API is tested against these files (`api-rs/tests/parity.rs` replays them and compares the desk). Do not rename, remove, or change the meaning of existing fields. If the shape has to change, bump `schemaVersion`.

The API key is never written to these files. `path` is only the CoinGecko API path and query string (for example `/rwas/markets?order=volume_desc&per_page=8&page=1&sparkline=false`), not a full URL and not a request header.

## Schema version 1

One compact JSON object per file, followed by a trailing newline. Field order is the order below.

```
{
  "schemaVersion": 1,
  "capturedAt": "2026-12-02T16:00:00.000Z",
  "ok": true,
  "error": "…",
  "endpoints": [ { … } ],
  "desk": { … }
}
```

| Field | Type | Required | Meaning |
|---|---|---|---|
| `schemaVersion` | number | yes | Document version. Current value: `1`. |
| `capturedAt` | string | yes | UTC ISO-8601 time when this snapshot started. |
| `ok` | boolean | yes | `true` when the computed desk was built. |
| `error` | string | when `ok` is `false` | Failure message. Never contains the API key. |
| `endpoints` | array | yes | Every CoinGecko call the desk used, in call order. Cache hits are included. |
| `desk` | object or `null` | yes | The computed desk, or `null` when `ok` is `false`. |

### `endpoints[]`

| Field | Type | Required | Meaning |
|---|---|---|---|
| `path` | string | yes | CoinGecko path beginning with `/`, including the query string. |
| `ok` | boolean | yes | `true` when a JSON body was obtained (network or cache). |
| `cached` | boolean | yes | `true` if the in-memory client cache served the body. |
| `at` | string | yes | UTC ISO-8601 time when this endpoint was recorded. |
| `status` | number | when a network response arrived | HTTP status code. Omitted on cache hits. |
| `error` | string | when `ok` is `false` | Error text from the client or the response body (truncated). |
| `body` | JSON | when a body was obtained | Raw CoinGecko response, unmodified. |

### `desk` (when `ok` is `true`)

```
{
  "source": "coingecko",
  "fetchedAt": "2026-12-02T16:00:01.000Z",
  "assets": [ { … } ],
  "companies": [ { … } ]
}
```

`assets[]` is the Off-Hours Gap Monitor row for each tokenized RWA:

`id`, `ticker`, `name`, `kind` (`Stock` \| `ETF` \| `Commodity`), `sessionClose`, `priceNow`, `liquidityOff`, `liquiditySession`, `tradesOff`, `tradesSession`, `tradesKnown`, `weekendImplied`, `mondayOpen`, `issuers` (`name`, `price`, `parity`), `spark`, `gap`, `liquidity`, `tradeRatio`, `paritySpan`, `mondayCheck`, `enough`, `apiUrl`.

`companies[]` is the Treasury Risk Score row:

`id`, `name`, `kind` (`Company`), `coin`, `entry`, `price`, `vol30`, `cryptoValue`, `entityValue`, `marketCap`, `holdings30d`, `flowKnown`, `mnavKnown`, `cushion`, `sigma`, `exposure`, `mnav`, `drivers` (`sigma`, `exposure`, `mnav`, `flow`), `score`, `flow`.

Nullable numbers use JSON `null`. The source of truth for these objects is `build_desk()` in `api-rs/src/desk.rs`.

## Desk logic change (P0): what moved, what did not

The schema stays version 1 (same fields and types). The *meaning* of some desk fields changed in the capture that first contains the request `/rwas/markets?ids=microstrategy,coinbase&…`; earlier files keep the values the old logic produced:

- `assets[]` now also contains tokenized MSTR and COIN (pinned), after the top 8 by volume.
- `tradesKnown` is `true` when the trades request succeeded, even if the list was empty. `tradesOff` / `tradesSession` are summed over every Solana mint of the asset. `enough` = Monday check present **and** `tradesKnown` **and** `tradesOff >= 20`.
- `weekendImplied` is the tokenized price at Sunday 23:00 ET and `mondayOpen` the tokenized price at 10:00 ET on the first trading day (each within one hour of its target); `mondayCheck` is still `100 × (mondayOpen − weekendImplied) / weekendImplied`.
- `companies[]`: `mnav` is CoinGecko's `m_nav` (from `/public_treasury/{entity_id}`), `entityValue` / `marketCap` are `m_nav × total_treasury_value_usd` (the list's `market_cap` when `m_nav` is null), `exposure` is crypto value over that, and `drivers.sigma` is `1 / (1 + e^(sigma / 3))`.

`api-rs/tests/parity.rs` replays every snapshot. For files recorded before the change (no pinned request in `endpoints`) it skips exactly the fields above (`tradesOff`, `tradesSession`, `tradesKnown`, `tradeRatio`, `weekendImplied`, `mondayOpen`, `mondayCheck`, `enough`, and companies' `drivers` and `score`) and still compares every other field. Files recorded after the change are compared in full.

## `status.json`

Live recorder health, rewritten atomically (temp file + rename) after every attempt and gitignored like the snapshots. The API serves exactly these fields at `GET /api/status`.

```
{
  "lastOkAt": "2026-12-04T20:59:07.201Z",        // end of the last attempt that wrote a snapshot with ok: true
  "lastOkFile": "data/2026-12-04/2026-12-04T20-59-01.834Z.json",
  "lastErrorAt": null,                            // end of the last failed attempt (desk error or write error)
  "lastError": null,                              // message with URLs and the key removed
  "consecutiveFailures": 0,                       // reset to 0 by the next success
  "cadence": { "mode": "fast", "window": "friday-close", "intervalSecs": 60 }
}
```

`cadence.mode` is `fast` (`window` is `friday-close` or `monday-open`) or `slow` (`window` is `null`). The values above only illustrate the shape.

## `backfill/weekends.json`

Generated by `docker compose run --rm backfill` (`api-rs/src/backfill.rs`) from CoinGecko's hourly `tokenized_prices`; committed because it is derived from public data and can be regenerated. `GET /api/backfill` serves it. Top level: `schemaVersion`, `generatedAt`, `source`, `methodology` (text for every definition), `window` (first and last price point), `assets[]` (`id`, `ticker`, `points`, `firstPoint`, `lastPoint`, `error`, `summary`), `weekends[]` and `summary` (pooled over all assets).

Each `weekends[]` entry has `lastTradingDay`, `firstTradingDay`, `holidayShifted` (the first trading day is not a Monday), the three instants (`fridayClose`, `sundayImplied`, `mondayOpenProxy`) and `results[]`, one per asset: `status` `ok` with the three `{t, price}` points, `impliedMovePct`, `actualMovePct`, `mondayCheckPct` (same as the desk's `mondayCheck`), `impliedErrorPct`, `baselineErrorPct`, `directionHit` (`null` when a move is exactly 0) and `impliedBeatsBaseline`; or `status` `skipped` with a `reason` listing the missing points. A `summary` holds `weekends`, mean and median absolute errors of both forecasts, `impliedBeatsBaseline`, `directionCounted`, `directionHits` and `directionHitRate`.

## `anchors.json`

Written by the `anchor` tool (devnet only). `{ "anchors": [ { signature, hash, memo, cluster, kind, snapshotFile, snapshotSha256, capturedAt, anchoredAt, slot, record } ] }`. `hash` is the sha256 of the canonical JSON of `record` (sorted keys, no whitespace); `memo` is `247macro:v1:<hash>`.

## Treasury flow

From snapshots captured after 2026-12-02T05:31Z the company fields `flow`, `holdings30d` and `flowKnown` carry real values, taken from the `/entities/list` and `/public_treasury/{entity}/transaction_history` responses stored in `endpoints`. Earlier files have `flowKnown: false` and `flow: null`, and replaying them gives exactly that, so the shape is unchanged (still schema version 1).

## Coin Insights

From captures after this change the recorder also stores `/insights?coin_id={bitcoin,ethereum,solana}&per_page=5` and `/insights?per_page=20` in `endpoints`. Earlier files do not have them; replaying those files still builds the same desk (insights are not a desk field, schema version stays 1). Bulletins only surface an insight when it mentions BTC, ETH, SOL, a desk RWA id, or a coin id that contains `tokenized`.

## `oracle.json`

Written atomically by the `oracle` service (`api-rs/src/oracle.rs`); `GET /api/oracle` serves it. Top level: `schemaVersion`, `cluster` (`devnet`), `simulated`, `updatedAt`, `payer` (public key), `methodology`, `next` (the next scheduled commit), `scoreboard` (`weeks` counts, pooled `summary` and per-asset summaries, same fields as the backfill summaries, computed only over resolved weeks) and `weeks[]`. Each week has `week` (first trading day, New York date), `status` (`pending`, `committed`, `resolved`, `missed`, `unresolved`), `reason`, `commit` and `resolve` (signature, hash, slot, explorer link, snapshot file and sha256) and `assets[]` with prediction, baseline, open and the errors once resolved. Every commit and resolve is also appended to `anchors.json` with its full record (kinds `commit` and `resolve`), so `anchor verify` and the Verify tab check them as well.

Records (canonical JSON, hashed with sha256, memo `247macro:v1:<hash>`):

* `commit`: `{v, tag, kind, week, snapshot{file, sha256, capturedAt}, baselineSnapshot, assets[{id, ticker, status, prediction, baseline, baselineSource}]}`. `snapshot.capturedAt` is at or before `week.commitAt` (09:25 ET) and the transaction is on chain before `week.cutoff` (09:30 ET).
* `resolve`: `{v, tag, kind, week, commit{signature, hash}, snapshot{file, sha256, capturedAt}, assets[{..., open, impliedMovePct, actualMovePct, impliedErrorPct, baselineErrorPct, directionHit, impliedBeatsBaseline}]}`. `snapshot.capturedAt` is at or after `week.openProxyAt` (10:00 ET).

`oracle verify` recomputes the hashes, compares each memo and block time with devnet, and recomputes every error of a resolve from the prices in its commit and its open prices.
