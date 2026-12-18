#!/usr/bin/env bash
WORK="${TMPDIR:-/tmp}/fc-db-test"
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
RUNAS=()
if [ "$(id -u)" = "0" ]; then RUNAS=(runuser -u postgres --); fi
[ -f "$WORK/pgrst.pid" ] && kill "$(cat "$WORK/pgrst.pid")" 2>/dev/null
[ -d "$WORK/data" ] && "${RUNAS[@]}" "$PGBIN/pg_ctl" -D "$WORK/data" stop -m fast >/dev/null 2>&1
true
