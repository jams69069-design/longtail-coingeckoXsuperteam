# Libro de sesión — plan para 5/5

Autoridad: este archivo. Quien lo ejecute no tiene el chat. Las decisiones de abajo cierran el producto.

Notas de ejecución: `docs/plans/session-ledger.notes.md`. Quien implemente anota ahí cada desvío y cómo terminó la corrida. Un desvío que invierta una decisión de este archivo, o que cruce su `Flips if`, para y avisa. Cualquier otro desvío se toma por la opción conservadora, se anota y se sigue.

Fuentes leídas enteras para este plan, el 2 dic 2026: el listing de Superteam del track Analytics, la receta Tokenized stocks on Solana, `README.md`, `docs/spec.md`, `api/src/desk.ts`, `api/src/session.ts`, `api/src/score.ts`, `api/src/coingecko.ts`, `api/src/index.ts`, `web/src/App.tsx`, `web/src/lib/data.ts`, `web/vite.config.ts`, `api/package.json`, `web/package.json`, `.env.example`. El chat del 1–2 dic 2026 fijó público, límite y el objetivo de llegar a 5/5 con tres devs, tirando lo que sobre.

## Outcome

El 1 dic 2026 el producto muestra dos cosas en una pantalla (gap de equities tokenizados y un score de tesorería que empató en 40) y el README describe features que el servidor no hace. Un juez no lo corre con `npm install && npm run dev`, Solana es una página de `/trades`, y no hay una conclusión grabada.

El producto que sale de este plan es uno. A las 16:00 ET, con el mercado cerrado y a las 09:30 ET, muestra cuánto se movió en Solana un stock, ETF o commodity tokenizado respecto del último cierre de la NYSE, si el pool tenía reserva, si los emisores de la misma unidad coincidían, y si el lunes confirmó el precio que quedó anclado antes de la campana. Cada cifra visible es un campo de CoinGecko y lleva la URL del request, sin la clave. La lectura en voz alta dice solo esos campos.

Decidido por Imanol, 2 dic 2026, en el chat: la hipótesis a construir es esa. Tesorerías, wallet, Blinks y un modelo que cuente noticias quedan fuera de este plan.

### Qué es un 5 en cada fila

La nota la pone el juez. Este plan llama 5 a la evidencia de abajo, observable por alguien que no escribió el código. Si esa evidencia está, el criterio quedó cubierto. El puesto sigue dependiendo de las otras entradas.

| Criterio | Evidencia de 5 |
|---|---|
| ¿Alguien lo usaría la semana que viene? | Una pantalla, un trabajo. El viernes 4 dic 2026 a las 16:00 ET queda guardado el cierre. El domingo 6 queda un JSON congelado y un Memo con block time anterior al lunes 7 dic 2026 09:30 ET. El lunes la columna compara la apertura contra ese precio. Hay tarjeta PNG, texto para copiar y CSV con `captured_at` y la URL. Alguien que publica el número se lleva esas tres cosas sin pedir otra cuenta. |
| CoinGecko mueve el producto | En vivo, cada número de la tabla sale de un campo parseado de una respuesta guardada en `data/samples/` o de `/desk`. No hay fallback a `priceNow`. La liquidez es reserva del pool, no volumen horario. Si la muestra de trades no cruza el cierre, no hay ratio. La atribución visible es la cadena `Data by Coingecko API`. |
| Un juez lo corre desde el README | En un clon limpio, `npm install && npm run dev` levanta api en 8787 y web en 5173, y `http://127.0.0.1:5173` muestra el fin de semana commiteado aunque falte la clave. Con clave, `/desk` devuelve `source: "coingecko"`. `.env.example` lista solo variables que el README explica. El README no nombra tesorería, wallet, Blinks ni cron. |
| Solana de verdad | El fin de semana congelado tiene un Memo del programa `MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr` en devnet (o mainnet, si hubo SOL). La pantalla enlaza el explorer. El hash de la pantalla coincide con el memo. Los pools y los trades de Solana alimentan columnas, no un párrafo de Método. |
| UX y relato de 3 minutos | La primera pantalla responde la pregunta sin cambiar de sección. Hay URL pública. El video dura como máximo 3 minutos y muestra una sola conclusión: el precio anclado contra la apertura del 7 dic, con la transacción. El README tiene de 2 a 4 capturas. |

