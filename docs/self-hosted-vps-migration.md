# Self-hosted VPS migration — Hokm Padeshahi

## Target architecture

The VPS is the only runtime and data authority for the game. The production application must not require Supabase, Render, Cloudflare, Firebase, or any other hosted runtime/database service.

- VPS: Node.js HTTP/WebSocket API, game engine, scheduled jobs, bot workers, admin panel, update agent, static web client, PostgreSQL, and local object/file storage.
- PostgreSQL on the VPS: users, sessions, wallets, immutable coin ledger, room state, room chests, follows/invites/chat, league seasons/teams/fixtures/results, theme releases/install reports, bot profiles/ledger, runtime lease and snapshots.
- GitHub: source control, CI, signed release artifacts, and the source of update packages only. A GitHub outage must not interrupt an already-running game.
- Player clients: connect only to the VPS origin for authentication, gameplay, chat, assets, and update discovery/download. They must not call GitHub or third-party APIs at runtime.

## Current implementation status — 2026-12-30

The self-hosted runtime transport and clean database installation have been implemented on this branch and verified in disposable GitHub Actions environments.

### Completed and CI-verified
1. `node-api/server.js` uses `createPostgresStore` and requires `DATABASE_URL`; it no longer constructs a hosted Supabase client.
2. `@supabase/supabase-js` and its transitive dependencies have been removed from the Node API package and lockfile.
3. The local adapter covers 22 direct-query tables and all 33 direct/dynamic RPC targets, with parameterized SQL, named RPC arguments, JSONB encoding, and preserved response cardinality.
4. The clean PostgreSQL 17 baseline installs 40 tables, 40 functions (38 catalog functions plus two recovered runtime RPCs), 51 foreign keys, 36 indexes, RLS policies, roles, ownership, and least-privilege grants.
5. The local room-action trigger uses PostgreSQL NOTIFY; the Node listener reconnects and wakes durable room-action recovery.
6. CI installs the database from empty and runs adapter tests plus a Node API smoke test covering registration, login, sessions, rooms, leaderboard, WebSocket upgrade, logout, and graceful shutdown.

The read-only source-data counts and wallet reconciliation snapshot are documented in [`docs/hosted-data-migration-baseline.md`](hosted-data-migration-baseline.md); recapture them immediately before any real export/import.

The actual runner-host inspection and concrete blockers are recorded in [`docs/vps-production-readiness-2026-12-30.md`](vps-production-readiness-2026-12-30.md). The old production service remains running and untouched.

### Still required before production cutover
1. Install PostgreSQL 17 on the actual VPS, configure localhost/private networking and secure credentials, and rehearse the full clean install there.
2. Take and verify backups of the hosted database and export the public `hokm-web/index.html` object (2,992 bytes, last updated 2026-12-25). `hokm-media` currently has zero objects. Compare the exported file with the current 10.4 MB repository app shell before deciding whether it must be copied; migrate real users, wallets, ledger, rooms, league history, themes, and files with row-count and financial reconciliation.
3. Complete the VPS update-agent/signing/rollback workflow and move all required player assets to VPS-managed storage.
4. Run room reconnect/concurrency, wallet/ledger, league payout/scheduling, backup/restore, and controlled load tests against VPS staging.
5. Cut over only after explicit approval and a planned maintenance window. No merge, VPS deployment, hosted database write, or production data copy has happened yet.


## Migration phases

### Phase 0 — inventory and safety baseline
- Freeze the exact source commit and inventory every table, view, trigger, index, RPC, RLS policy, scheduled task, storage bucket, and external URL referenced by runtime code.
- Produce a dependency matrix mapping every API route and engine callback to its database transaction.
- Take encrypted, restorable backups of the live database and file/object data before any cutover.
- Do not change the production VPS or switch DNS during this phase.

### Phase 1 — local PostgreSQL foundation
- Provision PostgreSQL on the existing VPS, bind it to localhost/private socket only, create a dedicated least-privilege application role, and enable automated encrypted backups.
- Port the complete schema and all transactional RPCs into versioned PostgreSQL migrations.
- Preserve user IDs, password hashes, sessions, wallet balances, ledger rows, idempotency keys, league history, room metadata, and bot accounting.
- Replace Supabase-specific auth, storage, and query-builder behavior with a small server-side PostgreSQL repository layer. Use parameterized SQL and explicit transactions.
- Implement database-backed rate limiting, runtime lease, durable snapshots, and health checks locally.

### Phase 2 — feature parity
- Port every API route and admin workflow, not only login and gameplay.
- Keep all financial mutations atomic and idempotent: debit/credit + ledger + balance update in one transaction.
- Rebuild authorization checks in the API and database; never rely on browser-side admin checks.
- Move uploaded receipts, team logos, avatars, and release packages to VPS-managed storage with size/type validation and backup policy.
- Ensure all player-visible assets and runtime endpoints are served from the VPS origin.

