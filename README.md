# MacroStrategy

Qué precio tenía un stock, ETF o commodity tokenizado en Solana respecto del último cierre de la NYSE, si el pool tenía reserva, si los emisores de la misma unidad coincidían, y si el lunes confirmó el precio anclado antes de la campana.

Cada cifra visible sale de un campo de CoinGecko. La atribución en pantalla es `Data by Coingecko API`.

## Correrlo

```bash
npm install && npm run dev
```

La API queda en `http://127.0.0.1:8787` y la web en `http://127.0.0.1:5173`. Sin clave, `/desk` responde 503 y la web pide `/weekend`. Hasta que exista `data/weekends/2026-12-04.json`, esa ruta responde que todavía no hay fin de semana guardado. Con clave, `/desk` responde `source: "coingecko"`. Un activo sin punto de cierre muestra vacío, no `0`.

Copiá `.env.example` a `.env` en la raíz.

| Variable | Para qué |
|---|---|
| `COINGECKO_API_KEY` | Header de CoinGecko. No va en la URL ni al navegador. |
| `COINGECKO_API_PLAN` | `pro` (Analyst o más) o `demo`. Pools y trades piden `pro`. |
| `SOLANA_RPC_URL` | RPC del Memo. Default `https://api.devnet.solana.com`. |
| `SOLANA_CLUSTER` | `devnet` por defecto. |
| `SOLANA_KEYPAIR_PATH` | JSON de `solana-keygen` (array de 64 números), relativo a la raíz. No se commitea. |

## El fin de semana

El viernes 4 dic 2026, después de las 16:00 ET:

```bash
npm run capture
```

Escribe `data/captures/2026-12-04.json`. No hashea y no llama a Solana.

El domingo 6, antes de la apertura del lunes:

```bash
npm run freeze
```

Lee el capture del viernes, baja el domingo, hashea `{ closeAt, assets }` y manda el Memo `247macro:` más el hex. Si el Memo falla, no escribe el fin de semana. En devnet pide 1 SOL de airdrop si el balance es 0.

El lunes 7, después de las 09:30 ET:

```bash
npm run open
```

Agrega `mondayOpen` y `check` en `data/ledger.json`. No modifica el JSON del domingo.

`npm run history` reconstruye los viernes cuyo lunes ya abrió, desde el chart horario de 90 días. Escribe `data/weekends/YYYY-MM-DD.json` con `reconstructed: true` y filas `anchored: false` en `data/ledger.json`. El print del finde es el último precio horario antes del lunes 09:30 ET. Esos archivos no tienen Memo. `GET /weekend` solo responde un finde firmado.

`npm start` sirve la API y, si existe, `web/dist`. No se usa para desarrollar.

## Qué se muestra

La primera pantalla es una carta. La línea de la acción dice el precio en Solana contra el cierre de la NYSE y que el lunes lo mide. El volumen del pool no entra en esa frase. Copiar usa esa carta. El PNG y el CSV siguen en Advanced, con la tabla: Ticker, Cierre, Solana, Gap, Emisores, Reserva, Trades, Lunes. El CSV tiene una fila por activo, con `captured_at` y la URL del chart. `captured_at` es `fetchedAt` en vivo y `frozenAt` en el fin de semana.

Si el finde ya tiene Memo, hay una segunda línea de pool. `npm run freeze` escribe `data/weekends/2026-12-04.crypto.json` después del Memo. Ese archivo no entra en el hash.

La liquidez es la reserva del pool contra la reserva guardada el viernes. Si la muestra de trades no cruza el cierre, no hay conteo.

## How Coingecko API is used

La clave va en el header, nunca en la URL ni en el navegador. La carta de la acción usa `GET /rwas/markets`, `GET /rwas/{id}/market_chart`, `GET /onchain/networks/solana/tokens/{mint}/pools` y `GET /onchain/networks/solana/tokens/{mint}/trades`. Cada cifra de la tabla enlaza el request. La atribución visible es `Data by Coingecko API`.

## How Solana is used

Los pools de Solana son la reserva de la acción. `npm run freeze` manda un Memo del programa `MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr` con el hash del finde. La pantalla enlaza esa transacción. El cluster por defecto es devnet.

## Weekend backfill and oracle

`docker compose run --rm backfill` writes `data/backfill/weekends.json` from hourly tokenized prices. The API serves it at `/api/backfill`.

The `oracle` compose service is the only one that mounts the devnet keypair (read-only, `KEYPAIR_DIR`). It commits and resolves the weekend on devnet. State is `data/oracle.json`, served at `GET /api/oracle`. `docker compose run --rm --no-deps --entrypoint oracle oracle simulate [--day YYYY-MM-DD]` sends nothing. `docker compose run --rm --no-deps --entrypoint oracle oracle verify` recomputes the records from the chain.
