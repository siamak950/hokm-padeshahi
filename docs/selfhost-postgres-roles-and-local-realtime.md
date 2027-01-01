# Self-hosted PostgreSQL roles and local room-event design

Status: design specification only. This file is not an executable migration and has not been applied to any database.

## Verified current implementation

- `node-api/server.js` already hosts a local HTTP server and a `ws` WebSocketServer.
- The API still imports `@supabase/supabase-js`, creates a Supabase client at startup, and requires Supabase credentials.
- `bootstrap()` reads `hokm_service_settings` from Supabase to obtain/validate the internal game key.
- `initRealtime()` claims and renews the runtime lease and persists runtime snapshots through Supabase RPCs.
- `hokm_room_action_broadcast` is an AFTER INSERT trigger on `hokm_room_actions`.
- Its trigger function `hokm_broadcast_room_action()` calls `realtime.send(...)`; this is a Supabase-specific runtime dependency.
- The exported application tables include identity columns on several message/action/audit tables. Sequence privileges must be included in the eventual role plan.
- Existing exported application functions are SECURITY DEFINER. Their owners, EXECUTE grants, internal call graph, and exact table access have not yet been reconciled for a clean local install.

## PostgreSQL role model (target)

Use separate ownership and runtime identities. Do not put passwords in SQL files, migrations, source code, or GitHub Actions logs.

1. `hokm_owner`: NOLOGIN, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION, NOBYPASSRLS. Owns the application schema objects and reviewed SECURITY DEFINER functions.
2. `hokm_app`: LOGIN, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION, NOBYPASSRLS. Its password is injected only on the VPS through a secret/environment mechanism. It is the only database identity used by the Node API.
3. Revoke default PUBLIC privileges on the application schema, tables, sequences, and functions. Grant schema USAGE and table/sequence privileges only after the direct-query inventory is mapped table-by-table and operation-by-operation.
4. Revoke PUBLIC EXECUTE from application SECURITY DEFINER functions. Grant EXECUTE only to `hokm_app` for the reviewed runtime RPC allowlist. Preserve any function-to-function calls through the owner identity; do not grant the application direct execution of administrative/internal helpers unless the API demonstrably calls them.
5. Keep `hokm_app` without BYPASSRLS. Decide RLS policies per table after mapping server access. Do not copy Supabase's service-role assumptions or issue blanket GRANT ALL.
6. Bind PostgreSQL to localhost or a private interface, firewall the database port from the public internet, and permit connections only from the VPS application network. The public player API remains the only client entry point.
7. Keep database credentials separate from the HOKM internal HTTP signing key, session signing material, and release-signing key. Rotate each independently.

## SECURITY DEFINER review gate

Before producing executable role/bootstrap SQL:

- Enumerate every function owner and every existing ACL, including PUBLIC and inherited role grants.
- Verify every SECURITY DEFINER function has a pinned safe search_path. Prefer an empty path and fully-qualified object names; where extensions are required, schema-qualify them.
- Search function bodies for role-name checks, Supabase auth helpers, storage APIs, `realtime.*`, and assumptions about `auth.uid()` or `service_role`.
- Confirm the owner role is not a superuser and is not granted to the runtime login.
- Verify that caller-controlled user IDs are checked against authenticated server context inside the API or function; SECURITY DEFINER must not turn a client-supplied ID into authority.
- Preserve row locks, idempotency keys, ledger invariants, and transaction boundaries.

## Local room-action event fan-out

Replace the Supabase Realtime side effect with PostgreSQL LISTEN/NOTIFY and the existing local WebSocket infrastructure. Do not send complete chat/action payloads through NOTIFY.

Proposed transaction-safe flow:

1. Keep the durable `hokm_room_actions` INSERT as the source of truth.
2. Replace the Supabase-only trigger body with a local trigger that calls `pg_notify('hokm_room_action', json_build_object('room_code', NEW.room_code, 'action_row_id', NEW.id)::text)`. PostgreSQL delivers notifications only after the transaction commits.
3. Add a dedicated `pg` listener connection in the Node API. On startup and after reconnect, issue `LISTEN hokm_room_action`; reconnect with bounded exponential backoff and re-subscribe.
4. Treat the notification as a wake-up hint, not as the durable event. Fetch the committed row by `action_row_id`, validate its room, then hand it to the existing room engine/WebSocket delivery path.
5. Ensure the engine's durable action queue remains authoritative. On listener disconnect/restart, recover missed actions from the database using the engine's existing sequence/cursor and processed-action tracking. Do not rely on NOTIFY for replay.
6. Preserve per-room ordering by processing rows in ascending database sequence and serializing delivery per room. Deduplicate by the durable action row ID/action ID.
7. Add integration tests for rollback (no event), commit (one event), duplicate notifications, listener reconnect/replay, concurrent inserts, multiple rooms, and payloads near PostgreSQL's NOTIFY size limit.

## Required implementation order

1. Complete catalog ACL/function-owner/function-body and trigger dependency audit.
2. Reconcile all 29 direct runtime RPCs, their dependencies, and the 22 direct table query patterns.
3. Build a clean PostgreSQL 17 baseline and role/bootstrap migration in an isolated test database.
4. Implement the local PostgreSQL adapter and LISTEN/NOTIFY bridge with contract tests.
5. Run wallet/ledger, room-action ordering/reconnect, runtime lease, league, auth/rate-limit, backup/restore, and outbound-network-blocked tests.
6. Only after explicit production approval: plan backup, data migration, controlled cutover, and rollback. No VPS or production database changes are authorized by this design document.

## Non-goals

- This design does not change game rules, card graphics, room UI, league scoring, or player-facing behavior.
- It does not authorize merging the draft PR, changing production branches, migrating live data, or deploying to the VPS.
- GitHub remains a source/release channel only; it is not a runtime dependency for active games.