### Phase 3 — release and repair delivery
- Build release archives in GitHub Actions, generate SHA-256 manifests, and sign release metadata with a private signing key stored outside the repository.
- Configure a VPS update agent to poll GitHub only for release metadata, verify signature and hashes, stage the release, run migrations/backups/health checks, then atomically switch the active release.
- Keep rollback releases on disk. A failed health check restores the previous release and database-compatible state.
- Player clients poll the VPS update endpoint only. The VPS serves the update package locally; player clients never fetch packages directly from GitHub.
- Separate UI/theme configuration releases from server executable releases and native APK releases. Theme changes do not imply that server code or native Android code has changed.

### Phase 4 — controlled data migration and cutover
- Export and verify the existing hosted database and storage data.
- Import into local PostgreSQL; compare row counts, balances, ledger totals, foreign-key integrity, and league results.
- Run read-only shadow comparisons and transaction tests against a staging copy on the VPS.
- Perform a planned maintenance window for final delta sync and cutover. Keep the old source read-only until reconciliation is signed off.
- Do not delete the old hosted project until backups have been restored successfully in a separate test.

### Phase 5 — acceptance tests
- Start and operate the game with outbound internet access to GitHub blocked.
- Verify login, room creation/join/reconnect, chat, spectators, bots, league scheduling/results, wallet debits/credits, manager approvals, and update checks.
- Run concurrency/load tests against the VPS and monitor CPU, RAM, disk I/O, PostgreSQL connections, WebSocket counts, and backup recovery.
- Confirm that client network inspection shows only the VPS origin during normal play.

## Current CI note

The Node API workflow's checkout, syntax checks, inline-script validation, dependency installation, and high-severity npm audit completed. The integration test process was explicitly cancelled while `npm test` was running; it did not report a test assertion failure. This run is therefore inconclusive and must pass on a fresh uncancelled run before any production deployment.

## Non-negotiable safeguards

- No production merge/deploy or data cutover without an explicit approval.
- Never expose database credentials, signing keys, or internal HMAC keys in GitHub, APKs, browser code, or chat.
- Never modify game rules, card rendering, or game timing as part of the infrastructure migration.
- Never claim the system is self-hosted until the VPS database is authoritative and runtime tests pass with third-party runtime dependencies blocked.


## Runtime dependency inventory (QA branch snapshot)

A source scan of `node-api/server.js` found 22 directly queried Supabase tables:

`hokm_chat_messages`, `hokm_coin_ledger`, `hokm_coin_requests`, `hokm_league_chat_messages`, `hokm_league_fixture_admin_actions`, `hokm_league_fixtures`, `hokm_league_prize_payouts`, `hokm_league_seasons`, `hokm_league_teams`, `hokm_player_invites`, `hokm_player_stats`, `hokm_room_actions`, `hokm_room_chests`, `hokm_room_members`, `hokm_rooms`, `hokm_service_settings`, `hokm_sessions`, `hokm_theme_installs`, `hokm_theme_releases`, `hokm_user_follows`, `hokm_users`, `hokm_wallets`.

The same scan found 29 directly invoked database RPCs:

`hokm_apply_bot_ledger_batch`, `hokm_apply_coin_delta`, `hokm_apply_game_event`, `hokm_check_auth_rate_limit`, `hokm_claim_room_engine`, `hokm_deposit_room_chest`, `hokm_get_leaderboard`, `hokm_league_admin_config`, `hokm_league_admin_resolve_fixture`, `hokm_league_fixture_mark_started`, `hokm_league_record_result`, `hokm_league_register_team`, `hokm_league_room_join`, `hokm_league_start`, `hokm_league_start_due`, `hokm_league_update_team`, `hokm_publish_theme_release`, `hokm_record_match`, `hokm_register_user`, `hokm_reject_orphan_room_action`, `hokm_resolve_coin_request`, `hokm_room_join`, `hokm_room_leave`, `hokm_runtime_claim`, `hokm_runtime_commit_room_action`, `hokm_runtime_release`, `hokm_runtime_renew`, `hokm_runtime_store_put`, `hokm_submit_room_action`.

The repository currently contains 37 incremental SQL migrations under `supabase/migrations`, but no complete current PostgreSQL baseline schema. `database/schema.sql` is explicitly deprecated legacy SQLite/D1 schema and must not be used as the production PostgreSQL schema. The original PostgreSQL baseline therefore has to be recovered from the current database's schema-only export or a verified backup before conversion. This is a hard prerequisite for a safe local PostgreSQL migration.

The runtime scan is not necessarily a complete dependency inventory: indirect database calls, SQL functions invoked by other functions, storage buckets, realtime subscriptions, and secrets/settings must also be inventoried before cutover.


## Read-only inventory of the currently connected production database

The project is reachable and healthy for read-only inspection. The live PostgreSQL project reports:

