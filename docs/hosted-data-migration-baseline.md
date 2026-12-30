# Hosted data migration baseline — read-only snapshot

**Snapshot date:** 2026-12-30  
**Project:** current hosted Hokm Padeshahi PostgreSQL 17.12  
**Purpose:** aggregate reconciliation targets for a future staging export/import. These are point-in-time counts, not fixed production expectations; recapture immediately before cutover.

No rows, balances, credentials, or objects were modified by this inspection. No personal user identifiers or password hashes are included here.

## Core entity counts

| Table | Rows |
|---|---:|
| `hokm_users` | 7 |
| `hokm_wallets` | 7 |
| `hokm_sessions` | 12 |
| `hokm_rooms` | 1 |
| `hokm_room_actions` | 27 |
| `hokm_league_seasons` | 1 |
| `hokm_league_teams` | 0 |
| `hokm_league_fixtures` | 0 |
| `hokm_coin_ledger` | 29 |
| `hokm_game_events` | 23 |
| `hokm_fee_events` | 12 |
| `hokm_payout_events` | 4 |
| `hokm_refund_events` | 7 |
| `hokm_auth_rate_limits` | 29 |
| `hokm_runtime_store` | 1 |
| `hokm_service_settings` | 1 |

All other tables present in the 37-table hosted catalog export had zero rows at this snapshot. Three tables in the current repository baseline do not exist in the hosted catalog and must be created by the local baseline/migrations, not counted as exported source rows: `hokm_coin_requests`, `hokm_theme_releases`, and `hokm_theme_installs`.

## Financial reconciliation

| Metric | Snapshot |
|---|---:|
| Wallet rows | 7 |
| Total wallet balance | 6,150 coins |
| Ledger rows | 29 |
| Sum of ledger amounts | 6,150 coins |
| Wallets whose balance differs from their per-user ledger sum | 0 |
| Fee event rows / amount sum | 12 / -600 coins |
| Payout event rows / amount sum | 4 / +400 coins |
| Refund event rows / amount sum | 7 / +350 coins |

The current wallet total equals the sum of ledger amounts both globally and per user. Re-run the same reconciliation against the staging import and require zero per-user mismatches before cutover. Also compare event IDs, idempotency keys, and `balance_after` ordering; matching totals alone is not sufficient proof of ledger integrity.

## Accounts, sessions, and runtime snapshot

- User roles: 2 `admin`, 5 `user`.
- Sessions: 12 total; all 12 were unexpired at the snapshot time. Session token hashes may be migrated if preserving sessions is intended; otherwise rotate/invalidate them deliberately during cutover.
- Runtime store: one singleton row with key `hub_snapshot`; serialized JSON size was 3,722 bytes. Preserve the snapshot exactly and validate that the new engine can load it before switching traffic.
- Service settings: one key named `internal_game_key` exists. Its value is intentionally not exported into this report. Transfer it securely to the VPS secret environment or re-enter a new 64-hex key; never put the value in Git, logs, or this document.

## Hosted Storage inventory

- Public `hokm-media`: zero objects.
- Public `hokm-web`: one `index.html` object, `text/html`, metadata size 2,992 bytes, last updated 2026-12-25.
- The repository's current root `index.html` is approximately 10.4 MB, so the two files are not assumed to be the same release. The hosted object bytes have not yet been exported or compared.

Export and hash the one hosted HTML object before deciding whether it is still needed. Copy required static assets to VPS-managed storage and verify their hashes before disabling any hosted bucket.

## Cutover safeguards

1. Re-capture exact table counts and financial aggregates immediately before the maintenance window.
2. Take a restorable database backup and export Storage objects separately.
3. Import into a staging PostgreSQL 17 instance; compare every table count, primary/foreign-key integrity, sequence positions, wallet totals, per-user ledger sums, event idempotency keys, and runtime snapshot hash.
4. Exercise registration/login, existing-account login, wallet read, coin mutation, room recovery, league admin flows, and WebSocket reconnect against staging.
5. Keep the hosted source untouched until the VPS passes health, backup/restore, and user acceptance checks. No hosted writes, bucket deletion, DNS change, or production cutover are authorized by this report.

## Fresh read-only revalidation (2026-12-30)

The connected Supabase account currently exposes two active projects. The migration source for this repository was positively identified as **Hokm Padeshahi** (`project_ref: cfycepzmzvhytplqrnkn`, PostgreSQL 17.12, `eu-west-2`): its `public.hokm_*` schema matches the application and the source export in this repository. A second active project has a different application schema and is not part of this Hokm migration; do not combine its records with this dataset.

A fresh read-only query against the identified Hokm Padeshahi source reconfirmed:

| Check | Current result |
|---|---:|
| Users / wallets | 7 / 7 |
| Wallet total | 6,150 coins |
| Ledger rows / amount sum | 29 / 6,150 coins |
| Per-user wallet-vs-ledger mismatches | 0 |
| Duplicate ledger IDs | 0 |
| Sessions | 12 |
| Rooms / room actions | 1 / 27 |
| Unprocessed room actions | 0 |
| League seasons / teams / fixtures | 1 / 0 / 0 |
| Game / fee / payout / refund events | 23 / 12 / 4 / 7 |

This is a source-side read-only validation only. No user rows, password hashes, session tokens, service settings, storage objects, or financial records were exported or copied. No target database was modified. Recapture the source snapshot immediately before the eventual export and perform the same checks against the imported staging database.