# AGENTS.md

Rules for everyone who works in this repo, human or AI. If a rule here conflicts with a direct instruction from the maintainer (Joaquín), the maintainer's instruction wins.

## Architecture

- There is one backend, written in Rust: `api-rs/`. Don't add other server backends or server languages. The former Node API in `api/` was removed.
- `api-rs` binaries: `api` (HTTP server), `record` (recorder), `anchor` (devnet anchoring tool), `backfill` (weekend backfill), `oracle` (Weekend Oracle on devnet), `social` (paper calls: verifies a devnet Memo, mounts no keypair, not published by the web nginx).
- The web app is Vite + React in `web/`. It calls the API under `/api/*`; Vite (dev) and nginx (container) strip the `/api` prefix.
- nginx (`web/nginx.conf`) only lets `GET` and `HEAD` through to the API. Anything else gets 405. The Rust server enforces the same rule.
- Compose services (`compose.yaml`):
  - `api`: Rust HTTP server on `127.0.0.1:8787`.
 - `social` (profile `social`): paper calls on `127.0.0.1:8790`. Not on the edge network, not proxied by nginx, no keypair.
  - `web`: nginx serving the built front on `127.0.0.1:8080`, proxying `/api/` to `api`.
  - `recorder`: writes CoinGecko snapshots to `data/` on a schedule.
  - `oracle`: Weekend Oracle; commits and resolves the weekend on devnet.
  - `anchor` (profile `tools`): devnet anchoring and verification tool.
  - `backfill` (profile `tools`): writes `data/backfill/weekends.json`.
  - `ts` (profile `public`): Tailscale Funnel that publishes `web`.

## Workflow

- Spec-driven. For non-trivial features, write a short spec and get Joaquín's approval before writing code. Then implement in phases, with tests derived from the spec.
- Small, focused commits. Author commits with your real identity.
- Never merge or push to `main` with red CI. If `main` is red, fixing it comes first.
- Delete branches after they are merged.

## Task tracking (ClickUp + GitHub Issues)

Tasks live in ClickUp, folder `longtail` in the nudu space: lists Roadmap (`1600680000002891`), Desarrollo (`1600680000002892`), and Bugs e incidentes (`1600680000002893`). Statuses: backlog, asignada, en curso, en revisión, hecha.

0. Claude Code sessions: take only the task `CU-<id>` the session was opened with ("Tomá CU-<id>"), and only if it has the ClickUp tag `claude` and is in **asignada**. If the tag is missing, ask before taking it. Don't browse ClickUp for other work.
1. Read the ClickUp task and its GitHub issue (title `[CU-<id>] ...`) before starting. Move the task to **en curso**.
2. Branch and PR names include `CU-<id>`, e.g. `cu-<id>-short-description`; the PR title starts with `[CU-<id>]` and the body links the task and closes the issue.
3. When done, comment the PR link on the ClickUp task and move it to **en revisión**, only with green CI.
4. Never mark a task **hecha**. Only Joaquín does that, after merging.

## Security

- Never commit API keys, keypairs or `.env` files. The devnet keypair lives outside the repo (`~/dev/env/longtail`, set through `KEYPAIR_DIR`).
- Only `oracle` and the `anchor` tool mount the devnet keypair, read-only. Never mount it in `web`, `api` or `recorder`. Never print secrets in logs, errors, commits or chat.
- Use official dependencies only. Before merging, `npm audit` and OSV must report 0 vulnerabilities:
  ```bash
  npm audit
  docker run --rm -v "$PWD:/src:ro" -w /src ghcr.io/google/osv-scanner:latest \
    scan source -L package-lock.json -L web/package-lock.json -L mobile/package-lock.json -L api-rs/Cargo.lock
  ```
- Solana is devnet only. No mainnet.
- The public surface is read-only (GET/HEAD) behind nginx. Any new POST route or newly exposed service must be reviewed before it is opened.

## Data honesty

- No fabricated or placeholder numbers in the UI or the README. The README only reports real recorded data.
- Label proxies. For example, the tokenized price at 10:00 ET is the open proxy, not the official open.

## Ops on fx-server

- Never run `docker compose down`: it also stops the recorder, and recorded snapshots would be lost for that period.
- Never delete the `ts-state` volume. Recreating it needs a new Tailscale auth key.
- Rebuild only the services you changed, e.g. `docker compose up -d --build api web`. Don't restart `recorder` or `oracle` unless their code changed.
- To stop only Funnel: `docker compose --profile public stop ts`.
- Every running service (`api`, `web`, `recorder`, `oracle`, `ts`) uses `read_only: true`, `cap_drop: ALL` and `no-new-privileges:true` (the `x-hard` anchor in `compose.yaml`). Keep it that way for new services.
- `data/` is backed up hourly to an external destination, and an external watchdog monitors `/api/snapshots` and `/api/status`. Don't change the shape or path of those endpoints without coordinating with the maintainer.

## Testing

- Rust: `cargo test --locked` in `api-rs/` (or `npm test` at the root). Without a local Rust toolchain:
  ```bash
  docker run --rm -v "$PWD":/repo -w /repo/api-rs rust:1-slim-trixie cargo test --locked
  ```
- Web, in a Node 22 container:
  ```bash
  docker run --rm -v "$PWD/web":/w -w /w node:22-bookworm-slim sh -c \
    "npm ci && npm run typecheck && npm run build && node --test src/lib/verify.test.ts"
  ```
- CI (`.github/workflows/ci.yml`) runs `npm ci`, typecheck, build, the browser hash check, `cargo test`, `docker compose build` and the OSV scan. It must pass.

## Frontend

- Check current web platform best practices before adding UI patterns.
- Keep the UI in English.
