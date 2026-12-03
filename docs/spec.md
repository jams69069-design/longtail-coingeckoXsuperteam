Superado por docs/plans/session-ledger.md el 2 dic 2026.

# Spec — 24/7 Macro

Fuente: `README.md`, leído entero el 1 de diciembre de 2026. El estado sale del código en `api/` y `web/`, y de una pasada en vivo esa noche contra CoinGecko Pro (sin abrir la clave). El README sigue siendo el pitch. Este archivo es el spec: cada pedido del README está acá, tachado solo cuando ya está.

Convención: `[x]` está en el producto y se vio funcionar. `[ ]` no está, o está a medias. Lo que está a medias dice qué parte ya corre.

## Hecho

- [x] **Cliente de CoinGecko, solo en el servidor.** `api/src/coingecko.ts` llama a `pro-api.coingecko.com` con `x-cg-pro-api-key`, cachea en memoria y no pone la clave en la URL ni en el error. `api/src/env.ts` la lee de `.env` o `.env.local` en la raíz. El navegador pide `/api/desk`; Vite lo reenvía a `127.0.0.1:8787`.
- [x] **La clave es Pro.** El 1 dic 2026 `/desk` respondió 200 con RWA, tesorería pública y trades onchain. Esos endpoints no responden en el host demo.
- [x] **Calendario de sesión NYSE.** `api/src/session.ts` cierra a las 16:00 ET, abre a las 09:30 ET, salta sábados, domingos y los feriados de 2025 y 2026. El gap usa el último cierre ya ocurrido (`lastSessionClose`).
- [x] **Gap contra el cierre.** `gap = 100 × (precio ahora − cierre) / cierre`, con el precio de `GET /rwas/markets` y el cierre tomado del último punto horario ≤ 16:00 ET en `GET /rwas/{id}/market_chart`. En vivo: 8 activos; el mayor fue SNXX a −5.94% ($2.17 contra $2.31).
- [x] **Paridad entre emisores.** Precio de cada token con `GET /rwas/{id}?tokens=true` y `GET /coins/markets`, contra la mediana. Se descarta una cotización a más de 2.5× del precio agregado (oro por gramo contra oro por onza) y, si un emisor aparece dos veces, se queda la más cercana al agregado. En vivo, SNXX quedó en ±0.30 pp entre BTech y Reality.
- [x] **Liquidez fuera de horario, como ratio de volumen del chart.** Los `tokenized_total_volumes` horarios se parten en sesión regular y fuera de horario. No es la liquidez del pool. El número se muestra en la tabla.
- [x] **Cheque del lunes de la última semana ya abierta.** `monday_check = 100 × (primera cotización ≥ 09:30 ET − última cotización anterior) / esa cotización anterior`, sobre el primer día de sesión que sigue a un día cerrado (`lastWeekOpen`). En vivo, SNXX dio +1.18%. Si no hay lunes o la muestra de trades no alcanza, la fila dice «No alcanza el dato» y no inventa el número.
- [x] **Fórmula del score y los dos factores que la API sí trae.** En `api/src/score.ts`: colchón `1 − entrada / precio`, sigma `colchón / (vol 30d × √(30/365))`, pesos 40 / 30 / 20 / 10. Volatilidad realizada de `GET /coins/{id}/market_chart` a 30 días. Los drivers se ven en Tesorería. Comprar no baja el score (`clamp(−flow / 0.15)`).
- [x] **Tesoros BTC, ETH y SOL que tienen entrada y valor actual.** `GET /companies/public_treasury/{bitcoin|ethereum|solana}`, las dos primeras entidades completas de cada moneda. En vivo: Strategy, Metaplanet, Coinbase Global, Bit Digital, Upexi, Solana Company. Las seis quedaron en 40 porque el precio está bajo la entrada y los otros factores no vienen en esa respuesta.
- [x] **Copy, PNG y CSV de lo que hay en pantalla.** Copiar y PNG (1200×675) en Boletines. CSV del activo con cierre, precio, gap, liquidez, emisores, cheque del lunes, `captured_at` y la URL del chart sin la clave. El PNG dice «Dato de CoinGecko. No es consejo financiero.»
- [x] **Atribución en la interfaz.** El escritorio dice que las cifras salen de CoinGecko y que no son consejo financiero.

Verificado el 1 dic 2026, ~18:23 ET, en http://127.0.0.1:5199/: Resumen (8 activos, gap −5.94%, score 40, sesión «Fuera de horario»), Fuera de horario, Tesorería, Boletines y Método. La clave no se leyó.

## A medias

