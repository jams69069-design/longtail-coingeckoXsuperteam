# MacroStrategy (mobile)

Android app for the Long Tail project (Solana Mobile / Seeker track). Expo + React Native + TypeScript, scaffolded with
`npx solana-mobile@latest create --template expo-kit-wallet` (official template, `@solana/kit` + Mobile Wallet Adapter).
Spec: [`docs/plans/seeker-app.md`](../docs/plans/seeker-app.md).

Status: **M1–M5**. M4 takes a paper call: Long, Short, or Wait, signed as a devnet Memo and stored by `social`.
M5 closes it when the hour is up: win, loss, or flat from the CoinGecko price. An RWA that expires outside
NYSE hours uses the tokenized Solana price, and the screen labels that print as a proxy, not the official quote.

- **M1:** connect a wallet over MWA, show the full address, and sign a plain message. Devnet only: the cluster list has
  devnet and nothing else, and the template's mainnet reads (`.skr` domain, Genesis Token) were removed.
- **M2, Screener tab:** `GET /screener` from `api-rs`. RWA, Solana and majors, with LONG / SHORT / WAIT badges,
  conviction, and the gap vs the NYSE close on RWA rows (24h change on crypto). Missing values show `—`, never `0`.
- **M3, asset detail:** the `score_tape` reading from `GET /tape?tf=1d`, entry and level, conviction, liquidity and
  pools, and for RWA the session desk from `GET /weekend?ids=` (NYSE close, tokenized price, trades, issuers). The
  tokenized Solana price and the CoinGecko spot fallback are labeled as proxies.

Every screen with data shows "Data by Coingecko API" and "Not financial advice".

## Requirements

- Node 22, JDK 17 (`JAVA_HOME`), Android SDK (`ANDROID_HOME`). Check with `npx solana-mobile@latest doctor`.
- A **development build**. Expo Go does not work: MWA needs native modules.
- A wallet on the device or emulator. For testing: `npx solana-mobile@latest device install fakewallet`.

## API URL

The app reads the `api-rs` base URL from `EXPO_PUBLIC_API_URL` at build time (see [`.env.example`](.env.example)).
Without it, the data screens show a configuration error. Screener reads are `GET` and the app never holds a
CoinGecko key. Taking a call `POST`s to `social` (`EXPO_PUBLIC_SOCIAL_URL`), which checks the wallet signature
and the devnet Memo. For an emulator against a local `api-rs`, use `http://10.0.2.2:8787` and
`http://10.0.2.2:8790` for social.

```bash
EXPO_PUBLIC_API_URL=http://10.0.2.2:8787 npm run android
```

## Run

```bash
cd mobile
npm ci
npm run android        # expo run:android: builds the debug dev build, installs it and starts Metro
```

A debug APK from `android/app/build/outputs/apk/debug/` loads JavaScript from Metro (`npx expo start --dev-client`,
plus `adb reverse tcp:8081 tcp:8081` on a USB device).

## Checks

```bash
npm run typecheck
npm run lint:check
npm test               # pure logic in src/lib (needs Node 22 with TypeScript stripping, e.g. node:22-bookworm-slim)
npm audit              # must report 0 vulnerabilities
```

CI runs the same four in the `mobile` job, and OSV scans `mobile/package-lock.json`.

No API keys, keypairs or `.env` files in this folder. The CoinGecko key stays in `api-rs`.