## Calendario

Hoy es miércoles 2 dic 2026. El único fin de semana cómodo es el 5–6 dic. El siguiente (12–13 dic, apertura el 14) deja un día antes del cierre de envío, 15 dic 2026 23:59 UTC.

| Momento | Hora | Qué tiene que existir |
|---|---|---|
| Vie 4 dic | 16:00 ET / 18:00 ART | `npm run capture` guarda las respuestas crudas del cierre. Si la UI no está, el script igual corre. |
| Dom 6 dic | antes de las 21:00 ART | Una persona corre `npm run freeze`. Revisa que el Memo quedó confirmado. |
| Lun 7 dic | 09:30 ET / 11:30 ART | `npm run open` agrega la apertura contra el JSON congelado. No se reescribe el JSON del domingo. |
| 8–13 dic | — | URL, capturas, video, README final. |
| Lun 15 dic | 23:59 UTC / 20:59 ART | Envío. |

Dueño del freeze el domingo: lo nombra el equipo el 2 dic y se escribe en las notas. Si el domingo a las 21:00 ART no corrió, se abandona ese fin de semana y se repite el 12–13. No se firma un Memo el lunes diciendo que es el precio del domingo.

## Approach

Se tira la segunda mitad del producto y se corrige la primera. El código que se extiende es `api/src/session.ts`, `api/src/desk.ts` y `api/src/coingecko.ts`. El cliente `cg()` ya cachea, manda la clave por header y no la pone en la URL. Se sigue usando.

El fallo concreto del gap está acá. El cierre falta y se reemplaza por el precio de ahora, así que el gap imprime 0:

```108:109:api/src/desk.ts
  const closeAt = lastSessionClose()
  const sessionClose = nearest(prices, closeAt, 'before') ?? priceNow
```

El cierre está fijo a las 16:00, también el 27 nov 2026, que fue cierre temprano:

```71:75:api/src/session.ts
export function lastSessionClose(now = Date.now()) {
  let parts = etParts(now)
  for (let i = 0; i < 12; i += 1) {
    const close = etInstant(Number(parts.year), Number(parts.month), Number(parts.day), 16, 0)
```

La liquidez que se muestra es el ratio de volumen horario, y el denominador de la sesión cae al volumen de 24 h si el chart no parte:

```117:117:api/src/desk.ts
  const volumes = volumeSplit(chart.tokenized_total_volumes ?? [])
```

```171:171:api/src/desk.ts
    liquiditySession: volumes.session || market.tokenized_market_data?.total_volume || 1,
```

Esas tres líneas se van. `volumeSplit` se va con ellas.

### Contrato del payload

`api/src/types.ts` exporta esto. `web/src/lib/data.ts` lo copia campo por campo. No se comparte el archivo entre paquetes: no hay workspace de TypeScript unificado, y armar uno no es parte del plan.

```ts
export type SessionAsset = {
  id: string
  ticker: string
  name: string
  kind: 'Stock' | 'ETF' | 'Commodity'
  solanaMint: string | null
  sessionClose: number | null
  closeAt: string | null
  priceNow: number | null
  gap: number | null
  pool: {
    address: string | null
    reserveUsd: number | null
    reserveAtClose: number | null
    liquidityRatio: number | null
  }
  trades: {
    offHours: number | null
    session: number | null
    partial: boolean
  }
  issuers: { name: string; price: number; parity: number }[]
  paritySpan: number | null
  api: { chart: string; pools: string | null; trades: string | null }
}

export type Desk = {
  source: 'coingecko'
  fetchedAt: string
  session: 'open' | 'closed' | 'weekend'
  closeAt: string | null
  nextOpenAt: string | null
  assets: SessionAsset[]
}
```

