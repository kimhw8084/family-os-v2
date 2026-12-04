#!/usr/bin/env bash
set -euo pipefail
umask 077

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
if [[ -z "${FAMILY_OS_ENV_FILE:-}" ]]; then
  printf '%s\n' 'FAMILY_OS_ENV_FILE must name an owner-only environment file outside the checkout.' >&2
  exit 2
fi
node "$REPO_ROOT/tools/validate-owner-env.mjs" "$FAMILY_OS_ENV_FILE"
set -a
. "$FAMILY_OS_ENV_FILE"
set +a

if [[ -z "${FAMILY_OS_DATA_DIR:-}" || "$FAMILY_OS_DATA_DIR" != /* || "$FAMILY_OS_DATA_DIR" == "$REPO_ROOT"/* ]]; then
  printf '%s\n' 'FAMILY_OS_DATA_DIR must be an absolute private path outside the checkout.' >&2
  exit 2
fi
node "$REPO_ROOT/tools/ensure-private-directory.mjs" "$FAMILY_OS_DATA_DIR"
if [[ -z "${FAMILY_OS_KEY_DIRECTORY:-}" || "$FAMILY_OS_KEY_DIRECTORY" != /* || "$FAMILY_OS_KEY_DIRECTORY" == "$REPO_ROOT"/* ]]; then
  printf '%s\n' 'FAMILY_OS_KEY_DIRECTORY must name a private absolute path outside the checkout.' >&2
  exit 2
fi
node "$REPO_ROOT/tools/ensure-private-directory.mjs" "$FAMILY_OS_KEY_DIRECTORY"

BIND_HOST="${FAMILY_OS_BIND_HOST:-127.0.0.1}"
PORT="${FAMILY_OS_PORT:-3000}"
node "$REPO_ROOT/tools/validate-private-bind.mjs" "$BIND_HOST"
if [[ ! "$PORT" =~ ^[0-9]{1,5}$ ]] || (( PORT < 1 || PORT > 65535 )); then
  printf '%s\n' 'FAMILY_OS_PORT must be a valid TCP port.' >&2
  exit 2
fi
LOCK_DIR="$FAMILY_OS_DATA_DIR/.family-os-running.lock"
BACKUP_LOCK_DIR="$FAMILY_OS_DATA_DIR/.family-os-backup-running.lock"
READY_FILE="$LOCK_DIR/ready"
WEB_PID=''
WORKER_PID=''
STOPPING=0

cleanup() {
  if [[ "$STOPPING" == 1 ]]; then return; fi
  STOPPING=1
  trap - INT TERM EXIT
  if [[ -n "$WEB_PID" ]]; then kill "$WEB_PID" 2>/dev/null || true; fi
  if [[ -n "$WORKER_PID" ]]; then kill "$WORKER_PID" 2>/dev/null || true; fi
  if [[ -n "$WEB_PID" ]]; then wait "$WEB_PID" 2>/dev/null || true; fi
  if [[ -n "$WORKER_PID" ]]; then wait "$WORKER_PID" 2>/dev/null || true; fi
  rm -f "$READY_FILE"
  rm -f "$LOCK_DIR/pid"
  rmdir "$LOCK_DIR" 2>/dev/null || true
}

while true; do
  node "$REPO_ROOT/tools/wait-for-scheduled-backup.mjs" "$FAMILY_OS_DATA_DIR"
  if ! mkdir -m 700 "$LOCK_DIR" 2>/dev/null; then
    printf '%s\n' 'A Family OS service lock already exists; verify no service is running before clearing a stale lock.' >&2
    exit 1
  fi
  printf '%s\n' "$$" > "$LOCK_DIR/pid"
  chmod 600 "$LOCK_DIR/pid"
  if [[ -e "$BACKUP_LOCK_DIR" ]]; then
    rm -f "$LOCK_DIR/pid"
    rmdir "$LOCK_DIR" 2>/dev/null || {
      printf '%s\n' 'Family OS startup could not release its lock while an offline backup was scheduled.' >&2
      exit 1
    }
    continue
  fi
  break
done
trap cleanup EXIT INT TERM
printf '%s\n' "$$" > "$READY_FILE"
chmod 600 "$READY_FILE"
export FAMILY_OS_PRIVATE_RUNTIME=1
export FAMILY_OS_RUNTIME_LOCK_DIR="$LOCK_DIR"

cd "$REPO_ROOT"
NEXT_TELEMETRY_DISABLED=1 node node_modules/next/dist/bin/next start apps/web --hostname "$BIND_HOST" --port "$PORT" &
WEB_PID=$!
node apps/worker/index.mjs &
WORKER_PID=$!

while true; do
  if ! kill -0 "$WEB_PID" 2>/dev/null; then
    wait "$WEB_PID" || exit_code=$?
    exit "${exit_code:-1}"
  fi
  if ! kill -0 "$WORKER_PID" 2>/dev/null; then
    wait "$WORKER_PID" || exit_code=$?
    exit "${exit_code:-1}"
  fi
  sleep 1
done
