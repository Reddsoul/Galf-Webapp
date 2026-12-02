# AGENTS.md — Galf

Golf companion web app. TypeScript (Node 24 LTS, 22+ supported), SQLite via better-sqlite3, sharp for images. Runs in Docker.

## Layout

| Path | Purpose |
|------|---------|
| `server/` | HTTP server, SQLite access, handicap/stats logic, scan-LLM client |
| `client/app.ts` | Browser app, built to `templates/static/app.js` |
| `templates/` | `index.html` + static assets |
| `scripts/` | Build scripts, `sync.sh` (deploy to NAS) |
| `test/` | vitest unit tests |
| `Dockerfile`, `docker-compose.yml` | Multi-stage image; data in named volume `galf-data` (`DATA_PATH=/data`) |

## Commands

```bash
npm ci && npm run build   # build client + server
npm run dev               # run from source
npm test                  # unit tests
npm run typecheck
```

## Ports

Dev: **5003**. Prod (NAS `atabey`): **5002**. The split is deliberate. `scripts/sync.sh` stages the prod compose on sync (port 5002, live DB bind-mounted from `./data` instead of the named volume); do not change the repo defaults.

## Deploy

`scripts/sync.sh` (dry-run by default, `--apply` to write). It never touches `data/`, `*.db`, `.env`. See README, "Deploying to the NAS".

## Rules

- Numbers/JSON follow the original semantics on purpose (`server/pycompat.ts`): round-half-even, sorted keys. Do not swap in `Math.round`/`JSON.stringify`.
- The database schema is unchanged since the pre-TypeScript version; keep upgrades additive.
