# Spec — Long Tail / MacroStrategy (`Analytics, Data & Media`)

Estado: **Borrador para aprobación del mantenedor** (flujo spec-driven según [`AGENTS.md`](../../AGENTS.md)).
Track objetivo: **Analytics, Data & Media** (Long Tail: CoinGecko API Hackathon on Solana).
Backend único: **`api-rs/` (Rust)** — Frontend: **`web/` (Vite + React)** — Superficie pública: **read-only (`GET`/`HEAD`) detrás de nginx**.

---

## 1. Problema actual y objetivo del producto

Hoy la plataforma tiene una base técnica sólida en Rust (`api-rs/`) y despliegue vivo en Railway, pero presenta **cuatro brechas de producto** que impiden destacar en `Analytics, Data & Media`:

1. **Veredictos vacíos (`Wait` / `Neutral` / `0`):**
   - `api-rs/src/tape.rs` devuelve `reading: { side: None, score: 0 }` y `paint` vacío (`marks`, `boxes`, `band`, `shadow`).
   - `api-rs/src/sessiondesk.rs` fija `tape: None` en todos los activos de `/weekend`, por lo que `web/src/lib/read.ts` y `web/src/ui/Read.tsx` muestran siempre `Wait`, `Neutral (50)` o `"There is no pool to read."`.
2. **Crypto discriminado y limitado:**
   - `api-rs/src/catalog.rs` solo carga 30 tokens de `category=solana-ecosystem`.
   - `web/src/lib/read.ts` fuerza `"Wait"` cuando `focus === 'coin'`.
   - `GET /api/tape?coin=...` falla con `502` si el token no tiene pool en Solana (por ejemplo `bitcoin`).
3. **Sin gancho diario ni screener accionable:**
   - Falta una vista de ranking diario multi-activo (**RWA + Crypto**) que responda en segundos *qué activos presentan mayor convicción o dislocación hoy* y por qué.
4. **Módulos existentes desconectados de la UI:**
   - `web/src/views/Scoreboard.tsx` (`/api/oracle`, `/api/backfill`), `GET /api/desk` (incluyendo **Treasury Risk Score** de `api-rs/src/score.rs`) y `api-rs/src/insights.rs` existen en el repositorio pero no están integrados en la navegación principal (`web/src/App.tsx`).

### Propuesta de valor

Convertir Long Tail en una **mesa de inteligencia analítica 24/7 para Solana RWAs + Mercado Crypto**:
- **Lectura accionable basada en datos** (recomendación analítica determinista con invalidación explícita, **sin** ejecución de órdenes ni consejo financiero).
- **Cada métrica, driver y puntaje (0–100) es 100% transparente, reproducible con tests unitarios y trazable al endpoint de CoinGecko / on-chain sin exponer credenciales.**
- **Proxy y ausencia de datos etiquetados:** si falta historia suficiente (`< 20` velas cerradas) o liquidez mínima on-chain (`< $10,000` de reserva), el veredicto cae a `Wait` / `Neutral` explicando exactamente qué faltó. Nunca se fabrican números.

---

## 2. Arquitectura del modelo de Scoring (`api-rs/src/analytics.rs`)

Todo el cómputo de señales y puntajes vive en un nuevo módulo Rust **`api-rs/src/analytics.rs`** y alimenta de forma consistente:
- `GET /api/tape` (`reading` y `paint`)
- `GET /api/weekend` (`asset.tape` completo en `PoolCard`)
- `GET /api/screener` (ranking unificado RWA + Crypto)

### 2.1 Tape Score Técnico (`0–100`, sobre velas diarias cerradas)

Se calcula únicamente con velas cerradas (`candles.len() >= 20`). Con `< 20` velas devuelve `side: None`, `score: 0` y nota explícita (`"<N> closed candles. A verdict needs 20."`).

Mantiene exactamente la estructura de 5 factores de `PoolCard.factors` (`web/src/lib/crypto.ts` y `web/src/App.tsx`) para compatibilidad directa con la UI:

