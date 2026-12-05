# Spec — Seeker app (borrador para aprobación)

Estado: **aprobado el 4 dic 2026**. Stack: Expo + React Native + TypeScript. Fecha: 4 dic 2026. Deadline del track: 15 dic 2026, 23:59 UTC.
Fuente: listing "Long Tail: Seeker Mobile Apps with Coingecko Data" (Superteam Earn) y el análisis en la conversación.

Decisiones del maintainer (4 dic): (1) se aprueba un binario con POST; (2) devnet; (3) la web no está inscripta en otro track; (4) calls en paper; (5) solo emulador.

## Alcance

App Android nativa (Expo + React Native) en `mobile/`, dentro de este repo. El producto es la **call**: el usuario elige long / short / wait sobre un activo, la firma con su wallet (MWA), queda sellada en devnet con el precio de CoinGecko, y al vencer se resuelve contra el precio real, con animación y card para compartir.

Como `web/` no está inscripta en otro track, el repo entero es un único proyecto. El README separa lo anterior al 1 dic (api-rs, web, oracle) de lo nuevo desde el 1 dic (app mobile, servicio `social`, calls).

## Requisitos del track que el diseño debe cumplir

- Scaffold con `npx solana-mobile@latest create` (template oficial). Parar ahí no alcanza.
- Connect y sign por MWA funcionando, probado primero con Fake Wallet.
- Clave de CoinGecko solo en backend. La app llama a `api-rs` y a `social`.
- Atribución "Data by Coingecko API" en cada pantalla con datos.
- APK instalable en GitHub release, video ≤3 min, README con "How Coingecko API is used" y "How Solana Mobile is used", `.env.example` sin claves.
- Sin web, PWA ni webview como app.

> **Corrección sobre el punto 5: Expo Go no sirve.** MWA usa módulos nativos de Android, así que hace falta un *development build* (`npx expo run:android`) en el emulador. Expo Go no corre ni la app ni el wallet flow. El emulador necesita Fake Wallet instalada. Hay que instalar JDK 17 (hoy no está).

## Funcionalidad

### MVP (entra sí o sí)
| # | Feature | Fuente / criterio de listo |
|---|---|---|
| M1 | Connect y sign con MWA | Fake Wallet en emulador conecta, firma un mensaje y se ve la address. Antes de cualquier otra feature |
| M2 | Screener móvil | `GET /screener`. Badge LONG / SHORT / WAIT, conviction, gap vs cierre NYSE en RWA. Vacío y no `0` si falta dato |
| M3 | Detalle de activo | Lectura del algoritmo (`score_tape`), entrada, nivel, liquidez, pools, trades. Proxies etiquetados |
| M4 | Tomar call | Firma por MWA. Tx con Memo en devnet que contiene hash de {activo, lado, precio CG, hora, vencimiento}. Paper: sin fondos en juego |
| M5 | Resolución | Al vencer, el backend compara con precio de CoinGecko y fija win / loss / flat. Los números salen de CoinGecko, sin simulaciones |
| M6 | Reveal animado y share card | Animación (Reanimated), haptics, share sheet nativo con imagen |
| M7 | Alertas push | Cambio de WAIT a LONG/SHORT en un activo seguido. Expo push token, job en backend |
| M8 | Feed y leaderboard mínimos | Solo calls firmadas y resueltas. Sin comentarios ni follows |

### Stretch (solo con MVP instalado y probado)
Escaneo QR de mint, widget Android, swap Jupiter (exige mainnet: fuera de la decisión actual), SKR / Genesis Token / Seeker Connect (verificar paquete y API vigentes antes). dApp Store: KYC y portal no entran en plazo.

### Fuera de alcance
Comentarios, follows, DMs, moderación, imágenes de perfil, tokenomics propio, trading con fondos.

## Backend

- `api-rs` actual: sin cambios de contrato. `/api/snapshots` y `/api/status` no se tocan.
- **Nuevo binario `social`** en `api-rs/src/bin/social.rs`, servicio compose con `x-hard` (`read_only`, `cap_drop: ALL`, `no-new-privileges`). **No** se publica por el nginx GET-only de `web` y no monta ningún keypair.
- Rutas: `POST /calls`, `POST /push-token`, `GET /feed`, `GET /leaderboard`, `GET /calls/{id}`. Cada POST exige firma de la wallet sobre un payload con nonce y expiración, sin cuentas ni contraseñas. Rate limit por address e IP. Límites de tamaño de body.
- Persistencia: Postgres de Railway (el maintainer tiene Railway pago y conectado). El servicio `social` lee `DATABASE_URL` del entorno, nunca del repo.
- Resolver: job que cierra las calls vencidas con el precio de CoinGecko.
- Verificación on-chain: el servidor revalida que el Memo exista en devnet con el hash correcto antes de aceptar la call.
- Hosting para que los jueces alcancen el backend desde el APK: hay que desplegarlo con URL pública (Railway ya está parametrizado en el repo). Un APK que apunta a localhost no funciona.

