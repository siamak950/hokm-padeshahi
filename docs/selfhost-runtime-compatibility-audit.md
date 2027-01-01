# Self-hosted runtime compatibility audit

Current status report for branch `selfhost/vps-postgres-migration-20261230`. Hosted catalog facts below are historical read-only observations; all install/runtime validation described as successful was performed only against disposable PostgreSQL 17 CI databases. No production VPS or hosted database was changed.

## Verified direct database surface

- 22 distinct tables referenced with `.from()`.
- 29 RPCs referenced by literal `.rpc()` calls, plus four finance RPCs selected dynamically by the HMAC-protected internal route; 33 RPCs total.
- SQL query-builder methods used: `delete`, `eq`, `gt`, `in`, `insert`, `is`, `limit`, `maybeSingle`, `not`, `or`, `order`, `select`, `single`, `update`, `upsert`. The `.filter()` calls in the source are JavaScript array filtering, not database query-builder predicates.
- The room engine `backend/game-room.js` does not connect to a hosted database; it delegates durable wallet, room-chest, and match operations to signed internal HTTP endpoints in the local Node API.

### Tables
- `hokm_chat_messages`
- `hokm_coin_ledger`
- `hokm_coin_requests`
- `hokm_league_chat_messages`
- `hokm_league_fixture_admin_actions`
- `hokm_league_fixtures`
- `hokm_league_prize_payouts`
- `hokm_league_seasons`
- `hokm_league_teams`
- `hokm_player_invites`
- `hokm_player_stats`
- `hokm_room_actions`
- `hokm_room_chests`
- `hokm_room_members`
- `hokm_rooms`
- `hokm_service_settings`
- `hokm_sessions`
- `hokm_theme_installs`
- `hokm_theme_releases`
- `hokm_user_follows`
- `hokm_users`
- `hokm_wallets`

### RPCs
- `hokm_apply_bot_ledger_batch`
- `hokm_apply_coin_delta`
- `hokm_apply_game_event`
- `hokm_apply_payout_batch`
- `hokm_apply_refund_batch`
- `hokm_check_auth_rate_limit`
- `hokm_claim_room_engine`
- `hokm_deposit_room_chest`
- `hokm_get_leaderboard`
- `hokm_league_admin_config`
- `hokm_league_admin_resolve_fixture`
- `hokm_league_fixture_mark_started`
- `hokm_league_record_result`
- `hokm_league_register_team`
- `hokm_league_room_join`
- `hokm_league_start`
- `hokm_league_start_due`
- `hokm_league_update_team`
- `hokm_publish_theme_release`
- `hokm_record_match`
- `hokm_register_user`
- `hokm_reject_orphan_room_action`
- `hokm_resolve_coin_request`
- `hokm_room_join`
- `hokm_room_leave`
- `hokm_reserve_game_fees`
- `hokm_runtime_claim`
- `hokm_runtime_commit_room_action`
- `hokm_runtime_release`
- `hokm_runtime_renew`
- `hokm_runtime_store_put`
- `hokm_transfer_coins`
- `hokm_submit_room_action`

## Implemented PostgreSQL adapter contract

`node-api/postgres-store.js` now preserves the observable query/RPC contract required by the Node API:
- `{ data, error }` return shape, including nullable results and error handling.
- `select`, `insert`, `update`, `upsert`, and `delete` semantics.
- Chained `eq`, `gt`, `in`, `is`, `or`, `not`, `order`, and `limit` predicates. JavaScript `.filter()` remains ordinary in-memory array filtering.
- `single()` versus `maybeSingle()` cardinality and error behavior.
- `upsert(..., { onConflict, ignoreDuplicates })` conflict behavior.
- Atomic RPC semantics remain in the reviewed SQL functions; all 33 API RPCs are allowlisted and granted to `hokm_app`, including the four dynamically selected finance functions.
- Parameterized SQL only; never interpolate user-controlled values or filter expressions into SQL.
- Transaction boundaries must remain equivalent, especially for wallet ledger writes, room leases/action queues, league result/payout, and registration/auth rate limits.

## Implementation finding