| Factor | Peso | Qué mide (fórmula determinista sobre OHLCV cerrado) |
|---|---:|---|
| **Dislocación / Sweep** (`manipulation`) | **25** | Detecta si en las últimas 3 velas hubo barrido de liquidez contra el mínimo/máximo de las 14 velas previas (`[n-17..n-3]`) con rechazo (`wick >= 35%` del rango de vela y cierre de vuelta dentro del rango), o si la última vela tiene z-score de retorno `>= 1.5σ` con absorción. En RWAs agrega prima si hay reversión o confirmación respecto al `gap` contra cierre NYSE (`\|gap\| >= 1%`). |
| **Estructura** (`structure`) | **25** | Mide régimen con `EMA_8` vs `EMA_21` normalizado por `ATR_14` (`15 pts` cuando `\|EMA_8 - EMA_21\| / ATR_14 >= 0.25`, saturando en `1.5`) + confirmación de ruptura de swing reciente (último máximo/mínimo de 5 velas, `10 pts`). Si EMA y ruptura se contradicen, capea a `10 pts`. |
| **Zona de Valor** (`zone`) | **20** | Calcula `eq = (high_20 + low_20) / 2` y posición relativa `pos = (close - low_20) / (high_20 - low_20)`. Para `long`: favorece zona de descuento (`pos <= 0.50`, máximo cerca de `0.15–0.35`, penaliza `pos > 0.80`). Para `short`: favorece zona premium (`pos >= 0.50`, máximo cerca de `0.65–0.85`). En RWAs fuera de horario pondera además prima/descuento vs cierre NYSE. |
| **Nivel Clave / POI** (`poi`) | **15** | Identifica el Fair Value Gap (FVG) o bloque de impulso no mitigado más reciente (`cuerpo > 1.2 * ATR_14`) de las últimas 20 velas y mide proximidad `d = \|close - band_mid\| / ATR_14`: dentro de `0.5 ATR` suma `15 pts`, decae linealmente hasta `1.5 ATR` (`5 pts`), fuera vale `0`. |
| **Volumen y Liquidez** (`volume`) | **15** | Relación de volumen relativo `rvol = v_last / sma_v20`: `clamp((rvol - 0.8) / 1.2, 0, 1) * 10` (`0–10 pts`) + calidad de reserva on-chain cuando hay pool Solana (`0–5 pts` en escala logarítmica entre `$10,000` y `$250,000`; `< $10,000` vale `0`). |

#### Regla de Veredicto del Tape (`side`, `score`, `invalidation`)

1. Se evalúan ambos escenarios (`score_long`, `score_short`) sobre los 5 factores.
2. Sea `best_side` el de mayor puntaje y `margin = |score_long - score_short|`:
   - Si `candles.len() < 20` -> **`side = None` (`Wait`)**, `score = 0`.
   - Si existe pool Solana y `reserve_usd < 10_000` -> **`side = None` (`Wait`)**, `risk = "Thin pool liquidity (<$10k USD)."` (guardrail anti-trampas).
   - Si `best_score >= 60` **y** `margin >= 12` -> **`side = Some(best_side)`** (`A+ Setup` si `score >= 75`, `Setup` si `60..74`).
   - En cualquier otro caso -> **`side = None` (`Wait`)**, con motivo explícito en `risk` (ej. `"Conflict between trend structure and discount zone"`, `"Low margin between long and short setups"`).
3. **Invalidación (`level`) y Entrada de referencia (`entry`):**
   - `entry`: último cierre diario cerrado o punto medio del POI activo.
   - `level`: mínimo reciente de invalidación (`swing_low - 0.5 * ATR_14` para `long`, `swing_high + 0.5 * ATR_14` para `short`).
4. **Paint & Proyección Estadística (`paint`):**
   - `boxes`: último OB / FVG activo detectado en las 20 velas.
   - `band`: `{ high, low, eq }` del rango de 20 velas.
   - `marks`: eventos detectados (`spring`/`utad`, `mss`, `sos`/`sow`, `signal` en el punto activo).
   - `shadow`: abanico estadístico de 5 barras futuras a `±1σ` basado en volatilidad realizada (`real_vol` de las últimas 20 velas), etiquetado como proyección de volatilidad histórica (`"Historical ±1σ volatility cone, not a forecast"`).

### 2.2 Conviction Score Unificado (`0–100`) para RWA y Toda Crypto

Para ofrecer una recomendación coherente tanto en **acciones/ETFs/commodities tokenizados** como en **cualquier criptomoneda**, el backend calcula un `ConvictionSummary` compuesto:

| Componente | Peso (Crypto) | Peso (RWA c/ NYSE) | Fuentes CoinGecko / externas |
|---|---:|---:|---|
| **Tape Score Técnico** | **60%** | **50%** | `/onchain/networks/solana/pools/{pool}/ohlcv/day` o fallback `/coins/{id}/ohlc` + `/coins/{id}/market_chart` |
| **Contexto de Sesión / Liquidez** | **20%** | **30%** | Para RWAs: `\|gap\|` contra cierre NYSE, paridad entre emisores (`parity_span`) y `reserve_usd`. Para Crypto: turnover `volume_24h / market_cap`, `price_change_percentage_24h` vs régimen y rango 30d. |
| **Catalizadores y Sentimiento** | **20%** | **20%** | CoinGecko `/news?coin_id=...` (`api-rs/src/news.rs`) + CoinGecko `/insights` (`api-rs/src/insights.rs`) + Stocktwits (`api-rs/src/community.rs`, si aplica). Se alinea si acompaña el sesgo (+pts) o reduce convicción si hay divergencia extrema FUD/FOMO. |

