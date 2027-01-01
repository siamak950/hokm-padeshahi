#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
ENV_FILE=/etc/hokm-padeshahi-staging.env
SOURCE_DB=hokm_staging
RESTORE_DB=hokm_restore_test
BACKUP_DIR=/var/backups/hokm-padeshahi
RESTORE_COPY=/var/lib/postgresql/hokm-staging-restore-input.dump
created_restore=0
fail(){ echo "BACKUP_RESTORE_FAILED: $*" >&2; exit 1; }
[[ "$(id -u)" -eq 0 ]] || fail "must run as root"
[[ -f "$ENV_FILE" && "$(stat -c %U "$ENV_FILE")" == root ]] || fail "staging env must be root-owned"
[[ "$(stat -c %a "$ENV_FILE")" == 600 ]] || fail "staging env permissions must be 600"
set -a
. "$ENV_FILE"
set +a
case "${DATABASE_URL:-}" in
  *127.0.0.1:5432/hokm_staging*) ;;
  *) fail "DATABASE_URL is not the local staging database" ;;
esac
command -v pg_dump >/dev/null || fail "pg_dump missing"
command -v pg_restore >/dev/null || fail "pg_restore missing"
command -v runuser >/dev/null || fail "runuser missing"
mkdir -p "$BACKUP_DIR"
chown root:root "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BACKUP="$BACKUP_DIR/hokm_staging-$STAMP.dump"
[[ ! -e "$BACKUP" ]] || fail "backup path already exists"
db_exists(){ runuser -u postgres -- psql -X -d postgres -Atqc "SELECT 1 FROM pg_database WHERE datname='$1'" | grep -qx 1; }
cleanup(){
  rm -f "$RESTORE_COPY"
  if [[ "$created_restore" == 1 ]]; then
    runuser -u postgres -- dropdb --if-exists --maintenance-db=postgres "$RESTORE_DB" || true
  fi
}
trap cleanup EXIT
db_exists "$SOURCE_DB" || fail "source staging database not found"
if db_exists "$RESTORE_DB"; then fail "restore scratch database already exists; refusing to touch it"; fi
runuser -u postgres -- pg_dump --format=custom --no-owner --no-acl "$SOURCE_DB" > "$BACKUP"
[[ -s "$BACKUP" ]] || fail "empty backup"
chmod 600 "$BACKUP"
sha256sum "$BACKUP"
install -o postgres -g postgres -m 600 "$BACKUP" "$RESTORE_COPY"
runuser -u postgres -- pg_restore --list "$RESTORE_COPY" >/dev/null || fail "backup archive listing failed"
runuser -u postgres -- createdb --maintenance-db=postgres --template=template0 "$RESTORE_DB"
created_restore=1
runuser -u postgres -- pg_restore --exit-on-error --no-owner --no-acl --dbname="$RESTORE_DB" "$RESTORE_COPY"
count_sql="SELECT coalesce(jsonb_object_agg(relname,n), '{}'::jsonb)::text FROM (SELECT c.relname, (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I',n.nspname,c.relname),false,true,'')))[1]::text::bigint AS n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p') ORDER BY c.relname) s;"
SRC_COUNTS="$(runuser -u postgres -- psql -X -d "$SOURCE_DB" -Atqc "$count_sql")"
DST_COUNTS="$(runuser -u postgres -- psql -X -d "$RESTORE_DB" -Atqc "$count_sql")"
[[ "$SRC_COUNTS" == "$DST_COUNTS" ]] || { echo "source=$SRC_COUNTS"; echo "restored=$DST_COUNTS"; fail "table row counts differ"; }
SRC_OBJECTS="$(runuser -u postgres -- psql -X -d "$SOURCE_DB" -Atqc "SELECT (SELECT count(*) FROM information_schema.tables WHERE table_schema='public')||':'||(SELECT count(*) FROM information_schema.routines WHERE routine_schema='public')||':'||(SELECT count(*) FROM pg_policies WHERE schemaname='public')")"
DST_OBJECTS="$(runuser -u postgres -- psql -X -d "$RESTORE_DB" -Atqc "SELECT (SELECT count(*) FROM information_schema.tables WHERE table_schema='public')||':'||(SELECT count(*) FROM information_schema.routines WHERE routine_schema='public')||':'||(SELECT count(*) FROM pg_policies WHERE schemaname='public')")"
[[ "$SRC_OBJECTS" == "$DST_OBJECTS" ]] || fail "schema object counts differ: source=$SRC_OBJECTS restored=$DST_OBJECTS"
echo "HOKM_BACKUP_RESTORE_OK source=$SOURCE_DB restored_to=$RESTORE_DB objects=$SRC_OBJECTS backup=$BACKUP"