The initial literal scan found 29 RPC names. A second audit of the HMAC-protected internal route found four additional dynamic finance RPCs. The allowlist and CI checks now cover all 33; helper/trigger functions remain excluded from app EXECUTE grants.

## Remaining production acceptance items
- The clean PostgreSQL 17 baseline, functions, roles, ownership, grants, RLS policies, and local NOTIFY trigger have passed disposable CI installation.
- `hokm_broadcast_room_action()` now publishes to local `pg_notify`; Node subscribes with a reconnecting LISTEN connection and retains durable polling/recovery.
- Local runtime and API smoke tests pass against a clean CI database.
- Production data has not been copied and no VPS has been changed; backup/restore rehearsal, staged data migration, and VPS cutover remain.

## Acceptance gate
The clean schema/API CI checks now pass. Do not claim production self-hosted readiness until room reconnect/concurrency, wallet/ledger invariants, league scheduling/payout, backup/restore, outbound-network isolation, and a staged VPS rehearsal also pass.


## Exported database object inventory cross-check

The read-only hosted catalog export contains **38 public functions**. The Node API has **33 total RPC call targets**: 29 literal calls plus four dynamic finance RPCs. Two literal runtime RPCs were absent from the initial export and have since been recovered from checked-in migrations.

### Direct runtime RPCs missing from the current export
- `public.hokm_publish_theme_release`
- `public.hokm_resolve_coin_request`

These are called directly by the Node API but are absent from the 38-function export. Recover their exact definitions and dependencies; do not stub them.

### Exported helpers and dynamic finance RPCs

Four functions below are called through a dynamic RPC name selected by the HMAC-protected internal API route and are included in the 33-function app allowlist: `hokm_apply_payout_batch`, `hokm_apply_refund_batch`, `hokm_reserve_game_fees`, and `hokm_transfer_coins`.

The remaining helpers (`hokm_broadcast_room_action`, `hokm_commit_room_state`, `hokm_ensure_room_channel`, `hokm_league_guard_roster`, `hokm_league_payout_champion`, `hokm_record_room_match`, and `hokm_runtime_takeover`) may be called by triggers, other SQL functions, or future/legacy paths. They are not granted directly to `hokm_app` unless required by a reviewed API call.

### Application triggers
- `hokm_league_roster_guard`: BEFORE INSERT/UPDATE on `hokm_league_teams`, invokes `hokm_league_guard_roster()`.
- `hokm_room_action_broadcast`: AFTER INSERT on `hokm_room_actions`, invokes `hokm_broadcast_room_action()`. The local function replacement uses `pg_notify('hokm_room_action', ...)` and is installed in the clean PostgreSQL baseline.

### PostgreSQL platform dependencies observed in exported SQL
- `gen_random_uuid()` is used by application functions; confirm availability in the target PostgreSQL version (target PostgreSQL 17 supports it).
- The export uses fully qualified `public.*` row types and relations. Preserve schema qualification and the empty/pinned `search_path` security model when rebuilding functions.
- The raw catalog export was not a complete fresh-install environment. The reconciled 40-table/40-function install sequence, role ownership, grants, RLS policies, singleton runtime seed, and local realtime replacement are now present and tested in disposable PostgreSQL 17 CI.


## Recovered runtime RPC definitions
The two direct Node API RPCs absent from the initial live catalog export have now been recovered from checked-in migrations and saved in `database/selfhost-export/05-recovered-runtime-rpcs.sql`:
- `hokm_resolve_coin_request(uuid,text,boolean,text)` from `20261230150000_add_idempotent_coin_requests.sql`.
- Final target-aware `hokm_publish_theme_release(uuid,text)` from `20261230190000_add_theme_release_targets.sql`; this supersedes the earlier definition from `20261230180000`.

The recovered file grants execution to `hokm_app`; the role is created by `08-selfhost-roles-bootstrap.psql`. Both recovered RPCs are installed in the clean PostgreSQL 17 CI sequence.


## Live PostgreSQL catalog security audit (read-only, 2026-12-30)

The current hosted PostgreSQL catalog was queried read-only after the role/realtime design was drafted. No database objects or privileges were changed.

### Function ownership and execution ACLs