`gap` es `null` cuando `sessionClose` es `null`. Nunca `0` por falta de punto. `liquidityRatio` es `reserveUsd / reserveAtClose` solo si ambos son números positivos. `reserveAtClose` sale del JSON del último `capture`, no de un endpoint histórico. `trades.partial` es `true` cuando la muestra no tiene un trade anterior al cierre y otro posterior. Con `partial: true`, `offHours` y `session` van `null`.

`sameUnit` queda como está: descarta un precio fuera de `(0.4, 2.5)` veces el agregado, y un emisor repetido se queda con el precio más cercano al agregado. Eso ya está en `api/src/desk.ts` líneas 52–56 y 149–154. La línea 155, que inventa `{ name: 'Aggregate', price: priceNow }` cuando nadie pasa el filtro, se borra. Si no queda ningún emisor, `issuers` es `[]` y `paritySpan` es `null`.

### Módulos

| Archivo | Dueño | Rol |
|---|---|---|
| `api/src/types.ts` | A, en el slice 1, después nadie lo cambia sin anotar | Contrato |
| `api/src/session.ts` | A | Cierre, cierre temprano, apertura |
| `api/src/gap.ts` | A | Arma cierre, gap, emisores, URLs de chart. Lo llama `desk.ts` |
| `api/src/onchain.ts` | B | Pool y trades. Lo llama `desk.ts` |
| `api/src/desk.ts` | Quien mergee último entre A y B | Solo junta `gap` + `onchain` después de los slices 2 y 3. Hasta entonces no se reescribe entero |
| `api/src/capture.ts` | B | `npm run capture` y `npm run open` |
| `api/src/freeze.ts` | A | Hash canónico y Memo |
| `api/src/index.ts` | C | Rutas y, en producción, `web/dist` |
| `web/src/App.tsx` | C | Una pantalla |
| `scripts/dev.mjs` | C | Los dos procesos |
| `README.md` | C | Se reescribe al final, cuando lo de arriba existe |

A es el dev de la sesión. B el de onchain y archivos. C el de pantalla, runner y envío. Si se intercambian los roles, se anota en las notas antes de tocar archivos. Dos personas no editan el mismo archivo el mismo día.

`desk.ts` después de los slices 2 y 3 queda en el ensamble. A y B no le agregan fórmulas: las ponen en `gap.ts` y `onchain.ts`.

### Qué se borra

De `api/src/desk.ts`: `buildCompanies`, `coinVol`, el tipo `TreasuryList`, `volumeSplit`. De la UI: las páginas Tesorería, Boletines y el bloque de Método que nombra Memo, wallet o Blinks en presente. `api/src/score.ts` se borra cuando nada lo importa. El logo y el texto `nudu` se reemplazan por `24/7 Macro`. No se reescribe `web/src/styles/app.css` entero. Se sacan las pantallas que sobran y se deja el sistema visual.

### Correrlo

No hay `package.json` en la raíz. Se agrega uno, sin workspaces y sin `concurrently`. `scripts/dev.mjs` hace spawn de `npm run dev --prefix api` y `npm run dev --prefix web`, reenvía la señal, y si uno muere mata al otro. `postinstall` corre `npm install --prefix api` y `npm install --prefix web`.

```json
{
  "private": true,
  "scripts": {
    "postinstall": "npm install --prefix api && npm install --prefix web",
    "dev": "node scripts/dev.mjs",
    "capture": "npm run capture --prefix api",
    "freeze": "npm run freeze --prefix api",
    "open": "npm run open --prefix api",
    "start": "npm run start --prefix api",
    "test": "npm test --prefix api"
  }
}
```

Vite ya proxea `/api` a `127.0.0.1:8787` y le saca el prefijo (`web/vite.config.ts`). No se cambia el proxy. Hoy `api/src/index.ts` solo responde `/health` y `/desk`. El slice 8 agrega dos cosas: `GET /weekend`, y servir `web/dist` para el resto de las rutas cuando existe esa carpeta. `npm start` no se usa en el desarrollo.