- **Clasificación visible:**
  - `75–100`: `High Conviction Long` / `High Conviction Short`
  - `60–74`: `Constructive Long` / `Constructive Short`
  - `0–59` o guardrail activo: `Neutral / Wait`

---

## 3. Cobertura de "Toda Crypto" y Fuentes CoinGecko

1. **Fallback automático en `GET /api/tape` (`api-rs/src/tape.rs`):**
   - Si se consulta `coin=<id>`:
     1. Buscar contrato Solana (`platforms.solana`) y pool on-chain (`reserve_in_usd >= $10k` y `>= 20` velas). Si cumple -> `source = "coingecko-onchain"`.
     2. Si no tiene dirección en Solana o no alcanza velas on-chain -> usar **`GET /coins/{id}/ohlc?vs_currency=usd&days=180`** (con rollover a `1d` / `1w` / `1M` usando las velas cerradas) enriquecido con `total_volumes` de **`GET /coins/{id}/market_chart?vs_currency=usd&days=90&interval=daily`** -> `source = "coingecko-spot"`.
   - El campo `note` siempre identifica claramente si la cinta viene de `"Solana DEX pool (on-chain)"` o `"CoinGecko global spot OHLC (proxy, not a Solana pool)"`.

2. **Expansión de `GET /api/catalog` (`api-rs/src/catalog.rs`):**
   - Mantener `stocks` (RWAs tokenizados) y expandir `cryptos` en dos listas / categorías con metadata (`category`: `"solana"` | `"major"`, `marketCap`, `volume24h`, `change24h`):
     - **Solana Ecosystem:** top 30 no-stablecoins (`category=solana-ecosystem&order=volume_desc`).
     - **Global Majors:** top 25 no-stablecoins por market cap (`order=market_cap_desc`).
   - Permitir búsqueda libre **`GET /api/catalog?q=<query>`** respaldada por `GET /search?query=...` (sanitizado y cacheado) para inspeccionar y analizar **cualquier coin listado en CoinGecko** sin limitarse a los pre-cargados.

3. **Exposición de Insights en HTTP (`GET /api/insights`):**
   - `api-rs/src/insights.rs` ya consulta `/insights?coin_id=...` para `bitcoin`, `ethereum`, `solana` y `/insights?per_page=20`, pero solo se usaba internamente en `bulletin`/`record`.
   - Exponer `GET /api/insights?coin=<id>` (solo `GET`, cacheado 15 min) para mostrar catalizadores de mercado reales dentro de la vista de análisis y alimentar el factor de catalizadores.

---

## 4. Nuevas Capacidades de Producto y Cambios de UI (`web/`)

### 4.1 Navegación en 3 Vistas Coherentes (`web/src/App.tsx`)

Agregar navegación superior limpia (preservando la estética actual, atribución `"Data by Coingecko API"` y modo `Easy` / `Advanced`):

1. **`Screener` (Radar Diario RWA + Crypto):**
   - Consumido desde nuevo endpoint **`GET /api/screener?universe=all|rwa|solana|majors`** (cache 120s en memoria).
   - Muestra resumen inmediato arriba: **Top High-Conviction Setup**, **Largest RWA Dislocation vs NYSE** y **Top Solana Mover**.
   - Tabla filtrable/ordenable con: Activo, Tipo (`RWA` / `Solana` / `Major`), Precio, Gap / 24h%, Veredicto (`Long` / `Short` / `Wait`), Conviction Score (`0–100`), Liquidez/Volumen y Riesgo principal. Click en cualquier fila abre directamente ese activo en `Desk`.
2. **`Desk` (Veredicto Accionable por Activo — RWAs y Crypto):**
   - Funciona idéntico en riqueza analítica tanto para **stocks tokenizados** como para **cualquier crypto** (se elimina el `"Wait"` forzado en `web/src/lib/read.ts`).
   - Muestra: Veredicto + Conviction Score (`0–100`), 3 medidores (`Tape`, `Headlines & Insights`, `Community`), niveles de referencia (`Entry`, `Invalidation`), gráfico `TapeChart` con `1d` / `1w` / `1M` + `OB/FVG` + `marks` + `shadow`, desglose de los 5 factores (`/25, /25, /20, /15, /15`), links auditables a CoinGecko sin key y botón `Copy` / `PNG` / `CSV`.