- The live catalog reports **38 public functions; all 38 are SECURITY DEFINER**.
- All 38 functions are owned by `postgres` in the hosted project. This is a platform-specific ownership arrangement and must **not** be copied as the local runtime model.
- All 38 functions have an explicit `search_path` setting. Most use `public, pg_temp`; `hokm_apply_bot_ledger_batch` uses an empty search path; `hokm_broadcast_room_action` uses `public, realtime, pg_temp`.
- The observed function ACL patterns are `postgres=X/postgres,service_role=X/postgres` and `postgres=X/postgres`. The trigger helper `hokm_league_guard_roster()` is in the owner-only ACL pattern. There is no observed PUBLIC EXECUTE grant in these ACL values.
- The hosted `service_role` is NOLOGIN but has `BYPASSRLS=true`. The `postgres` role is also privileged and has `BYPASSRLS=true`. Neither is an acceptable identity for the local Node API.
- No `hokm_app` or `hokm_owner` role exists in the inspected hosted catalog. Both roles are created and verified in disposable local PostgreSQL CI; they have not been created in the hosted database or production VPS.
- Catalog text search found exactly one function referencing Supabase Realtime: `hokm_broadcast_room_action()`. No function-body references to `auth.*`, `storage.*`, `service_role`, `current_user`, or `current_setting` were found by the corresponding case-insensitive text scan. This scan is a triage aid, not a formal SQL dependency parser.

### Role and extension inventory

- Hosted roles inspected: `anon`, `authenticated`, `authenticator`, `postgres`, and `service_role`; the proposed local roles are absent.
- Installed extensions observed: `pg_net`, `pg_stat_statements`, `pgcrypto`, `plpgsql`, `supabase_vault`, and `uuid-ossp`.
- The self-host baseline must declare only extensions actually needed by reviewed application DDL/functions. Supabase-specific extensions (`pg_net`, `supabase_vault`) must not be copied automatically. Recheck all function bodies and schema references before deciding the minimal extension set.

### Consequences for local bootstrap

1. Create a non-login `hokm_owner` role with only the ownership and object privileges needed by the reviewed application schema. It must not be a superuser, database creator, role creator, replication role, or RLS bypass role.
2. Create a separate `hokm_app` login role for the Node API, with credentials injected on the VPS and no membership in privileged roles. It must not own schema objects and must not have `BYPASSRLS`.
3. Recreate reviewed SECURITY DEFINER functions with `hokm_owner` as owner, not `postgres`. Verify that the owner has only the required table/sequence privileges and that each function pins a safe search path.
4. Revoke PUBLIC EXECUTE on application functions. Grant `hokm_app` only the 29 direct runtime RPCs after confirming the complete function signature allowlist. Keep trigger-only helpers such as `hokm_league_guard_roster()` out of the application execute grants. Internal function-to-function calls should be covered by the function owner, not by broad application grants.
5. The 11 exported functions not called directly by `server.js` still require call-graph/trigger review before any removal or ACL changes.
6. Because all live functions are SECURITY DEFINER, review every function body for authorization invariants and caller-controlled IDs before porting. The current Node API supplies authenticated IDs in many routes, but that alone does not prove every RPC is safe to expose to an arbitrary database client. The local DB must remain private to the API.

This section is based on live catalog metadata and text scans only. It does not establish a clean-install migration, complete dependency graph, or production-ready privilege script.


## Self-hosted function EXECUTE allowlist (source-level review, 2026-12-30)

A separate SQL fragment, `database/selfhost-export/06-runtime-rpc-execute-grants.sql`, now defines the narrow function-level privilege plan:

- It revokes `EXECUTE` from `PUBLIC` on all **40** reviewed application functions: the 38 live catalog exports plus the two recovered runtime RPC definitions.
- It grants `EXECUTE` to `hokm_app` on exactly the **29** distinct RPCs invoked by `node-api/server.js`.
- The 29 grant names and argument type signatures were mechanically cross-checked against the Node API call names and the exported/recovered SQL function declarations; no name or signature mismatch remained.
- Trigger/internal helpers and non-direct functions are not granted to `hokm_app`. In particular, `hokm_broadcast_room_action()` and `hokm_league_guard_roster()` remain outside the application allowlist.
- The fragment deliberately grants no table or sequence privileges. Those must be derived separately from the API's direct query-builder access and the reviewed SECURITY DEFINER function bodies.
- The file assumes `hokm_app` already exists and must be applied only after the clean-install schema/function definitions and role bootstrap are in place.

