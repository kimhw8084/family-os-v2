#!/usr/bin/env bash
set -euo pipefail
umask 077

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
ACTION="${1:-}"
case "$ACTION" in
  install|remove) ;;
  status)
    exec node "$REPO_ROOT/tools/manage-launch-agent.mjs" status
    ;;
  *)
    printf '%s\n' 'Usage: npm run service:install|service:remove|service:status' >&2
    exit 2
    ;;
esac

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
if [[ "$ACTION" == install ]]; then
  node "$REPO_ROOT/tools/ensure-private-directory.mjs" "$FAMILY_OS_DATA_DIR"
fi
exec node "$REPO_ROOT/tools/manage-launch-agent.mjs" "$ACTION"
