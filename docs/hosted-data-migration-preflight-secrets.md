# Hosted-to-VPS migration preflight: GitHub Secrets

This is a **read-only connectivity and schema preflight**. It does not export user rows, copy wallet data, change a database schema, or deploy the production service.

## Configure the two Actions secrets

Open the repository's **Settings → Secrets and variables → Actions → New repository secret**:

- `HOKM_SOURCE_DATABASE_URL`
- `HOKM_STAGING_DATABASE_URL`

Do not put either connection string in a commit, issue, pull-request comment, workflow input, or chat message.

### 1. Source: current Hokm Supabase project

Use the direct PostgreSQL connection string for the Hokm Padeshahi project (project ref `cfycepzmzvhytplqrnkn`), database `postgres`, with SSL enabled. The preflight intentionally rejects any source host other than:

```text
db.cfycepzmzvhytplqrnkn.supabase.co
```

Use the database password from the Supabase project's database credentials. Do not use the other Supabase project or an unrelated pooler endpoint. If the password contains URL-reserved characters, percent-encode the username/password components before placing them in the URL.

### 2. Target: isolated PostgreSQL staging database on the VPS

Use a PostgreSQL connection URL for database `hokm_staging` on the same VPS runner, using `127.0.0.1` (or `localhost`) and port `5432`:

```text
postgresql://DB_USER:URL_ENCODED_PASSWORD@127.0.0.1:5432/hokm_staging
```

The account must be able to connect and inspect the public Hokm table/column catalog and PostgreSQL role catalog. Use an appropriately privileged staging database account; do not use a production credential. The workflow rejects non-local target hosts and any database name other than `hokm_staging`.

## Run the preflight

1. Open **Actions → Hokm hosted-to-VPS migration preflight**.
2. Select **Run workflow**.
3. Choose branch `selfhost/vps-postgres-migration-20261230`.
4. Start the workflow and inspect its run summary.

A successful run proves only that both databases are reachable from the VPS runner and that every source Hokm column is present in staging. Extra staging columns are reported for review. A failed/missing-column check must be resolved before planning any data transfer.

## Security and scope

- The workflow uses `psql` read-only transactions for catalog checks.
- Connection files are created with owner-only permissions and removed by an exit trap.
- Passwords and connection URLs must never be printed or pasted into logs.
- The preflight exports no user rows and does not change source or target data.
- A successful preflight is **not** approval to import data or cut over production. Those require a separate reviewed migration, backup/restore validation, reconciliation, and explicit authorization.