This is a source-level privilege plan only. It has **not** been executed against PostgreSQL, parsed by a live PostgreSQL server, or validated with a staging Node API. Function ownership transfer to `hokm_owner`, underlying object privileges, RLS policy decisions, and the complete function call graph remain open prerequisites. Do not treat this fragment as a complete bootstrap or production-ready migration.


## Direct table access and RLS plan (source audit + live catalog, 2026-12-30)

The 22 distinct `db.from(...)` table targets in `node-api/server.js` were enumerated and their direct query-builder verbs reviewed. A separate SQL fragment, `database/selfhost-export/07-runtime-table-grants-and-policies.sql`, records the least-privilege plan:

- `SELECT` on 21 direct-query tables; `hokm_chat_messages` is INSERT-only because the API never reads it directly.
- `INSERT` only on `hokm_chat_messages`, `hokm_coin_requests`, `hokm_league_chat_messages`, `hokm_league_seasons`, `hokm_player_invites`, `hokm_rooms`, `hokm_sessions`, `hokm_theme_installs`, `hokm_theme_releases`, and `hokm_user_follows`.
- `UPDATE` only on `hokm_league_fixtures`, `hokm_player_invites`, `hokm_rooms`, `hokm_theme_releases`, and `hokm_users`.
- `DELETE` only on `hokm_rooms`, `hokm_sessions`, and `hokm_user_follows`.
- `hokm_wallets` and `hokm_coin_ledger` are read-only to the application role. Wallet mutations and ledger writes remain behind the reviewed RPC layer. Coin-request decisions remain RPC-only.
- No direct table privileges are granted for bot balances/ledger, fee/payout/refund internals, runtime lease/store internals, room audit/chest ledger, or match history/results internals.

The live project was checked read-only through the Supabase table catalog (PostgreSQL 17.12): it currently has 37 public tables and RLS enabled on the listed tables. Three tables referenced by the current Node API are **not present in that live catalog**: `hokm_coin_requests`, `hokm_theme_releases`, and `hokm_theme_installs`. Their CREATE TABLE definitions are present in repository migrations `20261230150000_add_idempotent_coin_requests.sql` and `20261230180000_add_versioned_theme_releases.sql` (with target changes in `20261230190000_add_theme_release_targets.sql`). They must be created by the clean VPS migration sequence before applying the table grants. Their absence from the live catalog is a migration/runtime drift finding, not a reason to create or alter them in the hosted database.

For the private VPS model, RLS remains enabled and the fragment adds a narrowly role-scoped `FOR ALL TO hokm_app` policy on each of the 22 API tables. Actual permitted verbs remain bounded by the table grants above. This assumes the PostgreSQL listener is not exposed to player devices, the `hokm_app` credential exists only on the VPS, and the Node API is the only player-facing access path. The app role must remain `NOBYPASSRLS`; no `PUBLIC`, `anon`, or `authenticated` policy is added.

The table grant/policy fragment is a reviewed source artifact only. It has not been run on a clean PostgreSQL instance or tested against a staging Node API. Confirm all 22 tables have RLS enabled after the complete migration sequence before applying it. This file is not a complete database bootstrap.


## Live ownership and RLS posture (read-only catalog check, 2026-12-30)

A fresh read-only catalog query against the hosted PostgreSQL 17.12 project confirmed:

- All 37 currently existing public tables are owned by `postgres`.
- RLS is enabled on all 37; `relforcerowsecurity` is false on all 37.
- There are currently zero policies in schema `public`.
- All 38 currently existing public functions are `SECURITY DEFINER` and share one owner (previous catalog inspection identified that owner as `postgres`).
- Roles `hokm_app` and `hokm_owner` do not exist in the hosted project. No role was created.
- Hosted `service_role` is NOLOGIN and BYPASSRLS; hosted `postgres` is LOGIN and BYPASSRLS with elevated database/role/replication attributes. Neither role is suitable as the runtime identity on the standalone VPS.

