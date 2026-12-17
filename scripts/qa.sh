#!/usr/bin/env bash
# Isolated QA instance: own data dir, port 5004, name "Galf QA".
# Never touches dev (5003) or prod (5002, NAS volume).
#
#   scripts/qa.sh                  run on ./qa-data (created on first run)
#   scripts/qa.sh --fresh          wipe ./qa-data first
#   scripts/qa.sh --from X.db      start from a COPY of X.db (wipes ./qa-data)
#   scripts/qa.sh --seed           wipe, then load synthetic rounds incl. bad-differential rows
#   QA_PORT=5005 QA_DATA=/tmp/qa scripts/qa.sh
set -euo pipefail
cd "$(dirname "$0")/.."

PORT="${QA_PORT:-5004}"
DATA="${QA_DATA:-$PWD/qa-data}"
FRESH=0
FROM=""
SEED=0
while [ $# -gt 0 ]; do
  case "$1" in
    --fresh) FRESH=1 ;;
    --seed) SEED=1; FRESH=1 ;;
    --from) FROM="${2:?--from needs a .db file}"; FRESH=1; shift ;;
    *) echo "unknown arg: $1" >&2; exit 2 ;;
  esac
  shift
done

mkdir -p "$DATA"
DATA="$(cd "$DATA" && pwd -P)"

deny() { echo "refusing: $1" >&2; exit 1; }
case "$DATA" in
  /Volumes/docker*|*/Galf/data|*/Galf/data/*) deny "QA data dir $DATA looks like prod" ;;
esac
case "$PORT" in 5002|5003) deny "port $PORT is prod/dev" ;; esac
if [ -n "$FROM" ]; then
  FROM_REAL="$(cd "$(dirname "$FROM")" && pwd -P)/$(basename "$FROM")"
  case "$FROM_REAL" in /Volumes/docker*) deny "copy the DB elsewhere first; QA never reads /Volumes/docker" ;; esac
  [ -f "$FROM_REAL" ] || deny "$FROM not found"
fi

if [ "$FRESH" = 1 ]; then
  # only ever delete files this script's data dir holds
  rm -f "$DATA"/galf.db "$DATA"/galf.db-* "$DATA"/galf.db.bak*
fi
if [ -n "$FROM" ]; then cp "$FROM_REAL" "$DATA/galf.db"; fi

if [ "$SEED" = 1 ]; then npx tsx scripts/qa-seed.ts "$DATA"; fi

echo "Galf QA -> http://localhost:$PORT  data: $DATA"
PORT="$PORT" DATA_PATH="$DATA" APP_NAME="Galf QA" exec npx tsx server/main.ts