3. **`Oracle & Treasuries` (Verificación On-Chain + Tesorerías Corporativas):**
   - Conecta el componente ya existente `web/src/views/Scoreboard.tsx` (`/api/oracle`, `/api/backfill` histórico, Memo on-chain en Solana devnet y accuracy vs baseline no-move).
   - Integra el **Treasury Risk Score** ya implementado en `api-rs/src/score.rs` y `/api/desk` + `/api/treasury/{id}` (BTC, ETH, SOL treasuries con sus 4 drivers `sigma`, `exposure`, `mnav`, `flow`).

### 4.2 Mejoras de Media y Operación (`Analytics, Data & Media`)

- **Tarjetas compartibles (`web/src/lib/exportDesk.ts`):** actualizar `downloadCard` y `downloadCsv` para soportar también activos Crypto seleccionados, incluyendo Conviction Score, Top Driver, Invalidación y atribución `"Data by CoinGecko API"`.
- **Feed público de señales (`GET /api/feed.json`):** endpoint read-only (`GET`) con los boletines activos y setups con `score >= 70` (JSON estandarizado consumible por bots o integraciones de media).
- **Recorder en Railway (sin keypair):** opcionalmente habilitar un runner del binario `record` compartiendo el volumen `/data` del servicio `api` (nunca con `oracle` ni keypairs, respetando `AGENTS.md`) para poblar `/api/snapshots` y `/api/bulletins` en vivo.

---

## 5. Plan de Implementación por Fases y Pruebas Derivadas

> Ninguna fase de código comienza hasta contar con la aprobación explícita de esta spec.

### Fase 1 — Motor de Analytics & Tape Scoring (`api-rs/src/analytics.rs`, `tape.rs`, `sessiondesk.rs`)
- **Implementación:** indicadores deterministas (`EMA_8`, `EMA_21`, `ATR_14`, swing highs/lows, sweep, FVG/OB, vol cone), `score_tape()`, integración en `load_tape` y `build_session_desk` (poblando `asset.tape`), más fallback spot `/coins/{id}/ohlc` + `/market_chart` en `tape.rs`.
- **Tests derivados:**
  - `< 20` velas cerradas siempre produce `side: None`, `score: 0`.
  - Pool con `reserve_usd < 10_000` fuerza guardrail `Wait` aunque el patrón técnico supere `60`.
  - Casos sintéticos deterministas verificando: tendencia alcista + pullback a FVG + sweep alcista -> `Long >= 70` con `level < entry`; tendencia bajista simétrica -> `Short >= 70` con `level > entry`; mercado en rango contradictorio -> `Wait` (`margin < 12`).
  - Fallback spot: un `coin_id` sin contrato Solana (`bitcoin`) devuelve `200` con `source = "coingecko-spot"` en vez de `502`.

### Fase 2 — Screener, Catálogo Extendido & Insights (`api-rs/src/catalog.rs`, `insights.rs`, `server.rs`)
- **Implementación:** ampliar `/api/catalog` (`solana` + `majors` + `?q=`), exponer `GET /api/insights`, `GET /api/screener` y `GET /api/feed.json` (solo `GET`/`HEAD`), con límites de rate/cache para proteger cuota CoinGecko.
- **Tests derivados:**
  - Filtrado de stablecoins, deduplicación entre `majors` y `solana`, sanitización estricta de `?q=` (rechaza path traversal / caracteres inválidos).
  - `/api/screener` ordena descendente por `convictionScore`, maneja fallos parciales de un activo sin tumbar el endpoint completo y mantiene `POST` en `405`.

### Fase 3 — Frontend Accionable (`web/src/App.tsx`, `lib/read.ts`, `lib/mood.ts`, `views/Scoreboard.tsx`, `lib/exportDesk.ts`)
- **Implementación:** habilitar veredicto real y breakdown para Crypto en `read.ts` y `Read.tsx`, conectar vistas `Screener` + `Desk` + `Oracle & Treasuries` en `App.tsx`, soporte PNG/CSV para Crypto y renderizado de `Paint` (`boxes`, `band`, `marks`, `shadow`) en `Tape.tsx`.
- **Tests y verificación:**
  - `npm run typecheck`, `npm run lint`, `npm run build`, `node --test web/src/lib/verify.test.ts`.
  - Verificación E2E en Railway (`web` + `api`) comprobando UI en desktop y mobile, datos reales de RWA + Crypto, PNG/CSV export y CSP sin errores en consola.
