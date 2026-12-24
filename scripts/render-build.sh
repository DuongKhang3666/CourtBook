#!/usr/bin/env bash
# The build command of the API on Render (render.yaml). Run from the repository root.
set -euo pipefail

if [ -z "${DIRECT_URL:-}" ]; then
  echo 'DIRECT_URL is not set: the direct (not pooled) connection string, used for migrations.' >&2
  exit 1
fi

# --prod=false: the build tools are development dependencies, skipped when NODE_ENV=production
pnpm install --frozen-lockfile --prod=false
pnpm setup:deps
pnpm --filter @courtbook/api build

# Last, so the database changes only for code that built. Render's free plan has no separate
# pre-deploy step. When this fails, the deploy fails and the running version stays up.
# Migrations need a direct connection: the pooler gives each transaction another session.
DATABASE_URL="$DIRECT_URL" pnpm db:deploy