### Persistencia

Archivos, y nada más:

- `data/samples/rwa-markets.json`
- `data/samples/rwa-market-chart.json`
- `data/samples/token-pools.json`
- `data/samples/token-trades.json`
- `data/captures/2026-12-04.json` — viernes 16:00 ET. Se commitea.
- `data/captures/2026-12-06.json` — lo que `freeze` baja el domingo antes de hashear. Se commitea.
- `data/weekends/2026-12-04.json` — el congelado. Se commitea. No se reescribe el lunes.
- `data/weekends/2026-12-04.memo.json` — `{ cluster, signature, blockTime }`. Se commitea.
- `data/ledger.json` — filas `{ friday, id, anchored, weekendImplied, mondayOpen, check }`.

Los dos captures tienen esta forma. Un asset, el primero de `/rwas/markets` que tenga mint en Solana, alcanza para los samples. El capture guarda todos los de la tabla:

```json
{
  "capturedAt": "2026-12-04T21:00:00.000Z",
  "closeAt": "2026-12-04T21:00:00.000Z",
  "markets": [],
  "assets": {
    "asset-id": { "chart": {}, "detail": {}, "pools": {}, "trades": {} }
  }
}
```

`capture` solo escribe el archivo del viernes. No hashea y no llama a Solana. `freeze` hace, en este orden: lee el capture del viernes y para si no está; baja el estado del domingo y lo escribe en `data/captures/2026-12-06.json`; arma `assets` con la función de abajo; hashea; manda el Memo; recién después escribe el JSON del fin de semana. Si el Memo falla, no escribe el fin de semana.

De dónde sale cada campo del congelado:

| Campo | Fuente |
|---|---|
| `sessionClose`, `closeAt` | Chart del viernes, último punto `<= closeAt` del viernes. Si no hay punto, `sessionClose` es `null`. |
| `reserveAtClose` | Pools del viernes, misma regla de pool que abajo. |
| `priceNow`, `reserveUsd` | Markets y pools del domingo. |
| `trades` | Trades del domingo. |
| `issuers`, `paritySpan` | Detail y `/coins/markets` del domingo. |

`npm run open` no toca esos archivos. Lee el fin de semana, pide `GET /rwas/{id}/market_chart?days=8&interval=hourly` para cada `id`, y toma `mondayOpen` como `nearest(prices, apertura, 'after')` con `apertura` = 7 dic 2026 09:30 ET. `weekendImplied` es el `priceNow` congelado el domingo, no un punto del chart. `check = 100 * (mondayOpen - weekendImplied) / weekendImplied` cuando los dos son números positivos. Si `mondayOpen` es null, `check` es null. Escribe solo `data/ledger.json`.

Hash: SHA-256 de `canonical({ closeAt, assets })`. `frozenAt` no entra en el hash. `canonical` ordena las claves de cada objeto y usa `JSON.stringify` sin espacios. El Memo es la línea `247macro:` más el hex de 64 caracteres. Reconstruir es volver a correr esa función sobre los dos captures. Si el resultado no coincide con el Memo, no se publica el archivo.

Sin clave, el navegador pide `GET /api/desk`. Si responde 503, `web/src/lib/live.ts` pide `GET /api/weekend`. Esa ruta lee `data/weekends/2026-12-04.json`. Si el archivo no existe, responde 404 con `{ "message": "Todavía no hay fin de semana guardado." }`. La prueba del juez sin clave es del slice 8, cuando ese archivo ya está commiteado. El slice 1 solo prueba que `npm run dev` levanta y que `GET /health` responde `{ "ok": true }`.