Self-host ownership target remains:
- `hokm_owner`: NOLOGIN, NOBYPASSRLS; owns the application tables and SECURITY DEFINER functions. Because tables are not FORCE ROW LEVEL SECURITY, these owner-executed functions can perform their intended internal table operations without granting broad table rights to the app login.
- `hokm_app`: LOGIN, NOBYPASSRLS; only direct table verbs in `07-runtime-table-grants-and-policies.sql` and the 33 API RPC EXECUTE grants in `06-runtime-rpc-execute-grants.sql`.
- Keep RLS enabled and not forced on the app tables. Role-scoped policies allow `hokm_app` only; no PUBLIC/anon/authenticated policies. The PostgreSQL port and credentials must remain private to the VPS backend.

The target roles/ownership/grants/RLS policies are applied and verified only in disposable CI PostgreSQL. No role, owner, grant, policy, or table was modified in the hosted project.


## VPS role bootstrap and ownership-transfer install artifacts (2026-12-30)

Two additional install fragments are now in the branch:

- `database/selfhost-export/08-selfhost-roles-bootstrap.psql` creates/enforces `hokm_owner` (NOLOGIN, NOBYPASSRLS) and `hokm_app` (LOGIN, NOBYPASSRLS), requires a psql-supplied password of at least 32 characters, and never stores a password in Git. It also creates local `anon`, `authenticated`, and `service_role` compatibility roles as NOLOGIN/NOBYPASSRLS so Supabase-era GRANT/REVOKE statements can be parsed without any hosted auth service; `hokm_app` is not a member of these roles. It grants the temporary schema CREATE permission only to `hokm_owner` for the next step.
- `database/selfhost-export/09-selfhost-owner-transfer.sql` transfers all 40 application tables (37 catalog tables plus the three migration-created runtime tables) and all 40 reviewed SECURITY DEFINER functions to `hokm_owner`, then removes its temporary schema CREATE permission.

The owner-transfer file's 40 table names and 40 function signatures were mechanically compared with the export plus recovered migration definitions; no missing table or signature mismatch was found. The six identity sequences in the live catalog belong to identity columns on `hokm_chat_messages`, `hokm_league_chat_messages`, `hokm_league_fixture_admin_actions`, `hokm_room_actions`, `hokm_room_audit`, and `hokm_room_matches`. No direct sequence grants are given to `hokm_app`; CI verified that identity-sequence ownership follows the `hokm_owner` table ownership.

Execution order for these fragments is not interchangeable: create roles with `08`; install the reconciled schema and all required local-compatible migrations (including replacing the Supabase Realtime trigger function); transfer ownership with `09`; then apply the function and table grants/policies in `06` and `07`. The local no-login compatibility roles cover role-name references in legacy GRANT/REVOKE statements; the current Node runtime no longer depends on hosted `auth.*`, `storage.*`, or `realtime.*` services. The room-action trigger uses local `pg_notify` and the Node listener.

The complete sequence has been executed successfully against an empty PostgreSQL 17.12 CI database. It remains a clean-install artifact, not a production deployment; do not apply it to the hosted Supabase project.


## Supabase Realtime trigger replacement (2026-12-30)

Added `database/selfhost-export/10-local-room-action-notify.sql` as the local-only replacement for `hokm_broadcast_room_action()`:

- Removes the `realtime.send(...)` call and removes `realtime` from the function search path.
- Preserves the existing trigger attachment and room channel-key lookup.
- Publishes a compact JSON payload to PostgreSQL channel `hokm_room_action` with `pg_notify`; PostgreSQL delivers it after the transaction commits.
- Notification failure is non-fatal because `hokm_room_actions` remains durable and the existing Node runtime recovers pending actions by querying that table.
- Consumers must treat the notification as a wake-up hint, fetch the durable row by sequence, and handle reconnect/replay idempotently; NOTIFY is not a durable queue.

The Node runtime now opens a PostgreSQL.js LISTEN connection for this channel. On each notification it wakes `recoverPending`, which rereads durable room-action rows; the existing five-second poll remains as a safety net. The listener re-registers after reconnect and runs a reconciliation callback. NOTIFY remains a wake-up hint, not a durable queue.

