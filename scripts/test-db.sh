#!/usr/bin/env bash
# Testes de integração do banco: Postgres + PostgREST + schema.sql + código de sincronização real.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="${TMPDIR:-/tmp}/fc-db-test"
bash "$ROOT/scripts/db-up.sh"
trap 'bash "$ROOT/scripts/db-down.sh"' EXIT
export PGRST_URL="http://localhost:54330" JWT_SECRET="test-secret-test-secret-test-secret-123456" PG_PSQL="psql -h $WORK -p 54329 -U postgres -d postgres"
cd "$ROOT" && npx vitest run --config vitest.integration.config.ts