- 37 application tables in `public`, 38 application functions, 2 application trigger objects (covering 3 event definitions), and no rows in `pg_policies`. The tables have RLS enabled, but the absence of public policies means the migration must explicitly recreate the intended server-only access model rather than blindly copy platform defaults.
- Two public Storage buckets: `hokm-media` (0 objects) and `hokm-web` (1 object). The single stored object and its metadata must be copied to VPS storage before the hosted buckets are retired.
- 62 entries in the live Supabase migration history, compared with 37 SQL migration files in the QA branch. Only 20 live entries can be matched to repository files by migration name; some repository filenames also encode a timestamp different from the live migration version. This is migration-history drift, not proof that all unmatched SQL is absent from the database.
- The connected database is PostgreSQL 17.12. The local VPS PostgreSQL target must be selected and tested for compatible extensions and SQL behavior; Supabase-only schemas and services (`auth`, `storage`, `realtime`, `vault`, `net`, PostgREST) must not be copied wholesale as if they were application tables.

This inventory was read-only. No table, row, migration, bucket, secret, or production setting was modified. The next prerequisite is to reconstruct and verify the complete application DDL and all 38 public function definitions from the live catalog, reconcile it against the repository's 37 migration files, and create a clean, self-contained PostgreSQL baseline for the VPS.


## Source export captured for the VPS migration

Read-only catalog exports have now been committed under `database/selfhost-export/` on the self-host migration branch:

- `01-public-tables-and-indexes.sql`: 37 current application tables, constraints, and non-constraint indexes.
- `02-public-functions-a.sql`: all 38 current application functions.
- `04-public-triggers.sql`: both current application triggers.
- `README.md`: scope and safety requirements for these exports.

All 38 application functions are currently marked `SECURITY DEFINER` and have a pinned `search_path`; preserve their authorization and transactional semantics, then restrict execution to the private VPS application role. One function, `hokm_broadcast_room_action()`, calls Supabase `realtime.send`; this must be replaced with local Node.js WebSocket fan-out. The live public schema has RLS enabled but no public policies, so the VPS database should be private and inaccessible to player clients; only the Node API's restricted local database role should connect.

These exports are source material only. They have not been executed or validated on a clean PostgreSQL instance and must not be applied directly to production.

## Status reconciliation — latest verified run (2026-12-30, 10:00 UTC)

This section supersedes earlier status statements in this document wherever they conflict.

### Verified on the actual VPS staging environment
- PostgreSQL 17.12 is installed and online on localhost port 5432.
- The isolated staging Node API is deployed under /opt/hokm-staging/app, runs on port 3101, and returned HTTP 200 from /health.
- The existing production service on port 3000 remained active and healthy. No production service restart, production database write, hosted database write, or cutover was performed.
- Staging API acceptance passed registration, login, profile, wallet/profile balance equality, rooms, leaderboard, WebSocket ticket/connection, logout, and revoked-session rejection.
- The isolated wallet transaction acceptance passed credit/debit, overdraft rejection, game-event debit, duplicate-event idempotency, payload mismatch rejection, and single-ledger-row verification.
- A staging-only database backup was restored into the disposable hokm_restore_test database; the check reported HOKM_BACKUP_RESTORE_OK with matching 40:40:22 object counts.
- The VPS staging load test passed with 1,000 synthetic accounts, sessions, tickets, and 1,000 simultaneously open WebSockets held for 5 seconds. The test process reported approximately 155 MB RSS. This is a short concurrency smoke test, not sustained-capacity or real-user proof.

### Verified in CI on the current self-host branch
- Node API checks completed successfully on Node.js 22 and 24.
- Clean PostgreSQL 17 installation completed successfully on Node.js 22 and 24.
- PostgreSQL adapter compatibility tests passed 8/8.
- SQL parsing, role/ownership/grant, and clean-install invariants passed.
- The CI test named 'Load-test 1,000 authenticated WebSocket users against local PostgreSQL' is skipped in the clean-install matrix because its test explicitly requires the isolated VPS staging URL on port 3101; the actual VPS load test above ran separately and passed. Do not count the skipped CI test as a load-test pass.

Evidence:
- VPS staging readiness: https://github.com/siamak950/hokm-padeshahi/actions/runs/52726233685
- PostgreSQL clean-install and SQL checks: https://github.com/siamak950/hokm-padeshahi/actions/runs/52726233676
- Node API checks: https://github.com/siamak950/hokm-padeshahi/actions/runs/52726233666

### Remaining blockers before production cutover
1. The live hosted database data has not been exported and imported into the VPS. The counts in docs/hosted-data-migration-baseline.md are a read-only point-in-time reference, not a migrated dataset.
2. A controlled export/import and reconciliation process is still required for users, sessions, wallets, every ledger row and idempotency key, rooms/runtime snapshots, league seasons/teams/fixtures/results, coin requests, theme releases/installs, and the hosted web object.
3. Reconcile per-user wallet balances against ledger sums, foreign keys, event IDs, idempotency keys, and runtime snapshot hashes on staging. Matching aggregate totals alone is insufficient.
4. Test room reconnect/recovery and league scheduling/result/payout behavior on the imported staging dataset, then run a longer ramped load test with CPU, memory, PostgreSQL connection, disk, and WebSocket telemetry.
5. Prepare a root-owned production deployment/rollback procedure and a maintenance-window plan. The currently running production service must remain untouched until explicit approval.

PR #3 remains draft/open. Successful CI and staging checks do not authorize merging, production deployment, or data cutover.