# Notas de ejecución — libro de sesión

Quien implemente escribe acá. Un desvío que invierta una decisión de `session-ledger.md`, o que cruce su `Flips if`, para y avisa. El resto se anota y se sigue.

## Pendiente del equipo, 2 dic

- Dueño del freeze el domingo 6: sin nombre. El código no lo espera. Tiene que estar escrito acá antes del domingo 12:00 ART.
- Host de la URL pública: sin elegir. El slice 8 no cierra sin esto. El resto de los slices no lo espera.

## Deviations

- 3 dic 2026. Un solo ejecutor cubrió A, B y C. No hubo dos personas en el mismo archivo.
- La API TypeScript que el plan cita (`api/src/desk.ts` y el resto) había sido borrada en `f5e9670`. Se reconstruyó ese camino. `api-rs/` y el compose quedan: el plan no los nombra, y el juez corre `npm install && npm run dev`.
- El `package.json` de la raíz es el del plan, sin workspaces. Se dejaron `typecheck` y `build` porque el CI los llama. `engines` y `packageManager` se quedaron.
- `.env.example` lista solo las cinco variables del plan. Las de compose y Funnel salieron de ese archivo.
- La tabla es los primeros 8 de `/rwas/markets?per_page=20` que tienen mint en Solana. El mint es el primer token del detalle con `platforms.solana`.
- El capture solo escribe si el cierre de hoy es un viernes y ya pasó. El 3 dic (todavía 2 dic ET) se corrió una vez, escribió `data/captures/2026-12-02.json` y se borró: no es el viernes del plan.
- `coins` va dentro de cada activo del capture. Sin esa respuesta no se reconstruyen los emisores desde los dos archivos.
- Trades: el sample del 2 dic y la doc de CoinGecko traen `meta.next_cursor`. Se pasa igual, como query `cursor`. Tope de 10 páginas. Si el cursor sigue, la muestra queda `partial` y no se publica un conteo corto. La llamada usa `trading_period=7d` y `per_page=300` para que el viernes pueda caer dentro de la ventana. El sample `data/samples/token-trades.json` es la primera página, con el cursor.
- Pools, confirmado en vivo el 3 dic: `data[].attributes.reserve_in_usd` (string) y `data[].attributes.address`. Se elige el mayor numérico. Un `data: []` no es stop. Una respuesta sin esas claves sí.
- `GET /weekend` sirve el `data/weekends/YYYY-MM-DD.json` más nuevo, no un nombre fijo. En este ciclo ese archivo es `2026-12-04.json`. La respuesta le suma `memo` y `ledger` al leer; no los escribe en el archivo hasheado.
- `npm run open` toma la apertura como `nextSessionOpen(closeAt)`. Para el cierre del 4 dic 2026 16:00 ET eso es el 7 dic 2026 09:30 ET.
- `npm run freeze` sale con error si no es domingo ET, o si ya pasó la apertura. Así no se firma este fin de semana otro día.
- El calendario NYSE confirma el 27 nov 2026 a las 13:00 ET. También lista el 24 dic 2026 a las 13:00 ET. Ese no se codifica: el plan dice que no se inventan más cierres tempranos, y cae después del envío.
- No se armaron semanas reconstruidas. El ledger las acepta con `anchored: false` cuando existan.
- `spark` entra en el activo: los últimos 36 precios del chart, para dibujar la serie. El 3 dic la pantalla pasó a ese gráfico, con a favor / en contra y la tarjeta.
- El 3 dic la web pasó a inglés (pedido explícito). El 404 de `/weekend` sigue en español; el cliente lo muestra como `No weekend is saved yet.`
- El 3 dic, pedido de Imanol: la primera pantalla es la carta. La acción no usa Wyckoff. La línea de pool (tres pools fijos, score 75, 30 bps) se escribe en `*.crypto.json` recién cuando el Memo existe, y no entra en el hash. Si hay finde, `/weekend` gana sobre `/desk`.
- `image` entra en el activo: la URL `https` de `rwas/markets`. La carta la muestra sobre el rojo nudu.
- 3 dic 2026. `npm run history` llena `data/weekends/` con viernes reconstruidos del chart horario de 90 días. `anchored: false`, sin Memo. `GET /weekend` solo sirve un finde con firma, así el escritorio en vivo no queda tapado por el archivo viejo.

## How the run ended

Falta lo que el plan no puede correr antes de tiempo: el capture del viernes 4, el freeze del domingo 6 (dueño sin nombre, keypair y airdrop sin probar), el `npm run open` del lunes 7, la URL pública y el video. El código de los ocho slices está. Un clon sin clave todavía no muestra el fin de semana, porque ese archivo no existe.