Solana: `@solana/web3.js` en `api/`. Es la única dependencia nueva. `SOLANA_KEYPAIR_PATH=./solana-keypair.json`, relativo a la raíz. El archivo es el JSON de `solana-keygen`: un array de 64 números. Se lee con `Keypair.fromSecretKey(Uint8Array.from(JSON.parse(texto)))`. `.gitignore` suma `solana-keypair.json`. `capture`, `freeze` y `open` llaman a `loadEnv()` de `api/src/env.ts` antes de leer variables. Si el archivo no está, `freeze` termina con código 1 y el texto `Falta SOLANA_KEYPAIR_PATH`. La web sigue andando. Cluster por `SOLANA_CLUSTER`. Default `devnet` y `https://api.devnet.solana.com`. En devnet, `freeze` pide 1 SOL de airdrop si el balance es 0. No se pide mainnet.

### Plantilla de la lectura

La genera `web/src/lib/script.ts`. No llama a ningún modelo. Un botón `Leer` de la fila seleccionada llama a `speechSynthesis` con ese string. No habla al cargar, ni lee las otras filas.

`closeAt` se muestra con `Intl.DateTimeFormat('es-AR', { timeZone: 'America/New_York', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })` y el sufijo ` ET`.

Si `gap` es null, la primera oración es `{ticker}. Sin cierre guardado, no hay gap.` y no se dicen precio ni gap. Si `trades.partial` es true, no se dicen los conteos y se agrega `La muestra de trades no cruza el cierre.` Si `reserveAtClose` es null, no se dice el ratio y se agrega `Todavía no hay reserva guardada en el cierre.`

Ejemplo con gap null y trades parciales: `SNXX. Sin cierre guardado, no hay gap. Todavía no hay reserva guardada en el cierre. La muestra de trades no cruza el cierre.`

```
{ticker}. Cierre {closeAt} a {sessionClose}. Solana ahora {priceNow}, gap {gap}.
Emisores, de {min} a {max}, {paritySpan} contra la mediana.
Pool {pool.address}, reserva {reserveUsd}. Contra el cierre guardado, {liquidityRatio}.
Trades de la muestra: {offHours} fuera de horario, {session} en la sesión.
```

El PNG lo dibuja `web/src/lib/exportDesk.ts`, que hoy escribe `nudu` y deja de hacerlo. Cuatro líneas, en este orden: `24/7 Macro`, `{ticker}` y el gap o `sin gap`, `Cierre {sessionClose} · Solana {priceNow}`, `Data by Coingecko API`. El CSV tiene una fila por activo, no una por hora. `captured_at` es `fetchedAt` en vivo y `frozenAt` cuando se exporta el fin de semana. La URL es `api.chart`.

## Decisions

- **¿Tesorería en este envío?** No. Decidido por Imanol, 2 dic 2026. El score no ordena y el público del plan es quien publica el precio de la sesión. Medido: `buildCompanies` pasa `flow: null` (`api/src/desk.ts` 218–243). Los ceros que producen el 40 son `drivers.exposure`, `drivers.mnav` y `drivers.flow` en `api/src/score.ts` 40–44. Las seis empresas en 40 están en `docs/spec.md` línea 17. Flips if: el equipo deja el libro de sesión y se cambia de track.
- **¿Modelo de lenguaje para el minuto?** No. Decidido en el plan, 2 dic 2026, a partir del límite que Imanol cerró en el chat: la voz solo dice campos. Una plantilla no puede agregar una causa. Medido: no hay cliente de LLM en el repo. Flips if: el video exige un archivo de voz generado. En ese caso el modelo recibe únicamente el string de la plantilla y se lo queda una persona si el audio dice algo que la plantilla no dice.
- **¿Cron para el boletín?** No. El block time del Memo es la prueba, y un cron que corre tarde la anula. Una persona corre `npm run freeze`. Flips if: el freeze del domingo 6 queda automatizado y un humano confirma el tx antes de dormir.
- **¿De dónde sale la liquidez contra la sesión?** De dos snapshots nuestros, viernes y después. No de un histórico que este plan no vio en el código. El endpoint de pools se trata como foto del momento. `reserveAtClose` queda `null` hasta el primer `capture`. Flips if: una respuesta real de CoinGecko trae serie histórica de reserva. Entonces se usa esa serie, se guarda el sample, y se anota el campo exacto en las notas.
- **¿Cluster del Memo?** Devnet por defecto, para que un juez lo vea sin SOL de mainnet. Flips if: el 4 dic alguien confirma por escrito en las notas que hay SOL en mainnet y un RPC. El fin de semana publicado pasa a mainnet. El default del `.env.example` sigue en devnet.
- **¿Reescribir la UI?** No. Se borran páginas y el marca `nudu`. `app.css` se queda. Flips if: en la primera grabación de prueba el sidebar sigue leyéndose como otro producto. Ahí se cambia el header, no el sistema de estilos.
- **¿Workspaces de npm?** No. `postinstall` en los dos paquetes que ya tienen lockfile. Flips if: `npm install` en la raíz no instala `api/` o `web/`.