Apply this function replacement after role bootstrap and ownership transfer, so the SECURITY DEFINER function is owned by `hokm_owner`. It is installed and tested in the disposable PostgreSQL 17 CI sequence.


## Migration history reconciliation report

The read-only migration-history comparison is recorded in `docs/selfhost-migration-history-reconciliation.md`. It compares 37 repository migration files with 62 hosted history rows by normalized descriptive slug:

- 25 repository filenames have an exact normalized slug match.
- 12 repository filenames have no exact slug match.
- 37 hosted history rows have no exact repository slug match.

This is strictly a name comparison. Several unmatched entries are plausible renamed or consolidated counterparts, and the baseline `hokm_padeshahi_core_schema` is not present as a repository migration file. No unmatched entry is declared missing or unapplied solely from its name. The clean VPS baseline has been reconstructed from the read-only catalog export and verified SQL bodies, then tested from an empty PostgreSQL 17 database; blindly replaying all incremental migrations over the export remains unsafe.

Three repository-only migrations dated 2026-12-30 create coin requests and versioned/targeted theme releases; they are not in the returned hosted migration history and are required by the current Node API unless subsequent source/runtime analysis proves otherwise.


## Clean PostgreSQL 17 table/function install artifacts (2026-12-30)

Added:
- `database/selfhost-export/11-selfhost-table-baseline.sql`: executable normalized table baseline with 40 tables, 51 deferred foreign-key constraints, 36 indexes, and RLS enabled on all 40 tables. Foreign keys are added after all tables are created to handle forward/cyclic references. It includes the three current-runtime tables from the 2026-12-30 coin-request/theme migrations, with the final theme `target` column and per-target publication index.
- `database/selfhost-export/12-selfhost-functions-normalized.sql`: normalized executable copy of the 38 live catalog function definitions. The original read-only export omitted statement terminators at function boundaries; the normalized copy adds the SQL statement terminators and repairs 15 PL/pgSQL block-ending semicolons identified during the first clean-install attempt. The original catalog export remains unchanged as evidence.

A disposable PostgreSQL 17 CI job executes the full sequence: role bootstrap, table baseline, normalized functions, recovered RPCs, local NOTIFY replacement, triggers, ownership transfer, function grants, table grants/RLS policies, and invariant checks. The clean install and API integration checks now pass.

The clean-install artifacts passed PostgreSQL 17 CI integration. No VPS or hosted database was modified.


### PostgreSQL 17 clean-install verification result

The GitHub Actions run `52701777274` completed successfully on 2026-12-30:

- PostgreSQL 17.12 disposable service started from an empty database.
- Role bootstrap, 40-table baseline, 40 function definitions (38 normalized catalog functions plus 2 recovered RPCs), local NOTIFY replacement, and both triggers were installed.
- Ownership transfer completed for all 40 tables and all 40 functions.
- The 33-function app EXECUTE allowlist and 22 table RLS policies were applied.
- Final assertions passed: 40 public tables, 40 Hokm functions, 22 app policies, all 40 tables/functions owned by `hokm_owner`, exactly 33 Hokm functions executable by `hokm_app`, no identity sequence ownership mismatch, and `hokm_app` is not BYPASSRLS.
- The SQL parser/static invariant job also passed.

This verifies the SQL install fragments against a fresh PostgreSQL 17 instance. Node API adapter and end-to-end smoke tests are now recorded in the later verified-runtime section; this run still does not represent real human load or VPS deployment.


## Node.js local PostgreSQL adapter implementation

