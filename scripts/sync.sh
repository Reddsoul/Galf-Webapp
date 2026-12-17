#!/usr/bin/env bash
# Sync Galf SOURCE to the NAS docker folder. Never touches data/DB files.
#
#   scripts/sync.sh                 dry-run (default): shows what would change
#   scripts/sync.sh --apply         really sync (backup + legacy-python move first)
#   scripts/sync.sh --restart       after --apply, rebuild on the NAS over ssh (ssh josealma@atabey, asks first)
#   scripts/sync.sh --dest DIR      test destination (must be OUTSIDE /Volumes/docker)
#   scripts/sync.sh --allow-dirty   allow --apply with uncommitted changes
#
# See docs/plans/nas-sync.md for the design.
set -euo pipefail

PROD_MOUNT="/Volumes/docker"
PROD_DEST="/Volumes/docker/Galf"
NAS_COMPOSE_DIR="/volume1/docker/Galf"
# Prod listens on 5002; dev/repo default is 5003 (deliberate). The synced compose gets the prod port.
PROD_PORT=5002
DEV_PORT=5003
# Local (non-NAS) backup of DEST/data taken before every --apply.
BACKUP_ROOT="${GALF_BACKUP_DIR:-$HOME/galf-backups}"
# ssh target for --restart. ssh prompts for the password itself (nothing stored here).
NAS_SSH="${GALF_NAS_SSH:-josealma@atabey}"
# docker binary on the NAS (Synology: needs sudo and a full path in non-login ssh).
NAS_DOCKER="${GALF_NAS_DOCKER:-sudo /usr/local/bin/docker}"

# Whitelist of what gets synced.
SYNC_DIRS_DELETE=(server client scripts)   # --delete allowed (stale .ts would break tsc)
SYNC_DIRS_KEEP=(templates)                 # never deleted
SYNC_FILES=(package.json package-lock.json tsconfig.json tsconfig.build.json Dockerfile docker-compose.yml
            .dockerignore .gitignore AGENTS.md MANUAL.md README.MD LICENSE)
LEGACY_PY=(Backend.py app.py models.py ocr_llm.py scorecard_ocr.py requirements.txt __pycache__)

# Hard excludes, applied to every rsync call. Protect data in all forms.
PROTECT_PATTERNS=(
  'data/' 'instance/' 'uploads/' '*.db' '*.db-*' '*.sqlite' '*.sqlite3' '*.sqlite-*'
  '*.bak' '*.bak-*' '.env' '.env.*' '.git' '.claude' '.sync-backups/' 'legacy-python/'
  'node_modules' 'dist/' '.DS_Store' 'static/app.js'
)

APPLY=0; RESTART=0; ALLOW_DIRTY=0; DEST="$PROD_DEST"; CUSTOM_DEST=0

die()  { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
warn() { printf 'WARN:  %s\n' "$*" >&2; }
info() { printf '%s\n' "$*"; }

while [ $# -gt 0 ]; do
  case "$1" in
    --apply) APPLY=1 ;;
    --dry-run) APPLY=0 ;;
    --restart) RESTART=1 ;;
    --allow-dirty) ALLOW_DIRTY=1 ;;
    --dest) [ $# -ge 2 ] || die "--dest needs a path"; DEST="$2"; CUSTOM_DEST=1; shift ;;
    -h|--help) sed -n '2,11p' "$0"; exit 0 ;;
    *) die "unknown arg: $1" ;;
  esac
  shift
done

SRC="$(cd -P "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
[ -f "$SRC/package.json" ] && [ -f "$SRC/server/main.ts" ] && grep -q '"name": "galf"' "$SRC/package.json" \
  || die "SRC $SRC is not the Galf TypeScript repo"

# ---- build-input coverage check ------------------------------------------------
# Every file the NAS image build needs must be in the whitelist above, or the
# build fails there (e.g. tsc -p tsconfig.build.json: TS5058). Runs in dry-run
# and --apply, before anything is written. Reads only the repo (SRC).
covered() { # $1 = repo-relative path; 0 if a sync rule delivers it
  local p="$1" x
  for x in "${SYNC_FILES[@]}"; do [ "$p" = "$x" ] && return 0; done
  for x in "${SYNC_DIRS_DELETE[@]}" "${SYNC_DIRS_KEEP[@]}"; do
    case "$p" in "$x"|"$x"/*) return 0 ;; esac
  done
  return 1
}

norm_path() { # strip leading ./ and collapse dir/.. segments (bash 3.2 safe)
  local p="$1" q
  p="$(printf '%s' "$p" | sed -e 's#^\./##' -e 's#/\./#/#g')"
  while :; do
    q="$(printf '%s' "$p" | sed -E 's#(^|/)[^/.][^/]*/\.\./#\1#')"
    [ "$q" = "$p" ] && break
    p="$q"
  done
  printf '%s' "$p"
}