## Boundaries

Fuera de este plan, aunque el README de hoy lo prometa: score de tesorería, gobiernos, wallet, Blinks, holders chart, `/coins/categories`, `/insights`, alertas con umbral, cron, video generado por un modelo, y cualquier gap para un activo sin mint de Solana. Esos activos no entran en la tabla.

No se backdatea un Memo. Una semana anterior puede aparecer en el ledger con `anchored: false`, calculada del chart, y la UI dice `reconstruido, sin ancla`. El 27 nov 2026 se trata como cierre a las 13:00 ET al reconstruir esa semana. El ejecutor confirma esa hora en el calendario de la NYSE antes de codificar otras fechas. Entre el 2 y el 15 dic 2026 no hay feriado de NYSE que este plan conozca. No se inventan más cierres tempranos.

## Slices

Propuesta, no tickets separados. El equipo confirma el corte antes de partirlos en archivos.

1. **Contrato y runner.** Bloqueado por: nadie. Entrega: `types.ts` y el runner. `desk.ts` sigue con `buildAsset` y la web sigue booteando. El ensamble `gap` + `onchain` queda cuando cierran los slices 2 y 3, no en este. `.env.example` lista `COINGECKO_API_KEY`, `COINGECKO_API_PLAN`, `SOLANA_RPC_URL`, `SOLANA_CLUSTER`, `SOLANA_KEYPAIR_PATH`. Dueño: A en los tipos, C en el runner. C no espera a A para el runner.
2. **Gap honesto.** Bloqueado por: 1. Entrega: `api/src/gap.ts`, cierre a las 13:00 ET el 27 nov 2026, `sessionClose` null si no hay punto, tests de `session.ts`. `desk.ts` llama a `gap.ts` para cierre, gap y emisores, y sigue calculando él el volumen y los trades hasta el slice 3. Dueño: A.
3. **Pool, trades y captura del viernes.** Bloqueado por: 1 para el parser. La captura cruda no espera al ratio. Entrega: `api/src/onchain.ts`, columnas de reserva y de trades con `partial`, los cuatro archivos de `data/samples/`, y `npm run capture` probado antes del viernes 18:00 ART. Al mergear, `desk.ts` queda como ensamble de `gap.ts` y `onchain.ts`. Si el slice 2 todavía no mergeó, B deja el cálculo del gap donde esté y solo reemplaza volumen y trades. Dueño: B.
4. **Una pantalla.** Bloqueado por: nadie para borrar. No se da por cerrada hasta que 2 y 3 están mergeados y las etiquetas coinciden con los campos. Queda un solo render, sin `PageId` y sin nav. Columnas: Ticker, Cierre, Solana, Gap, Emisores, Reserva, Trades. El texto de la interfaz va en español. Las fórmulas que el código sí cumple viven en un `<details>` al final, no en una sección. Dueño: C.
5. **Congelar y Memo.** Bloqueado por: 2 y 3. Entrega: `npm run freeze` escribe el JSON, el hash y el Memo en devnet, y la pantalla enlaza la firma. Dueño: A. Corre el domingo 6, la persona nombrada.
6. **Apertura del lunes.** Bloqueado por: 5. Entrega: `npm run open` el 7 dic agrega la fila anclada y no modifica el JSON del domingo. Las semanas reconstruidas, si se hacen, llevan `anchored: false` y pueden empezar después del slice 2, en el mismo archivo de ledger, sin esperar al Memo. Dueño: B.
7. **Lectura, PNG y CSV.** Bloqueado por: 4. Entrega: el string de la plantilla, copiar, PNG y CSV salen de los mismos campos. Dueño: C.
8. **Envío.** Bloqueado por: 5, 6 y 7. Entrega: URL pública, 2 a 4 capturas, README que coincide con el repo, video de hasta 3 minutos con el guion de Verificación. Dueño: C, con los tres en la grabación.

