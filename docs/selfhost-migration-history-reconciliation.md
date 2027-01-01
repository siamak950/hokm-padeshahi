# Migration history reconciliation — 2026-12-30

## Scope and evidence

Read-only comparison of:
- 37 SQL files under `supabase/migrations/` in branch `selfhost/vps-postgres-migration-20261230`.
- 62 rows returned by the hosted project's migration-history catalog.

This is a filename/slug comparison only. A matching name does not prove byte-identical SQL or identical applied effects. An unmatched name does not prove a missing migration: hosted migration versions were sometimes registered with generated timestamps and renamed descriptions, and several changes may have been folded into later schema/function definitions.

## Exact normalized slug matches

25 of 37 repository filenames have a live history row with the same normalized descriptive slug (timestamp prefixes ignored). These are name matches, not content verification.

## Repository files without an exact live-history slug match (12)

- `20261227054637_add_secure_room_chest.sql`
- `20261227182000_league_duration_deadline.sql`
- `20261227183000_limit_room_chat_members.sql`
- `20261227185000_route_league_room_membership.sql`
- `20261227190000_start_league_fixture_when_ready.sql`
- `20261227191000_restrict_league_room_spectators.sql`
- `20261227192000_allow_league_spectator_seat_upgrade.sql`
- `20261227193000_charge_league_fee_per_team.sql`
- `20261230120000_restore_league_loser_one_point.sql`
- `20261230150000_add_idempotent_coin_requests.sql`
- `20261230180000_add_versioned_theme_releases.sql`
- `20261230190000_add_theme_release_targets.sql`

Several have plausible differently named live-history candidates (for example the live history contains `add_secure_room_chest_ledger`, `enforce_league_duration_and_close_rounds`, and `charge_league_entry_fee_per_team`). These are candidates for SQL-body comparison only, not confirmed equivalents. The three 2026-12-30 coin-request/theme-release migrations are later repository additions and do not appear in the returned live history.

## Live history rows without an exact repository slug match (37)

- `hokm_padeshahi_core_schema`
- `create_hokm_web_public_bucket`
- `enable_pg_net_for_internal_publish_check`
- `secure_hokm_registration_and_wallet_rpc`
- `secure_match_result_storage`
- `hokm_secure_game_events`
- `atomic_game_fee_reservation`
- `idempotent_atomic_hokm_payouts`
- `strict_idempotent_hokm_match_recording`
- `match_record_duplicate_payload_validation`
- `atomic_idempotent_room_refunds`
- `strict_game_event_payload_idempotency`
- `add_atomic_auth_rate_limits`
- `serialize_wallet_idempotency_locks`
- `fix_payout_advisory_lock_alias`
- `harden_room_rpc_search_path`
- `user_profiles_room_media_and_single_online_room`
- `add_user_follow_graph`
- `hokm_room_management_foundation`
- `hokm_room_match_history_archive`
- `add_secure_room_chest_ledger`
- `league_fixture_result_and_standings`
- `store_league_team_sides_in_fixtures`
- `enforce_one_league_team_per_player`
- `add_fenced_runtime_takeover`
- `guard_league_auto_start_minimum_teams`
- `enforce_league_duration_and_close_rounds`
- `limit_room_chat_to_twenty_and_upgrade_spectators`
- `route_league_room_membership_through_team_seats`
- `start_league_fixtures_when_all_players_ready`
- `restrict_league_room_spectators_to_registered_players`
- `allow_league_spectator_to_claim_team_seat`
- `charge_league_entry_fee_per_team`
- `update_league_admin_team_fee_config`
- `restrict_league_roster_trigger_function_execute`
- `serialize_league_fixture_finalization`
- `unique_league_fixture_room_code`

## Safe clean-install decision

Do **not** replay all 37 repository migrations blindly on top of the live schema export, and do **not** mark unmatched migrations as applied by guesswork.

The clean VPS install must be assembled as a reconciled baseline:
1. Use the reviewed table/function/trigger exports as source evidence, not as a ready-to-run migration.
2. Recover the original baseline intent from `hokm_padeshahi_core_schema` and compare it with the current 37-table/38-function catalog export.
3. For each of the 12 repository-only slugs, compare its SQL body and resulting objects against the current catalog definitions and all differently named live candidates.
4. Fold only verified final definitions into a versioned, idempotent local baseline. Preserve required data constraints, indexes, triggers, and function security settings.
5. Apply only verified deltas after the baseline. Treat the three coin-request/theme-release migrations as required current-runtime deltas unless source/catalog comparison proves otherwise.
6. Replace hosted Storage bucket setup and any Realtime-specific SQL with local filesystem/static-asset and PostgreSQL NOTIFY/WebSocket equivalents.
7. Test the complete sequence from an empty PostgreSQL 17 database, then run API/game integration tests before any VPS cutover.

No migration history, schema, table, function, or data was modified in the hosted database by this reconciliation. The report does not claim that 37 live-only rows are missing source files or that the 12 repository-only slugs were never applied.