## Riesgos y reglas

- Disclaimer visible: "No es consejo financiero". No usar lenguaje de apuestas.
- No mostrar tasas de acierto sin N visible. Sin cifras de ejemplo en UI ni README.
- Pump.fun-style solo en la animación, no en la mecánica.
- Seguridad: ni claves ni keypairs en la app ni en el repo. Antes de mergear: `npm audit` y OSV con 0 vulnerabilidades, también sobre `mobile/package-lock.json` (hay que sumarlo al comando OSV y al CI).
- CI: sumar typecheck de `mobile/` y `cargo test` del binario `social`. No se mergea con CI en rojo.

## Pruebas (derivadas del spec)

- Rust: firma válida e inválida, nonce reutilizado, payload expirado, Memo ausente o con hash distinto, resolución win / loss / flat con precios de fixture, rate limit, rutas solo con el método correcto.
- Mobile: typecheck y tests de la lógica pura (hash de call, formateo, estado vacío vs `0`).
- E2E manual en emulador con Fake Wallet: connect, call, resolución, share. Grabar el video desde este flujo.

## Fases de ejecución

### Fase 0 — Tooling, MCPs y Skills (completada 4 dic)
- Skills instaladas en `.agents/skills/` (workspace) y `~/.agents/skills/` (global): `coingecko`, `solana-dev`, `solana-mobile`, `solana-mobile-wallet`, `solana-mobile-publishing`, `seeker-connect`, `seeker-domains`, `seeker-genesis-token`, `integration-privy`.
- MCPs configurados en `.agents/plugins/longtail-kit/mcp_config.json`, `.mcp.json` y `~/.gemini/config/mcp_config.json`: `coingecko` (`https://mcp.pro-api.coingecko.com/mcp`), `coingecko-docs` (`https://docs.coingecko.com/mcp`), `solana-mcp` (`https://mcp.solana.com/mcp`).
- **Gate:** `agy mcp list` muestra los 3 MCPs activos y los 9 `SKILL.md` pasan validación sin secretos en el repo.

### Fase 1 — Entorno Android + Scaffold + M1 Wallet Flow (Días 4–5)
- Instalar JDK 17 en user-space (`~/.jdks/temurin-17` + `JAVA_HOME`) y verificar `npx solana-mobile@latest doctor` en verde.
- Levantar emulador `Medium_Phone`, instalar Fake Wallet (devnet) y verificar conexión `adb`.
- Crear `mobile/` con `npx solana-mobile@latest create` (template oficial Expo + MWA).
- Implementar y probar **M1**: connect, `signMessage` y mostrar address en dev build (`npx expo run:android`).
- **Gate:** app compilada e instalada en emulador conectando y firmando con Fake Wallet sin usar Expo Go.

### Fase 2 — Screener + Detalle de Activo + Proxy en Vivo (Días 5–7)
- Portar utilidades puras de `web/src/lib/` (`format.ts`, `verify.ts`) a `mobile/`.
- Construir **M2** (Screener móvil contra `GET /screener`: crypto + RWA en Solana, badges `LONG` / `SHORT` / `WAIT`, conviction, gap vs cierre NYSE, vacío en lugar de `0` si falta dato) y **M3** (Detalle: lectura de `score_tape`, entrada, nivel, pools, trades, proxies etiquetados).
- Atribución `"Data by Coingecko API"` y disclaimer `"Not financial advice"` en toda pantalla con datos.
- Publicar **APK v0.1** en GitHub Release y apuntar a la URL pública de `api-rs` en Railway.
- **Gate:** APK v0.1 instalable y navegable contra datos reales sin API keys en el bundle.

