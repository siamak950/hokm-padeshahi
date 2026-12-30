# VPS production readiness — 2026-12-30

## Inspection method

A read-only GitHub Actions job ran on the actual self-hosted runner `hokm-vps`, machine `github-hokm-vps`. It did not change files, packages, databases, or services.

## Observed host state

| Item | Observed value |
|---|---|
| OS | Ubuntu 24.04.4 LTS, x86_64 |
| Runner identity | `actions-runner` (uid 996) |
| Node.js / npm | Node v24.24.0 / npm 11.21.3 |
| Root filesystem | 20 GiB total, 14 GiB available |
| RAM | 1.9 GiB total, approximately 1.4 GiB available at inspection |
| Swap | 512 MiB |
| Current project checkout | `/opt/hokm-padeshahi` |
| Current checkout branch / commit | `fix/hokm-runtime-smoke-20261227` / `84e3da97790462347f0a6b1487798164310c4aef` |
| Current working tree | clean |
| Current service | `hokm-padeshahi`, active/running, port 3000 |
| PostgreSQL server | not installed; service unit not found |
| PostgreSQL client tools | `psql`, `pg_dump`, `pg_isready` not found |
| Docker / Podman | not installed |
| Current project package lock | missing at `node-api/package-lock.json` |
| Current deploy script | `/usr/local/sbin/hokm-deploy`, root-owned, syntax valid |

The currently running service and checkout are the existing deployment. They were left untouched.

## Privilege boundary

The runner user can execute only this passwordless sudo command:

```text
(root) NOPASSWD: /usr/local/sbin/hokm-deploy
```

It cannot run `sudo apt-get`, `systemctl`, or arbitrary root commands. The existing root-owned `hokm-deploy` script is hard-coded to branch `fix/hokm-runtime-smoke-20261227`; it performs a fast-forward update, runs `npm install --package-lock=false`, restarts the existing `hokm-padeshahi` service on port 3000, and checks its old health endpoint. It is not a safe installer for the new local-PostgreSQL architecture and must not be executed for this migration.

## Deployment decision

**Production installation is blocked and has not been attempted.** The blocker is concrete, not a failing code test:
1. PostgreSQL 17 and its client utilities are absent.
2. The runner has no permission to install packages, create the database role/service, or register a new systemd unit.
3. The only approved root deployment script targets the old branch/runtime and restarts the currently running service.
4. The live hosted data and the one hosted web Storage object still need a real export/import and staging reconciliation.

No existing game process, port 3000 service, hosted database, or Storage bucket was changed.

## Safe next deployment sequence

1. Install PostgreSQL 17 and client utilities through a narrowly scoped, root-owned bootstrap action. Do not expose port 5432 publicly.
2. Create a separate staging database and staging service/port, leaving the current port 3000 game untouched.
3. Install the self-host schema, roles, ownership, RLS, functions, and local NOTIFY triggers using the CI-tested sequence.
4. Import hosted rows and reconcile every table count, foreign key, wallet balance, per-user ledger sum, idempotency key, and runtime snapshot.
5. Export/hash the hosted `hokm-web/index.html` object and copy any still-required static asset to VPS-managed storage.
6. Run staging health, registration/login, wallet, room recovery, league, WebSocket reconnect, backup/restore, and controlled load tests.
7. Only after staging is accepted, prepare a maintenance-window cutover with an explicit rollback to the untouched old service/database.

The host currently has 1.9 GiB RAM and 20 GiB disk. The CI simulations do not establish that this machine can safely serve thousands of concurrent players; capacity must be measured and the host may need upgrading before a public high-concurrency launch.

## Later staging verification (2026-12-30, 09:52 UTC)

A subsequent self-hosted staging readiness run supersedes the earlier host inventory above where it conflicts:

- PostgreSQL **17.12 is installed and online** on the VPS at localhost port 5432.
- The isolated staging Node API service is active on port 3101 and its /health endpoint returned HTTP 200.
- The existing production service on port 3000 remained active and its /health endpoint returned HTTP 200. No production restart or cutover was performed.
- The staging API acceptance test passed registration, login, profile, wallet/profile balance equality, rooms, leaderboard, WebSocket ticket and connection, logout, and revoked-session rejection.
- The staging wallet acceptance test passed credit/debit, overdraft rejection, game-event debit, duplicate-event idempotency, payload mismatch rejection, and single-ledger-row verification.
- A staging-only pg_dump backup was restored into the disposable hokm_restore_test database. Table row counts and public table/function/RLS-policy counts matched; the check reported HOKM_BACKUP_RESTORE_OK.
- A staging-only load test passed with 1,000 synthetic accounts, sessions, tickets, and simultaneously open authenticated WebSocket connections for 5 seconds. Reported RSS was 153,387,008 bytes for the test process. This is a short smoke/load test, not sustained-capacity proof.
- The runner still cannot read PostgreSQL catalogs as the postgres OS user and does not have the staging app database password; direct catalog verification through the runner remains restricted. The app acceptance and privileged staging checks above are the evidence available.
- The live hosted data has **not** been imported into the VPS. Production cutover remains blocked pending full source-to-staging reconciliation, league and durable reconnect/recovery acceptance, longer ramped load/telemetry, production secret/network review, and a rollback-backed maintenance-window plan.

Evidence: self-hosted readiness workflow run https://github.com/siamak950/hokm-padeshahi/actions/runs/52724902961 (job completed successfully). The earlier host inventory should be read as the pre-staging baseline, not the current staging state.