- [ ] **Liquidez y trades como los define el README.** El README pide liquidez del pool y cantidad de trades en Solana, fuera de horario contra la última sesión (`GET .../pools` y `GET .../trades`). Hoy el ratio de liquidez es volumen horario del chart. Los trades son la última página onchain partida por timestamp: si las 300 operaciones caen todas después de las 16:00, la UI dice que la muestra no llega a la sesión. No es el conteo de la sesión completa.
- [ ] **«Not enough data».** Se aplica al cheque del lunes (`tradesOff < 20` cuando el conteo existe, o lunes ausente). Un gap se muestra igual aunque la muestra de trades sea corta.
- [ ] **Treasury Risk Score completo.** Faltan exposición, mNAV y flujo a 30 días. `GET /companies/public_treasury/{coin}` no trae capitalización ni cambio de holdings, así que esos drivers quedan en 0 y la UI lo dice. El README los pide desde `GET /{entity}/public_treasury/{coin_id}`, `GET /entities/list`, `GET /public_treasury/{entity_id}`, el holding chart y el transaction history. mNAV en el README es el que reporta CoinGecko, no `market cap / valor cripto` calculado a mano.
- [ ] **CSV.** El del activo no guarda cada observación de precio, solo el resumen. El de la empresa pone la palabra `coingecko` en `captured_at` y no tiene URL. Ningún número de la pantalla es un link al request.
- [ ] **Boletines.** Hay tres tarjetas (09:30, 16:00, fin de semana) con el gap líder y el score líder, más copiar y PNG. No se generan solas a esas horas, no hay umbral de alerta, y no hay `CRON_SECRET`.
- [ ] **Calendario: early closes.** El README los incluye. El cierre está fijo a las 16:00 ET. El 27 nov 2026 (viernes post-Thanksgiving) cierra antes y hoy se trata como un día de 16:00.
- [ ] **Cómo correrlo.** El README dice `npm install && npm run dev` en la raíz. No hay `package.json` raíz. Se levantan `api/` (`tsx src/index.ts`, puerto 8787) y `web/` (Vite). En esta máquina el escritorio está en el puerto 5199 porque 5173 lo usa otra app.
- [ ] **Pesos en `lib/treasury`.** Están en `api/src/score.ts` y se repiten en `web/src/lib/data.ts`.

## Pendiente

- [ ] **Fin de semana grabado.** El párrafo «Try one weekend» sigue con placeholders. No hay carpeta `data/` ni una respuesta de CoinGecko guardada. Sin ese archivo no hay replay offline ni hero con números reales. Los números de esta noche no se archivaron.
- [ ] **Track record del cheque del lunes.** El cheque se calcula al vuelo. No se guarda cada semana por activo.
- [ ] **Ancla en Solana.** Falta el Memo con el SHA-256 del boletín de fin de semana, escrito antes de la apertura del lunes, y el link a esa transacción.
- [ ] **Wallet, solo lectura.** Conectar una wallet de Solana y mostrar gap y paridad de lo que tiene. No se firma nada. Faltan `SOLANA_RPC_URL` y el cluster.
- [ ] **Blinks.** Las tarjetas de activo y de empresa como Solana Actions.
- [ ] **Endpoints del README que no se llaman.** `GET /rwas/list`, `GET /rwas/{id}/tickers`, `GET /rwas/issuers/list`, `GET /rwas/issuers/{id}`, pools, ohlcv onchain, holders chart, el árbol `public_treasury` por entidad, `GET /coins/categories`, `GET /insights`.
- [ ] **Gobiernos** con tesoro cripto. El tipo `Company` admite `Government`; ninguna fila lo usa.
- [ ] **Screenshots del hero y video de 3 minutos.** Siguen en el README como links vacíos.
- [ ] **Atribución de marca.** Hay texto. Falta el crédito en el formato de la [guía de CoinGecko](https://brand.coingecko.com/resources/attribution-guide).

## Decisiones ya tomadas

- **Dos procesos, no Next.js.** `web/` es Vite + React. `api/` es un HTTP server sin framework. El README habla de `NEXT_PUBLIC_SOLANA_CLUSTER` y de un solo `npm run dev`. Se cambió el 1 dic 2026 al armar el escritorio sobre el shell de nudu. Se revierte si el envío tiene que ser una sola app Next para cron y Solana.
- **Sin fixtures.** Si falta la clave, `/desk` responde 503 y la UI muestra ese texto. No se vuelven a mostrar números de muestra.
- **Factores ausentes suman 0.** Exposición, mNAV y flujo no se inventan. La UI avisa que quedaron en cero.
- **Paridad en la misma unidad.** Umbral 2.5× contra el precio agregado, y un precio por emisor. Se revierte si un emisor legítimo cotiza más lejos que eso del agregado.
- **El cheque del lunes es el último ya ocurrido**, no la próxima apertura. Se revierte si el producto debe mostrar «todavía no abre» en vez del lunes pasado.

## Qué queda, en orden

1. Guardar en `data/` la respuesta de un fin de semana real y llenar el párrafo del README con esos números. Es el requisito que el propio README marca como bloqueante para el envío.
2. Completar el score con los endpoints de tesorería por entidad, para que mNAV, exposición y flujo dejen de ser cero.
3. Pasar liquidez y trades a pools y a un conteo que cubra la sesión, no la última página.
4. Early closes, boletines programados y el Memo antes del lunes.
5. Wallet de solo lectura y Blinks.
6. `npm run dev` en la raíz, el link de cada número a su request, y el video.

Umbral de alerta: el README no da el número. No se asume uno.

## STOP

Parar y avisar, en vez de seguir, si al retomar esto pasa alguna de estas cosas:

- `GET http://127.0.0.1:8787/desk` no devuelve `source: "coingecko"` con `assets` y `companies`. La clave o el plan dejaron de servir.
- `api/src/score.ts` ya no exporta `treasuryScore` con los pesos 0.4 / 0.3 / 0.2 / 0.1.
- Alguien volvió a commitear números de muestra como si fueran CoinGecko. El README lo prohíbe.
