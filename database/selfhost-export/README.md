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
- `hokm_broadcast_room_action()` calls `realtime.send`. Replace that Supabase Realtime dependency with the local Node.js WebSocket event fan-out before removing Supabase.
- The live project has RLS enabled on public tables but zero public policies. A self-hosted design should keep PostgreSQL private and expose no database port to players; only the Node API's restricted local database role should connect.
- The live project has two public Storage buckets and one stored object. The object must be copied and verified into VPS-managed static/object storage before the hosted Storage service is retired.
- Supabase platform schemas (`auth`, `storage`, `realtime`, `vault`, `net`) are not application schemas and must not be copied wholesale.
- Never apply these files directly to the current production database. First build a clean staging database, review the SQL, add role/grant setup and local replacements, then test all API and game transactions.

No live data, schema, secret, bucket, or production setting was modified while generating this export.


## Additional application features required by the current Node API

- `14-selfhost-coin-requests-and-theme-releases.sql`: creates the coin-request workflow and versioned theme-release tables/functions used by the current API. It includes the `players`, `vps`, and `both` release targets.
- Apply file 14 after files 11 and 12, and before file 07 (which adds the restricted `hokm_app` table grants and RLS policies).
- The RPC execution grants in file 14 are deliberately assigned to `hokm_app`, not the non-login compatibility role `service_role`, because the private Node API connects as `hokm_app`.
- This file is an idempotent additive schema step. It does not import historical coin requests, theme releases, or player data.
- Do not claim theme publishing or coin-request approval is available on VPS staging until file 14 has been applied there and live API acceptance tests pass.
