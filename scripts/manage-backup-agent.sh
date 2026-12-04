#!/usr/bin/env bash
set -euo pipefail
umask 077

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
ACTION="${1:-}"
case "$ACTION" in
  install|remove) ;;
  status)
    exec node "$REPO_ROOT/tools/manage-backup-agent.mjs" status
    ;;
  *)
    printf '%s\n' 'Usage: npm run backup:schedule:install|backup:schedule:remove|backup:schedule:status' >&2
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
exec node "$REPO_ROOT/tools/manage-backup-agent.mjs" "$ACTION"