## Verificación

Tests con el runner de Node, sin framework nuevo. `api/package.json` gana `"test": "tsx --test src/**/*.test.ts"`.

Casos en `api/src/session.test.ts`:

- El 27 nov 2026 a las 12:00 ET está en sesión. A las 13:00 ET es el cierre. A las 14:00 ET está fuera.
- El 26 nov 2026 no tiene cierre: es feriado y ya está en `HOLIDAYS`.
- El 4 dic 2026 a las 16:00 ET es un cierre normal. `lastSessionClose` a las 12:00 ET del 5 dic 2026 y del 6 dic 2026 devuelve ese viernes 16:00 ET. Esas dos fechas no son sesión (`isClosed` es true). El gap del fin de semana usa ese cierre.
- `nearest` no inventa un punto. El gap, dado `sessionClose === null`, es `null`.

Casos en `api/src/freeze.test.ts`:

- Dos objetos con las mismas claves en distinto orden hashean igual.
- El Memo es `247macro:` más 64 hex.

Corrida de un juez, en una carpeta recién clonada, sin `.env`:

1. `npm install && npm run dev`
2. Abrir `http://127.0.0.1:5173`
3. Se ve el fin de semana commiteado, la firma, y el texto `Data by Coingecko API`
4. No aparece tesorería, ni `nudu`, ni un botón que prometa wallet o Blinks
5. Matar el proceso y repetir con `.env` de ejemplo copiado y una clave válida: `/desk` responde `source: "coingecko"` y un activo sin punto de cierre muestra vacío, no `0`

Captura del viernes, antes de las 18:00 ART del 4 dic:

- `npm run capture` crea `data/captures/2026-12-04.json`
- El archivo contiene el cuerpo de `/rwas/markets`, de un `market_chart` y de un `pools`, y no contiene la clave

Freeze, domingo 6:

- `npm run freeze` imprime una firma
- `https://explorer.solana.com/tx/<firma>?cluster=devnet` muestra el Memo
- `blockTime` de esa tx es anterior a las 09:30 ET del 7 dic 2026
- Volver a hashear `data/weekends/2026-12-04.json` da el hex del Memo

Lunes 7, después de las 11:30 ART:

- `npm run open` agrega `mondayOpen` y `check` en el ledger
- `git diff data/weekends/2026-12-04.json` está vacío

Video, guion y nada más. Máximo 3 minutos.

1. La pregunta, en una oración: qué precio tenía Solana antes de que abriera Nueva York.
2. Una fila del viernes 4, con cierre y URL.
3. El congelado del domingo y la transacción, mostrando la hora del bloque.
4. La apertura del lunes 7 contra ese precio.
5. El CSV y la oración que el producto no dice: no explica por qué se movió.

## Docs

`README.md` hoy es el pitch y queda falso. Se reescribe en el slice 8, no antes: un README adelantado fue el problema del 1 dic. `docs/spec.md` describe el producto viejo. En el slice 4 se le agrega arriba una línea: `Superado por docs/plans/session-ledger.md el 2 dic 2026.` No se reescribe el spec entero.

## Recovery

El JSON del domingo no se migra. Si el freeze sale mal, se borra `data/weekends/2026-12-04.json` y el `.memo.json` de esa fecha, y se corre de nuevo mientras el block time pueda quedar antes de las 09:30 ET del lunes. Si el Memo ya está en la cadena y el JSON local no matchea, manda la cadena: se reconstruye el archivo desde el capture hasta que el hash coincida, o se deja el archivo sin publicar. No se edita el Memo.