### Fase 3 — Backend `social` en `api-rs` + Calls On-Chain (Días 7–9)
- Nuevo binario `api-rs/src/bin/social.rs` y servicio compose endurecido (`x-hard`, sin keypair, fuera del nginx GET-only), conectado a Postgres de Railway (`DATABASE_URL`).
- Esquema Postgres: `calls`, `push_tokens`, `nonces` (prevención de replay).
- Endpoints con auth por firma Ed25519 de wallet + nonce + expiración + rate limit: `POST /calls`, `POST /push-token`, `GET /feed`, `GET /leaderboard`, `GET /calls/{id}`.
- Verificación on-chain del Memo en Solana devnet y job de resolución a 1 h usando precio real de CoinGecko (`win` / `loss` / `flat`).
- **M4** y **M5** en `mobile/`: tomar call (1 h, paper), firmar Memo tx en devnet vía MWA y registrar en `social`.
- **Gate:** tests Rust de `social` en verde, deploy en Railway activo y call end-to-end verificada en devnet + Postgres.

### Fase 4 — Animaciones, Share Card, Push Alerts y Social Mínimo (Días 9–11)
- **M6**: reveal animado estilo Pump.fun al resolver (`react-native-reanimated` + `expo-haptics`) y generación de share card compartible por share sheet nativo.
- **M7**: registro de Expo Push Token + job en backend que notifica cambios de señal (`WAIT` → `LONG`/`SHORT`) en activos seguidos.
- **M8**: Feed público de calls firmadas/resueltas y Leaderboard con tasa de acierto y `N` visible (sin comentarios ni follows).
- **Gate:** notificación push recibida en emulador, animación + share card funcionando y feed/leaderboard con datos reales.

### Fase 5 — Hardening, CI, README, Video y Submit (Días 11–15)
- Auditoría de seguridad: `npm audit`, OSV scanner (`package-lock.json`, `web/package-lock.json`, `mobile/package-lock.json`, `api-rs/Cargo.lock`) con 0 vulnerabilidades, cero secretos en APK/repo.
- Actualizar `.github/workflows/ci.yml` con typecheck/tests de `mobile/` y `cargo test` de `social`.
- Prueba limpia en emulador recién reseteado instalando el APK release final.
- README separado (antes vs desde 1 dic), `.env.example`, 2–4 screenshots/GIFs, secciones `"How Coingecko API is used"` y `"How Solana Mobile is used"`, video ≤3 min con wallet flow, y submit en Superteam Earn antes del **15 dic 23:59 UTC** (dejando día 14 como colchón).
- **Gate:** CI verde, APK final publicado en GitHub Release y submission enviada.

## Slices

Lo que falta del MVP, partido el 5 dic 2026. Cada fila es una issue. El bloqueo es la relación nativa de GitHub, no solo el texto.

| Issue | Entrega | SP | Bloqueada por |
|---|---|---:|---|
| [#7](https://github.com/jfiora/longtail-coingeckoXsuperteam/issues/7) | Una call paper queda sellada y se ve en el detalle del activo | 8 | nadie |
| [#8](https://github.com/jfiora/longtail-coingeckoXsuperteam/issues/8) | La call vencida se resuelve en win, loss o flat | 5 | #7 |
| [#9](https://github.com/jfiora/longtail-coingeckoXsuperteam/issues/9) | Un activo seguido avisa cuando la señal sale de WAIT | 5 | #7 |
| [#10](https://github.com/jfiora/longtail-coingeckoXsuperteam/issues/10) | La call resuelta se revela y se comparte | 5 | #8 |
| [#11](https://github.com/jfiora/longtail-coingeckoXsuperteam/issues/11) | Feed y leaderboard de calls firmadas y resueltas | 3 | #8 |
| [#12](https://github.com/jfiora/longtail-coingeckoXsuperteam/issues/12) | APK final, README y video listos para el envío | 5 | #8, #9, #10, #11 |

#7 arranca ya. #8 y #9 pueden ir en paralelo después de #7. #10 y #11 esperan la resolución. #12 cierra el track.

M1–M3 y la UI de analytics en `web/` ya están en `main`. No tienen issue nueva. QR, widget, Jupiter, SKR, Genesis y dApp Store siguen fuera.

## Decisiones pendientes

Ninguna. Resueltas el 4 dic: Postgres en Railway, vencimiento único de 1 h, nombre **MacroStrategy**, stack Expo + React Native + TypeScript (no Kotlin).

Nota: con vencimiento de 1 h, una call sobre un RWA fuera del horario NYSE se resuelve contra el precio tokenizado de Solana, que sigue cotizando. Se etiqueta como tal, no como precio oficial.
