#!/usr/bin/env bash
# Sobe Postgres local + PostgREST (mesmo servidor REST do Supabase) com supabase/schema.sql aplicado.
# Usado pelos testes de integração e de interface. Requer Postgres 16 instalado.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="${TMPDIR:-/tmp}/fc-db-test"
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
PORT=54329
RUNAS=()
if [ "$(id -u)" = "0" ]; then RUNAS=(runuser -u postgres --); fi
bash "$ROOT/scripts/db-down.sh" >/dev/null 2>&1 || true
rm -rf "$WORK" && mkdir -p "$WORK" && chmod 777 "$WORK"
"${RUNAS[@]}" "$PGBIN/initdb" -D "$WORK/data" -U postgres -A trust >/dev/null
"${RUNAS[@]}" "$PGBIN/pg_ctl" -D "$WORK/data" -o "-p $PORT -k $WORK -c listen_addresses=localhost" -l "$WORK/pg.log" start >/dev/null
for i in $(seq 1 30); do "$PGBIN/pg_isready" -h "$WORK" -p $PORT >/dev/null 2>&1 && break; sleep 0.3; done
PSQL=(psql -h "$WORK" -p $PORT -U postgres -d postgres -v ON_ERROR_STOP=1 -q)
"${PSQL[@]}" -f "$ROOT/scripts/supabase-stub.sql"
"${PSQL[@]}" -f "$ROOT/supabase/schema.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/schema.sql" >/dev/null   # reexecução deve funcionar
echo "schema.sql aplicado duas vezes sem erro"
PGRST="$WORK/postgrest"
if command -v postgrest >/dev/null; then PGRST="$(command -v postgrest)"; else
  curl -sSL -o "$WORK/pgrst.tar.xz" https://github.com/PostgREST/postgrest/releases/download/v12.2.3/postgrest-v12.2.3-linux-static-x64.tar.xz
  tar -xf "$WORK/pgrst.tar.xz" -C "$WORK"
fi
PGRST_DB_URI="postgres://authenticator:test@localhost:$PORT/postgres" PGRST_DB_SCHEMAS=public PGRST_DB_ANON_ROLE=anon \
  PGRST_JWT_SECRET="test-secret-test-secret-test-secret-123456" PGRST_SERVER_PORT=54330 \
  nohup "$PGRST" >"$WORK/pgrst.log" 2>&1 &
echo $! > "$WORK/pgrst.pid"
for i in $(seq 1 50); do curl -s localhost:54330 >/dev/null 2>&1 && break; sleep 0.2; done
echo "PostgREST em http://localhost:54330"
