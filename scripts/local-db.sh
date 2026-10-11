#!/usr/bin/env bash
# Local PostgreSQL for development and tests (no Docker needed).
# Emulates the parts of Supabase the app relies on (auth.uid(), roles) via
# supabase/local/000_supabase_shim.sql. For a full local Supabase stack, use
# `supabase start` instead (requires Docker) — see docs/deployment.md.
set -euo pipefail
cd "$(dirname "$0")/.."
PGBIN="${PGBIN:-$(dirname "$(command -v pg_ctl 2>/dev/null || ls /usr/lib/postgresql/*/bin/pg_ctl | tail -1)")}"
DATA_DIR="${LOCAL_DB_DIR:-$PWD/.local-db}"
PORT="${LOCAL_DB_PORT:-54329}"
RUN_AS=""
if [ "$(id -u)" = "0" ]; then
  # PostgreSQL refuses to run as root; use an unprivileged account.
  RUN_USER="${LOCAL_DB_USER:-$(getent passwd claude >/dev/null && echo claude || echo postgres)}"
  RUN_AS="runuser -u $RUN_USER --"
fi
pg() { $RUN_AS "$PGBIN/$1" "${@:2}"; }

start() {
  if [ ! -f "$DATA_DIR/PG_VERSION" ]; then
    mkdir -p "$DATA_DIR"
    [ -n "$RUN_AS" ] && chown "$RUN_USER" "$DATA_DIR"
    pg initdb -D "$DATA_DIR" -U postgres --auth=trust >/dev/null
  fi
  if pg pg_ctl -D "$DATA_DIR" status >/dev/null 2>&1; then
    echo "Local Postgres already running on port $PORT"
  else
    pg pg_ctl -D "$DATA_DIR" -l "$DATA_DIR/server.log" -o "-p $PORT -k /tmp -c listen_addresses=localhost" -w start >/dev/null
    echo "Local Postgres started on port $PORT"
  fi
  psql "postgresql://postgres@localhost:$PORT/postgres" -tAc "select 1 from pg_database where datname='reasoning_lab'" | grep -q 1 \
    || psql "postgresql://postgres@localhost:$PORT/postgres" -qc "create database reasoning_lab"
  psql "postgresql://postgres@localhost:$PORT/postgres" -tAc "select 1 from pg_database where datname='reasoning_lab_test'" | grep -q 1 \
    || psql "postgresql://postgres@localhost:$PORT/postgres" -qc "create database reasoning_lab_test"
  psql "postgresql://postgres@localhost:$PORT/postgres" -tAc "select 1 from pg_database where datname='reasoning_lab_e2e'" | grep -q 1 \
    || psql "postgresql://postgres@localhost:$PORT/postgres" -qc "create database reasoning_lab_e2e"
}
stop() { pg pg_ctl -D "$DATA_DIR" -m fast stop || true; }
case "${1:-start}" in
  start) start ;;
  stop) stop ;;
  reset) stop; rm -rf "$DATA_DIR"; start ;;
  *) echo "usage: $0 start|stop|reset"; exit 1 ;;
esac
