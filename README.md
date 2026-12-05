# MacroStrategy

Qué precio tenía un stock, ETF o commodity tokenizado en Solana respecto del último cierre de la NYSE, si el pool tenía reserva, si los emisores de la misma unidad coincidían, y si el lunes confirmó el precio anclado antes de la campana.

Cada cifra visible sale de un campo de CoinGecko. La atribución en pantalla es `Data by Coingecko API`.

## Correrlo

```bash
npm install && npm run dev
```

`npm run dev` levanta la API de Rust (`api-rs`) con `docker compose up -d --build api` en `http://127.0.0.1:8787` y el dev server de Vite en `http://127.0.0.1:5173`, que reenvía `/api` a la API. La API de Node que estaba en `api/` se borró: sus rutas de MacroStrategy (`/catalog`, `/news`, `/community`, `/tape`, `/weekend`) ahora las sirve la API de Rust. Sin clave, las rutas que piden CoinGecko responden 503. Un activo sin punto de cierre muestra vacío, no `0`.

Copiá `.env.example` a `.env` en la raíz.

| Variable | Para qué |
|---|---|
| `COINGECKO_API_KEY` | Header de CoinGecko. No va en la URL ni al navegador. |
| `COINGECKO_API_PLAN` | `pro` (Analyst o más) o `demo`. Pools y trades piden `pro`. |
| `SOLANA_RPC_URL` | RPC del Memo. Default `https://api.devnet.solana.com`. |
| `SOLANA_CLUSTER` | `devnet` por defecto. |
| `SOLANA_KEYPAIR_PATH` | JSON de `solana-keygen` (array de 64 números), relativo a la raíz. No se commitea. |

## El fin de semana

El plan original de la API de Node tenía tres pasos manuales: `capture` el viernes 4 dic 2026 después de las 16:00 ET, `freeze` (hash y Memo en devnet) el domingo 6, y `open` el lunes 7 después de las 09:30 ET, que agregaba `mondayOpen` y `check` en `data/ledger.json`.

`history` reconstruía los viernes cuyo lunes ya abrió, desde el chart horario de 90 días. Escribía `data/weekends/YYYY-MM-DD.json` con `reconstructed: true` y filas `anchored: false` en `data/ledger.json`. El print del finde es el último precio horario antes del lunes 09:30 ET. Esos archivos no tienen Memo. Los comandos `npm run capture`, `freeze`, `open` y `history` eran de la API de Node y ya no existen; el recorder de Rust graba snapshots y el `oracle` de Rust hace el compromiso y el resultado en devnet (ver abajo). `GET /weekend` responde el último finde guardado que tiene Memo; si no hay ninguno firmado, responde la mesa de sesión en vivo con el mismo formato de activos, `memo: null`, más `ledger` y `book`.

## Qué se muestra

La primera pantalla es una carta. La línea de la acción dice el precio en Solana contra el cierre de la NYSE y que el lunes lo mide. El volumen del pool no entra en esa frase. Copiar usa esa carta. El PNG y el CSV siguen en Advanced, con la tabla: Ticker, Cierre, Solana, Gap, Emisores, Reserva, Trades, Lunes. El CSV tiene una fila por activo, con `captured_at` y la URL del chart. `captured_at` es `fetchedAt` en vivo y `frozenAt` en el fin de semana.

Si el finde ya tiene Memo, hay una segunda línea de pool.

La liquidez es la reserva del pool contra la reserva guardada el viernes. Si la muestra de trades no cruza el cierre, no hay conteo.

## Work before 1 Dec 2026

Rust API (`api-rs`), web screener (`web/`), historical backfill, and devnet oracle commitment.

## Work since 1 Dec 2026 (Seeker mobile app)

Native Android Expo app in `mobile/` and the backend `social` service (`api-rs/src/bin/social.rs`). Judges can install the release APK, connect via Mobile Wallet Adapter, and take paper calls anchored on devnet with CoinGecko prices.

## How Coingecko API is used

La clave va en el header, nunca en la URL ni en el navegador. La carta de la acción usa `GET /rwas/markets`, `GET /rwas/{id}/market_chart`, `GET /onchain/networks/solana/tokens/{mint}/pools` y `GET /onchain/networks/solana/tokens/{mint}/trades`. Cada cifra de la tabla enlaza el request. La atribución visible es `Data by Coingecko API`.

## How Solana is used

Los pools de Solana son la reserva de la acción. El anchor de Rust manda un Memo del programa `MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr` con el hash del finde. La pantalla enlaza esa transacción. El cluster por defecto es devnet. Mobile wallet integration uses MWA (Mobile Wallet Adapter) with devnet transactions.

## Weekend backfill and oracle

`docker compose run --rm backfill` writes `data/backfill/weekends.json` from hourly tokenized prices. The API serves it at `/api/backfill`.

The `oracle` compose service is the only one that mounts the devnet keypair (read-only, `KEYPAIR_DIR`). It commits and resolves the weekend on devnet. State is `data/oracle.json`, served at `GET /api/oracle`. `docker compose run --rm --no-deps --entrypoint oracle oracle simulate [--day YYYY-MM-DD]` sends nothing. `docker compose run --rm --no-deps --entrypoint oracle oracle verify` recomputes the records from the chain.