check_build_inputs() {
  local need="$WORK/need" cfgs="$WORK/cfgs" seen="$WORK/seen" missing=0
  : > "$need"; : > "$cfgs"; : > "$seen"

  # 1. Dockerfile COPY sources. Context COPYs: all but the last arg. `COPY --from=build /app/X`
  #    (build stage, built from the context): X. "." (COPY . .) is the whole context: skipped.
  #    dist and node_modules are build output, not synced.
  grep -E '^[[:space:]]*COPY[[:space:]]' "$SRC/Dockerfile" | while IFS= read -r line; do
    set -- $line; shift
    from=""; args=()
    for a in "$@"; do
      case "$a" in --from=*) from="${a#--from=}" ;; --*) ;; *) args+=("$a") ;; esac
    done
    [ "${#args[@]}" -ge 2 ] || continue
    last=$(( ${#args[@]} - 1 ))
    for ((i = 0; i < last; i++)); do
      a="${args[$i]}"
      if [ -n "$from" ]; then
        case "$a" in /app/*) a="${a#/app/}" ;; *) continue ;; esac
      fi
      case "$a" in .|./|dist|dist/*|node_modules|node_modules/*) continue ;; esac
      printf '%s\n' "${a%/}" >> "$need"
    done
  done

  # 2. config files named in package.json scripts (tsc -p X, --project X, any *.json path)
  sed -n '/"scripts"[[:space:]]*:[[:space:]]*{/,/^[[:space:]]*}/p' "$SRC/package.json" \
    | grep -oE '[A-Za-z0-9_./-]+\.json' >> "$cfgs" || true
  # 3. the tsconfigs typecheck/build use directly
  printf '%s\n' tsconfig.json client/tsconfig.json >> "$cfgs"

  # 4. follow extends / references chains (relative paths only), breadth-first
  local cfg dir ref t
  while [ -s "$cfgs" ]; do
    cfg="$(head -n 1 "$cfgs")"; sed -i.bak 1d "$cfgs"; rm -f "$cfgs.bak"
    cfg="$(norm_path "$cfg")"
    grep -qxF "$cfg" "$seen" && continue
    printf '%s\n' "$cfg" >> "$seen"; printf '%s\n' "$cfg" >> "$need"
    [ -f "$SRC/$cfg" ] || continue
    case "$cfg" in tsconfig*.json|*/tsconfig*.json) ;; *) continue ;; esac
    dir="$(dirname "$cfg")"; [ "$dir" = . ] && dir=""
    { grep -oE '"extends"[[:space:]]*:[[:space:]]*"[^"]+"' "$SRC/$cfg" | sed -E 's/.*:[[:space:]]*"([^"]+)"/\1/'
      grep -oE '"path"[[:space:]]*:[[:space:]]*"[^"]+"' "$SRC/$cfg" | sed -E 's/.*:[[:space:]]*"([^"]+)"/\1/'
    } | while IFS= read -r ref; do
      case "$ref" in ./*|../*) ;; *) continue ;; esac
      t="$(norm_path "${dir:+$dir/}$ref")"
      if [ -d "$SRC/$t" ]; then t="$t/tsconfig.json"
      elif [ ! -f "$SRC/$t" ] && [ -f "$SRC/$t.json" ]; then t="$t.json"; fi
      printf '%s\n' "$t" >> "$cfgs"
    done || true   # grep finding no extends/references is normal
  done

  local f
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    if [ ! -e "$SRC/$f" ]; then
      printf 'ERROR: build input %s is referenced but does not exist in the repo\n' "$f" >&2; missing=1
    elif ! covered "$f"; then
      printf 'ERROR: build input %s is NOT covered by the sync whitelist (add to SYNC_FILES/SYNC_DIRS in scripts/sync.sh)\n' "$f" >&2
      missing=1
    fi
  done < <(LC_ALL=C sort -u "$need")
  [ "$missing" -eq 0 ] || die "sync whitelist is missing build inputs; the NAS docker build would fail"
  info "check   : all $(LC_ALL=C sort -u "$need" | grep -c .) build inputs (Dockerfile COPY, package.json scripts, tsconfig chains) are in the sync whitelist"
}

# ---- destination guards ----------------------------------------------------
[ -d "$DEST" ] || die "DEST $DEST does not exist (NAS unmounted?)"
DEST="$(cd -P "$DEST" && pwd)"
if [ "$CUSTOM_DEST" -eq 1 ]; then
  case "$DEST/" in
    "$PROD_MOUNT"/*) die "--dest may not point inside $PROD_MOUNT (prod). Use the default." ;;
  esac
  [ "$DEST" != "$SRC" ] || die "DEST equals SRC"
  info "TEST destination: $DEST"
else
  mount | grep -q " on $PROD_MOUNT " || die "$PROD_MOUNT is not mounted"
  [ "$DEST" = "$PROD_DEST" ] || die "DEST resolves to $DEST, expected $PROD_DEST"
fi

# ---- git state ---------------------------------------------------------------
DIRTY=""
if git -C "$SRC" rev-parse --git-dir >/dev/null 2>&1; then
  DIRTY="$(git -C "$SRC" status --porcelain -- . ':!thoughts' || true)"
fi
if [ -n "$DIRTY" ]; then
  warn "git tree is dirty:"; printf '%s\n' "$DIRTY" | sed 's/^/        /' >&2
  if [ "$APPLY" -eq 1 ] && [ "$ALLOW_DIRTY" -ne 1 ]; then
    die "refusing --apply with a dirty tree (commit, or pass --allow-dirty)"
  fi
fi

TS="$(date +%Y%m%d-%H%M%S)"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/galf-sync.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT
EXCLUDES="$WORK/excludes"
printf '%s\n' "${PROTECT_PATTERNS[@]}" > "$EXCLUDES"

check_build_inputs

# Staged copy of docker-compose.yml with the prod port (repo file stays on the dev port).
STAGE="$WORK/stage"; mkdir -p "$STAGE"
# Prod keeps the named volume galf-data (live DB is in the volume; verified the hard way). Only the port changes.
sed "s/$DEV_PORT/$PROD_PORT/g" "$SRC/docker-compose.yml" > "$STAGE/docker-compose.yml"
grep -q "$PROD_PORT" "$STAGE/docker-compose.yml" || die "port rewrite failed"
! grep -q "$DEV_PORT" "$STAGE/docker-compose.yml" || die "dev port left in staged compose"
grep -q 'galf-data:/data' "$STAGE/docker-compose.yml" || die "staged compose lost the galf-data volume"
grep -q "$PROD_PORT" "$STAGE/docker-compose.yml" || die "port rewrite failed"
! grep -q "$DEV_PORT" "$STAGE/docker-compose.yml" || die "dev port left in staged compose"

# rsync flags valid on openrsync / rsync 2.6.9 and SMB shares.
RSYNC_BASE=(rsync -rlt --no-perms --no-owner --no-group --omit-dir-times --checksum
            --exclude-from="$EXCLUDES")

# ---- data fingerprint (must be identical before/after) ----------------------
fingerprint() {
  (
    cd "$DEST"
    # every db-ish file anywhere (excl .git, node_modules) + everything under data/
    { find . \( -path ./.git -o -path ./node_modules \) -prune -o -type f \
        \( -name '*.db' -o -name '*.db-*' -o -name '*.sqlite*' -o -path './data/*' \) -print
    } | LC_ALL=C sort | while IFS= read -r f; do
      printf '%s  %s\n' "$(shasum -a 256 < "$f" | cut -d' ' -f1)" "$f"
    done
    ( [ -d data ] && find data -print | LC_ALL=C sort ) || true
  )
}
fingerprint > "$WORK/data.before"
info "Protected data fingerprint: $(grep -c . "$WORK/data.before") entries (hashed before sync)"

# ---- run one rsync leg ---------------------------------------------------------
# $1 = src path (rel to SRC), $2 = dest path (rel to DEST), $3 = "delete"|"keep", $4.. extra flags
run_leg() {
  local s="$1" d="$2" mode="$3"; shift 3
  local base="${LEG_BASE:-$SRC}"
  local args=("${RSYNC_BASE[@]}" --itemize-changes "$@")
  [ "$mode" = delete ] && args+=(--delete)
  if [ -d "$base/$s" ]; then
    mkdir -p "$DEST/$d"   # only called with whitelisted code dirs
    args+=("$base/$s/" "$DEST/$d/")
  else
    args+=("$base/$s" "$DEST/$d")
  fi
  # prefix each itemized name with its leg path so output shows full relative paths
  local pre="$d/"; [ -d "$base/$s" ] || pre=""
  "${args[@]}" | sed -E -e "s#^(\*deleting +)#\1$pre#" -e "t" -e "s#^(.{11} )#\1$pre#"
}

run_all() { # extra rsync flags in "$@"
  local x f
  for x in "${SYNC_DIRS_DELETE[@]}"; do run_leg "$x" "$x" delete "$@"; done
  for x in "${SYNC_DIRS_KEEP[@]}";   do run_leg "$x" "$x" keep   "$@"; done
  for f in "${SYNC_FILES[@]}"; do
    local b="$SRC"; [ "$f" = docker-compose.yml ] && b="$STAGE"
    [ -e "$b/$f" ] || continue
    # openrsync lists unchanged single files as sent; skip identical ones ourselves
    cmp -s "$b/$f" "$DEST/$f" 2>/dev/null && continue
    LEG_BASE="$b" run_leg "$f" "$f" keep "$@"
  done
  return 0
}

# ---- 1. always: dry-run + safety scan -----------------------------------------
info ""
info "== Planned changes (rsync --dry-run) =="
run_all --dry-run > "$WORK/plan.txt" || die "rsync dry-run failed"
# itemize lines: ">f..." sent, "*deleting" removals; drop dir-only noise
grep -E '^(>f|<f|cL|\*deleting|\.d|cd)' "$WORK/plan.txt" | grep -v -E '^\.d' > "$WORK/changes.txt" || true
if [ -s "$WORK/changes.txt" ]; then cat "$WORK/changes.txt"; else info "(no file changes)"; fi

# Defense in depth: no change line may touch a protected path.
if grep -E '(^|[ /])(data|instance|uploads|\.sync-backups|legacy-python|\.git|\.claude)(/|$)|\.(db|sqlite[0-9]?)(-[a-z]+)?$|(^|/)\.env' \
     "$WORK/changes.txt" >/dev/null 2>&1; then
  grep -E '(^|[ /])(data|instance|uploads|\.sync-backups|legacy-python|\.git|\.claude)(/|$)|\.(db|sqlite[0-9]?)(-[a-z]+)?$|(^|/)\.env' "$WORK/changes.txt" >&2
  die "plan touches a protected path — aborting"
fi

N_SENT="$(grep -c -E '^(>f|<f|cL)' "$WORK/changes.txt" || true)"
N_DEL="$(grep -c '^\*deleting' "$WORK/changes.txt" || true)"
LEGACY_FOUND=()
for f in "${LEGACY_PY[@]}"; do [ -e "$DEST/$f" ] && LEGACY_FOUND+=("$f"); done

info ""
info "== Summary =="
info "files to add/update : $N_SENT"
info "files to delete     : $N_DEL (only inside server/ client/ scripts/)"
info "legacy python found : ${LEGACY_FOUND[*]:-none} -> would move to legacy-python/$TS/"

# compose/port warnings
if [ -f "$DEST/docker-compose.yml" ] && ! cmp -s "$DEST/docker-compose.yml" "$STAGE/docker-compose.yml"; then
  warn "docker-compose.yml on DEST will be REPLACED. Diff (dest -> new):"
  diff -u "$DEST/docker-compose.yml" "$STAGE/docker-compose.yml" | sed 's/^/        /' >&2 || true
  grep -q ':/app' "$DEST/docker-compose.yml" && \
    warn "old compose bind-mounts :/app (would shadow the new image) — replacing it is required."
  warn "port stays $PROD_PORT (prod); data stays in named volume galf-data."
fi
info "note: prod data = docker named volume galf-data (NOT DEST/data/galf.db, which is a stale May copy)."
[ -f "$DEST/.env" ] && info "note: DEST/.env exists and is left untouched."

if [ "$APPLY" -ne 1 ]; then
  info ""
  info "DRY RUN only — nothing written. Re-run with --apply to sync."
  info "(data fingerprint not re-checked: no writes happened)"
  if [ "$RESTART" -eq 1 ]; then
    info ""; info "--restart only acts together with --apply (it would run over ssh to $NAS_SSH)."
  fi
  exit 0
fi

# ---- 2. apply ----------------------------------------------------------------
BK="$DEST/.sync-backups/$TS"
info ""
info "== APPLY =="
# Local copy of data/ (read from DEST, written OUTSIDE it) with checksum verification.
if [ -d "$DEST/data" ]; then
  DB_BK="$BACKUP_ROOT/$TS"
  case "$DB_BK/" in "$DEST"/*|"$PROD_MOUNT"/*) die "backup dir must be outside DEST/NAS: $DB_BK" ;; esac
  mkdir -p "$DB_BK"
  cp -Rp "$DEST/data" "$DB_BK/"
  ( cd "$DEST/data" && find . -type f | LC_ALL=C sort | while IFS= read -r f; do
      a="$(shasum -a 256 < "$f" | cut -d' ' -f1)"; b="$(shasum -a 256 < "$DB_BK/data/$f" | cut -d' ' -f1)"
      [ "$a" = "$b" ] || { echo "backup mismatch: $f" >&2; exit 1; }
    done ) || die "data backup verification failed (nothing synced yet)"
  info "data bak: $DB_BK/data (verified)"
fi
mkdir -p "$BK"

# Backup previous code state (never data): every existing path we will overwrite.
: > "$WORK/backup.list"
for x in "${SYNC_DIRS_DELETE[@]}" "${SYNC_DIRS_KEEP[@]}" "${SYNC_FILES[@]}" "${LEGACY_PY[@]}"; do
  [ -e "$DEST/$x" ] && printf '%s\n' "$x" >> "$WORK/backup.list"
done
if [ -s "$WORK/backup.list" ]; then
  # exclude protected stuff even inside code dirs (belt and braces)
  ( cd "$DEST" && tar -czf "$BK/code-before.tgz" \
      --exclude='data' --exclude='*.db' --exclude='*.db-*' --exclude='*.sqlite*' \
      --exclude='.env' --exclude='.DS_Store' -T "$WORK/backup.list" )
  ( cd "$DEST" && while IFS= read -r p; do find "$p" -type f ! -name .DS_Store; done < "$WORK/backup.list" ) \
    | LC_ALL=C sort > "$BK/files-before.txt"
  info "backup  : $BK/code-before.tgz ($(wc -l < "$BK/files-before.txt" | tr -d ' ') files listed)"
fi
cp "$WORK/changes.txt" "$BK/changes.txt"

# Move (never delete) old Python files.
if [ "${#LEGACY_FOUND[@]}" -gt 0 ]; then
  LEG="$DEST/legacy-python/$TS"
  mkdir -p "$LEG"
  for f in "${LEGACY_FOUND[@]}"; do
    mv "$DEST/$f" "$LEG/$f"
    printf 'moved %s -> legacy-python/%s/%s\n' "$f" "$TS" "$f" | tee -a "$BK/legacy-moves.txt"
  done
fi

run_all > "$WORK/apply.txt" || die "rsync failed mid-way — restore from $BK/code-before.tgz; data untouched by design"
info "synced  : $(grep -c -E '^(>f|<f|cL)' "$WORK/apply.txt" || true) files, $(grep -c '^\*deleting' "$WORK/apply.txt" || true) deleted"

# ---- 3. verify data untouched --------------------------------------------------
fingerprint > "$WORK/data.after"
if cmp -s "$WORK/data.before" "$WORK/data.after"; then
  info "verify  : data/ listing and all *.db/*.sqlite checksums UNCHANGED ($(grep -c . "$WORK/data.after") entries)"
else
  diff "$WORK/data.before" "$WORK/data.after" >&2 || true
  die "DATA FINGERPRINT CHANGED — investigate immediately. Backup: $BK"
fi

info ""
info "Done. Rollback: tar -xzf $BK/code-before.tgz -C $DEST ; move legacy files back from legacy-python/$TS/"
REBUILD_CMD="cd $NAS_COMPOSE_DIR && $NAS_DOCKER compose up -d --build"
if [ "$RESTART" -eq 1 ]; then
  [ "$CUSTOM_DEST" -eq 0 ] || die "--restart is only for the prod destination"
  printf 'Run on %s: %s ? [y/N] ' "$NAS_SSH" "$REBUILD_CMD"
  read -r ans </dev/tty || ans=n
  if [ "$ans" = y ]; then ssh -t "$NAS_SSH" "$REBUILD_CMD"; else info "skipped restart"; fi
else
  info "Next (on the NAS, or re-run with --apply --restart):"
  info "  $REBUILD_CMD"
fi
info "Local data backup is in $BACKUP_ROOT. For the named volume see README (Backing Up Your Data)."
