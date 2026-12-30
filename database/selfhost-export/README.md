# Live PostgreSQL source export — not a deployable migration

These files were generated from a read-only inspection of the currently connected production PostgreSQL database on 2026-12-30. They are retained as source material for building the self-hosted VPS database.

Files:
- `01-public-tables-and-indexes.sql`: 37 current `public` tables, constraints, and non-constraint indexes.
- `02-public-functions-a.sql`: all 38 current `public` functions.
- `04-public-triggers.sql`: the two current application triggers.

Important:
- These are catalog exports, not a finished install migration. They have not been executed on the VPS or tested against a clean PostgreSQL instance.
- The live database uses PostgreSQL 17.12. Confirm the VPS PostgreSQL major version and required extensions before applying anything.
- All 38 exported application functions are `SECURITY DEFINER` and have a pinned `search_path`. Preserve the explicit authorization and idempotency logic, but grant function execution only to the private application role after review.
- `hokm_broadcast_room_action()` now uses PostgreSQL `pg_notify('hokm_room_action', ...)`; the Node API listens on that local channel and recovers durable pending room actions. This removes the SQL function's Supabase Realtime dependency. Notifications are wake-up signals only; persisted room actions remain the source of truth.
- The live project has RLS enabled on public tables but zero public policies. A self-hosted design should keep PostgreSQL private and expose no database port to players; only the Node API's restricted local database role should connect.
- The live project has two public Storage buckets and one stored object. The object must be copied and verified into VPS-managed static/object storage before the hosted Storage service is retired.
- Supabase platform schemas (`auth`, `storage`, `realtime`, `vault`, `net`) are not application schemas and must not be copied wholesale.
- Never apply these files directly to the current production database. First build a clean staging database, review the SQL, add role/grant setup and local replacements, then test all API and game transactions.

No live data, schema, secret, bucket, or production setting was modified while generating this export.



## Coin requests and versioned theme releases

The current self-hosted export already includes the relevant objects:
- Tables `hokm_coin_requests`, `hokm_theme_releases`, and `hokm_theme_installs` are part of `11-selfhost-table-baseline.sql`.
- RPC definitions `hokm_resolve_coin_request` and `hokm_publish_theme_release` are in `05-recovered-runtime-rpcs.sql`.
- Runtime RPC grants are included in `06-runtime-rpc-execute-grants.sql`.
- Ownership transfer is included in `09-selfhost-owner-transfer.sql`.
- Restricted table grants and RLS policies are included in `07-runtime-table-grants-and-policies.sql`.

These features are therefore represented in the clean self-host install bundle. They still require live staging API acceptance tests; static presence in SQL is not proof of runtime correctness.
