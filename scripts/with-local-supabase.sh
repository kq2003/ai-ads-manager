#!/usr/bin/env bash
# Runs a command with the local Supabase stack's URL and keys in the environment, so tests and
# scripts hit the throwaway local database instead of the cloud project.
# Needs Docker and a running stack (`supabase start`). Usage: scripts/with-local-supabase.sh npm run test:integration
set -euo pipefail
json="$(supabase status -o json 2>/dev/null)"
read_key() { node -e "const s=JSON.parse(process.argv[1]); process.stdout.write(s[process.argv[2]] ?? '')" "$json" "$1"; }
export SUPABASE_URL="$(read_key API_URL)"
export SUPABASE_SECRET_KEY="$(read_key SECRET_KEY)"
export SUPABASE_PUBLISHABLE_KEY="$(read_key PUBLISHABLE_KEY)"
if [ -z "$SUPABASE_URL" ]; then echo "Local Supabase isn't running; run: supabase start" >&2; exit 1; fi
exec "$@"
