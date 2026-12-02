# Plan: scripts/sync.sh — sync Galf source to NAS docker folder

(Lives in docs/plans/, not thoughts/: thoughts/ here is symlinks to storage outside the repo, so git cannot commit it.)

## Findings (read-only inspection of /Volumes/docker/Galf)
- NAS holds the OLD Python app (Backend.py, app.py, models.py, ocr_llm.py, scorecard_ocr.py, requirements.txt, __pycache__, templates/), plus .git, .claude, AGENTS.md, .gitignore, data/.
- NAS docker-compose.yml: `/volume1/docker/Galf:/app` bind mount + named volume `galf-data:/data`, DATA_PATH=/data, port 5002, SECRET_KEY.
  => Live prod DB is in the NAMED VOLUME `galf-data`. `NAS/data/galf.db` (86 KB, dated May 13) is a stale leftover from the Python era, not the live DB.
  Script protects BOTH anyway.
- The new compose/Dockerfile do not bind-mount /app (image builds from source). The OLD compose bind mount would shadow /app in the new image (hiding node_modules/dist) => the new docker-compose.yml MUST replace the old one before rebuild. Behavior change: default port 5002 -> 5003, SECRET_KEY no longer used. No .env on NAS.
- No NAS ssh alias in ~/.ssh/config, no way to run docker on NAS determinable from here => `--restart` only PRINTS the command.
- rsync here is openrsync (2.6.9-compatible). Avoid -a/-A/-X/-H; use `-rlt --no-perms --no-owner --no-group --omit-dir-times --checksum` (SMB). shellcheck not installed.

## What to sync (whitelist, not blacklist)
server/ client/ templates/ scripts/ package.json package-lock.json tsconfig.json Dockerfile docker-compose.yml .dockerignore MANUAL.md README.MD LICENSE.
Not synced: test/ (not in image), .git, .claude, thoughts, docs, node_modules, dist, templates/static/app.js (build artifact, Docker rebuilds it).
Only server/ client/ scripts/ get `--delete` (tsc compiles server/** and scripts/**, so stale files would break the image build). templates/ and top-level files: never deleted.

## Hard excludes (always, via --exclude-from, on every rsync call)
data/ instance/ uploads/ *.db *.db-* *.sqlite* *.sqlite3 *.bak* .env .env.* .git .claude .sync-backups/ legacy-python/ node_modules/ dist/ .DS_Store.
Defense in depth: itemized dry-run output is scanned; any protected path in the change list aborts.

## Safety design
1. Default dry-run; `--apply` required to write.
2. Refuse: /Volumes/docker not mounted; DEST (resolved with `cd -P`) != /Volumes/docker/Galf; SRC not a Galf repo.
3. `--dest DIR` only allowed outside /Volumes/docker (for tests).
4. Dirty git tree: warn; `--apply` aborts unless `--allow-dirty`.
5. Pre/post: sha256 of every file in DEST/data and every db/sqlite file anywhere in DEST (excl .git); compared after apply; mismatch = loud failure.
6. Backup before apply: DEST/.sync-backups/<ts>/ with code-before.tgz (only files that exist and will be touched, never data) + manifest.sha256 + legacy move log.
7. Old Python files (Backend.py app.py models.py ocr_llm.py scorecard_ocr.py requirements.txt __pycache__) moved (mv, never rm) to DEST/legacy-python/<ts>/ on apply.
8. Change summary: rsync itemized list + counts, compose diff, warnings.

## Rollback
`tar -xzf .sync-backups/<ts>/code-before.tgz -C /Volumes/docker/Galf`; move files back from legacy-python/<ts>/; remove files that were new (listed in the manifest). DB untouched; TS server also writes `galf.db.bak-pre-ts` on first start, and the schema is unchanged so Python image can run on the same volume.

## Open questions / decisions (defaults chosen)
1. Rebuild/restart: script prints `cd /volume1/docker/Galf && docker compose up -d --build` (run on NAS). Default: print only.
2. Leftover Python: moved to legacy-python/<ts>/ (default). Old `data/galf.db`: left alone (user decides; likely stale).
3. Port change 5002->5003 and SECRET_KEY removal via new compose: user must confirm any reverse-proxy/bookmarks.
4. Take volume backup first (`docker run ... tar` in README) — recommended before first rebuild.
5. NAS .git/AGENTS.md/.gitignore describe the Python app; left untouched.

## Update (owner feedback)
- Prod port stays 5002 (dev 5003, deliberate): sync stages docker-compose.yml with the port rewritten; repo file unchanged.
- NAS data/galf.db is live user data; never touched. Compose uses named volume galf-data, so which one the container reads must be confirmed on the NAS before rebuild (script warns).
- Every --apply copies NAS data/ to a local dir (~/galf-backups/<ts>) with checksum verification.
- .gitignore and AGENTS.md (TS versions) are synced; NAS .git untouched.
- --restart runs the rebuild over ssh ($GALF_NAS_SSH), after a y/N prompt.
- Owner confirmed: live DB is NAS data/galf.db. Staged prod compose bind-mounts ./data:/data (named volume dropped); repo compose unchanged for dev.
- CORRECTION: live prod DB is the named volume galf-data; NAS data/galf.db is a stale May-2026 copy (16 rounds, last 2026-05-08). Staged compose keeps the volume.
