# MacroStrategy (mobile)

Android app for the Long Tail project (Solana Mobile / Seeker track). Expo + React Native + TypeScript, scaffolded with
`npx solana-mobile@latest create --template expo-kit-wallet` (official template, `@solana/kit` + Mobile Wallet Adapter).
Spec: [`docs/plans/seeker-app.md`](../docs/plans/seeker-app.md).

Status: **Phase 1 (M1)**. Connect a wallet over MWA, show the full address, and sign a plain message. Devnet only:
the cluster list has devnet and nothing else, and the template's mainnet reads (`.skr` domain, Genesis Token) were removed.

## Requirements

- Node 22, JDK 17 (`JAVA_HOME`), Android SDK (`ANDROID_HOME`). Check with `npx solana-mobile@latest doctor`.
- A **development build**. Expo Go does not work: MWA needs native modules.
- A wallet on the device or emulator. For testing: `npx solana-mobile@latest device install fakewallet`.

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
npm audit              # must report 0 vulnerabilities
```

CI runs the same three in the `mobile` job, and OSV scans `mobile/package-lock.json`.

No API keys, keypairs or `.env` files in this folder. The CoinGecko key stays in `api-rs`.