Added `node-api/postgres-store.js`, a bounded compatibility layer for the exact database surface used by `server.js`:
- 22 explicitly allowlisted tables.
- 33 explicitly allowlisted RPCs, including four HMAC-protected internal finance functions selected through the dynamic internal route (`hokm_reserve_game_fees`, `hokm_apply_refund_batch`, `hokm_apply_payout_batch`, `hokm_transfer_coins)).
- Parameterized SELECT/INSERT/UPDATE/UPSERT/DELETE, equality/range/IN/IS/NOT filters, the single OR pattern used for team membership, ordering, limits, exact head counts, and single/maybe-single cardinality.
- RPC arguments are passed with PostgreSQL named-argument notation, preserving Supabase's named-parameter behavior and allowing omitted SQL defaults.

A static audit found an important privilege gap in the previous 29-RPC grant count: the four financial RPCs above are selected dynamically by the HMAC-protected internal endpoints, so they were missed by a simple literal `db.rpc("name")` scan. The self-host EXECUTE allowlist now grants all 33 functions actually invoked by the API, while still withholding internal helpers and trigger functions. The clean-install CI assertions were updated from 29 to 33.

Unit tests and live adapter integration tests pass. `server.js` now uses the adapter with `DATABASE_URL`; the local LISTEN/NOTIFY wake-up path is implemented. No game rules or gameplay engine logic were rewritten.


## Local PostgreSQL runtime integration — verified in CI (2026-12-30)

The Node API transport is now switched from Supabase to the local PostgreSQL adapter:
- `node-api/server.js` imports `createPostgresStore`; `DATABASE_URL` is mandatory and points to the local/private PostgreSQL service.
- `@supabase/supabase-js` and its transitive packages have been removed from `node-api/package.json` and the lockfile.
- The adapter covers all 22 direct-query tables and 33 RPCs, including four finance RPCs reached through the HMAC-protected internal route. It uses parameter binding, named RPC argument notation, explicit JSONB serialization, and the exact single/maybe-single/table/scalar response shapes required by current call sites.
- The clean table baseline now inserts the required `hokm_runtime_store(singleton=true)` row. Without this seed, the old claim function could report success without persisting an owner token; the integration test now verifies the stored token and successful release.
- The adapter exposes PostgreSQL.js `LISTEN` with its dedicated reconnecting listener. The Node runtime subscribes to `hokm_room_action`; notifications only wake `recoverPending`, which rereads durable action rows. The existing five-second recovery poll remains as a safety net. On listener registration/reconnect, the runtime reconciles pending durable actions.

### Verified checks

GitHub Actions on the self-host branch passed:
1. PostgreSQL SQL parser and static privilege checks.
2. Clean PostgreSQL 17.12 install from an empty database: 40 tables, 40 functions, 22 RLS policies, 33 app RPC grants, ownership transfer, and identity-sequence ownership checks.
3. Adapter integration as the restricted `hokm_app` role: direct table read, auth rate-limit table RPC, persisted runtime lease claim/release, and actual local LISTEN/NOTIFY delivery.
4. Node API end-to-end smoke test against that clean PostgreSQL database: process startup, health, registration, login, authenticated profile, room list, leaderboard, one-time WebSocket ticket, WebSocket upgrade, static game page, CORS rejection, logout/session invalidation, and graceful shutdown/lease release.
5. The regular Node API test suite also passed.
6. A separate disposable-PostgreSQL load test created 1,000 synthetic accounts and sessions, issued 1,000 authenticated one-time WebSocket tickets, and held 1,000 authenticated WebSocket connections concurrently; the test passed on Node 22 and Node 24.

These are clean CI/staging validations, not a claim that the production VPS has been migrated or that thousands of real human users have tested the game. No VPS deployment, hosted database write, PR merge, or production cutover has occurred.


## Hosted Storage inventory — read-only (2026-12-30)

The hosted Storage catalog was inspected without changing buckets or objects:
- Public bucket `hokm-media`: zero objects; configured image MIME types and 5 MiB per-file limit.
- Public bucket `hokm-web`: one object, `index.html`, MIME type `text/html`, metadata size 2,992 bytes, last updated 2026-12-25; configured 50 MiB per-file limit.
- The current repository root `index.html` served by the Node API is approximately 10.4 MB, so it must **not** be assumed to be byte-identical to the hosted Storage object.

The available Supabase connector exposes Storage metadata through the database catalog but does not expose a binary object-download action; the public object URL was also not retrievable through the available web reader. Therefore the hosted `hokm-web/index.html` bytes have not been exported, compared, or copied. Before production cutover, export that object through the Storage dashboard/CLI, hash and compare it with the current app shell, and copy any still-required asset into VPS-managed static storage. Do not delete or disable the hosted bucket until the VPS version is verified and the cutover is approved.