Un `capture` se puede repetir el viernes. El del domingo no pisa al del viernes: son archivos distintos.

## Reglas que el ejecutor no elige

`session` de `Desk`: `weekend` si el día ET es sábado o domingo. `open` si `inRegularSession` es true, usando el cierre de ese día (13:00 ET si está en el set de cierres tempranos, si no 16:00). `closed` en cualquier otro caso, incluido un feriado de lunes a viernes. La UI traduce: `open` → `Sesión`, `closed` → `Fuera de horario`, `weekend` → `Fin de semana`. No se usan los rótulos de `web/src/lib/format.ts`.

Pool: si el sample trae `data[]` con `attributes.reserve_in_usd` y `attributes.address`, se elige el de mayor `reserve_in_usd` numérico y esos dos campos alimentan `pool.address` y la reserva. Si esas claves no están, se guarda el body y se para, como dice STOP. No se prueba otro nombre.

Trades, solo cuando `partial` es false. `partial` es true si en la muestra no hay un trade con tiempo `<= closeAt` y otro con tiempo `> closeAt`. No se piden más páginas salvo que el sample traiga un campo de cursor o de página siguiente, y ese campo se anota en las notas antes de usarlo. Con `partial` false: `session` cuenta trades con tiempo en `[apertura de esa sesión, closeAt)` que caen en `inRegularSession`. `offHours` cuenta trades con tiempo en `[closeAt, próxima apertura)`. La apertura de esa sesión es 09:30 ET del día del cierre.

`frozenAt` es la hora ISO en que `freeze` arma el objeto, se guarda en el JSON del fin de semana fuera del hash, y es el `captured_at` de esa exportación.

## STOP

Parar y avisar, sin inventar un campo ni una fecha, si pasa alguna de estas:

- `npm install && npm run dev` en la raíz no llega a abrir la web después del slice 1.
- Una respuesta real de `/onchain/networks/solana/tokens/{address}/pools` no trae una reserva en USD con un nombre de campo reconocible. Se guarda el body en `data/samples/` y se pregunta cuál campo usar.
- La página de `/trades` no alcanza el cierre del viernes y la respuesta no trae cursor ni página. Se deja `partial: true` y no se calcula ratio. Eso no es un stop: es el comportamiento pedido. El stop es inventar páginas que la respuesta no ofrece.
- El calendario de la NYSE no marca el 27 nov 2026 como cierre a las 13:00 ET.
- El domingo 6 a las 21:00 ART no hay freeze confirmado.
- Alguien propone firmar el Memo después de las 09:30 ET del lunes 7 y dejarlo como prueba de ese fin de semana.
- `api/src/score.ts` vuelve a alimentar la UI.

## Finish

La corrida termina de una de estas tres formas, y se escribe en las notas:

- El lunes 7 el ledger tiene una fila `anchored: true` del 4 dic, el video muestra esa fila, y un clon limpio cumple la corrida del juez.
- El domingo 6 no hubo freeze. El siguiente intento queda aislado al 12–13 dic, con el mismo plan, sin features nuevas.
- Falta algo que este plan no cubre (host, SOL, clave de CoinGecko). Se nombra eso y no se rellena con otro producto.

## Supuestos sin verificar

- El equipo tiene clave de CoinGecko Analyst hasta el 31 dic 2026. El 1 dic `/desk` respondió 200 con esa clave. Sigue siendo cierta solo si la clave no se revocó.
- Hay un host para la URL pública. Nadie lo eligió. Hay que nombrarlo el 2 dic. Si el 4 dic no hay host, el video de localhost no cubre el criterio de URL.
- El airdrop de devnet funciona desde la red del equipo. Si falla, el Memo espera a que alguien pase un keypair con saldo, y se anota.
- Entre el 2 y el 15 dic 2026 la NYSE no agrega un cierre temprano. Se rechequea el viernes 4 a la mañana.
