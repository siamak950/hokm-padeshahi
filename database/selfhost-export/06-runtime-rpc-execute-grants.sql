-- Least-privilege EXECUTE allowlist for the self-hosted Node API.
-- Apply only after the reviewed schema and all 40 function definitions exist,
-- and after the hokm_app role has been created.
-- Run as the schema/function owner during a clean staging install.
-- This file intentionally does not grant table or sequence privileges.

-- Prerequisite: create the hokm_app role in the reviewed bootstrap migration.

-- Remove implicit PUBLIC execution from every exported application function.
REVOKE EXECUTE ON FUNCTION public.hokm_apply_bot_ledger_batch(jsonb) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_apply_coin_delta(text,bigint,text,text,text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_apply_game_event(text,text,bigint,text,text,integer) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_check_auth_rate_limit(text,text,integer,integer) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_claim_room_engine(text,text,integer) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_commit_room_state(text,text,bigint,jsonb,bigint[]) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_deposit_room_chest(text,text,text,text,bigint) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_ensure_room_channel(text,text,text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_get_leaderboard(integer) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_league_admin_config(uuid,text,integer,integer,smallint,timestamptz,integer,integer,bigint,text,boolean) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_league_admin_resolve_fixture(uuid,text,timestamptz,uuid,text,text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_league_fixture_mark_started(text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_league_guard_roster() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_league_payout_champion(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_league_record_result(text,text,integer,integer,integer,jsonb) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_league_register_team(text,text,text,text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_league_room_join(text,text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_league_start(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_league_start_due() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_league_update_team(text,uuid,text,text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_publish_theme_release(uuid,text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_record_match(text,text,integer,jsonb,jsonb) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_record_room_match(text,text,smallint,jsonb,jsonb,jsonb) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_register_user(text,text,text,text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_reject_orphan_room_action(text,text,bigint,text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_reserve_game_fees(jsonb) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_resolve_coin_request(uuid,text,boolean,text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_room_join(text,text,text,integer) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_room_leave(text,text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_runtime_claim(text,integer) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_runtime_commit_room_action(text,text,bigint,jsonb,jsonb,jsonb) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_runtime_release(text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_runtime_renew(text,integer) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_runtime_store_put(text,text,jsonb) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_runtime_takeover(text,integer) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_submit_room_action(text,text,text,text,jsonb) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_transfer_coins(text,text,text,bigint) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_broadcast_room_action() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_apply_payout_batch(jsonb) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hokm_apply_refund_batch(jsonb) FROM PUBLIC;

-- Direct and HMAC-protected internal RPC calls made by node-api/server.js: 33 functions.
GRANT EXECUTE ON FUNCTION public.hokm_transfer_coins(text,text,text,bigint) TO hokm_app;
GRANT EXECUTE ON FUNCTION public.hokm_reserve_game_fees(jsonb) TO hokm_app;
GRANT EXECUTE ON FUNCTION public.hokm_apply_refund_batch(jsonb) TO hokm_app;
GRANT EXECUTE ON FUNCTION public.hokm_apply_payout_batch(jsonb) TO hokm_app;
GRANT EXECUTE ON FUNCTION public.hokm_apply_bot_ledger_batch(jsonb) TO hokm_app;
GRANT EXECUTE ON FUNCTION public.hokm_apply_coin_delta(text,bigint,text,text,text) TO hokm_app;
GRANT EXECUTE ON FUNCTION public.hokm_apply_game_event(text,text,bigint,text,text,integer) TO hokm_app;
GRANT EXECUTE ON FUNCTION public.hokm_check_auth_rate_limit(text,text,integer,integer) TO hokm_app;
GRANT EXECUTE ON FUNCTION public.hokm_claim_room_engine(text,text,integer) TO hokm_app;
GRANT EXECUTE ON FUNCTION public.hokm_deposit_room_chest(text,text,text,text,bigint) TO hokm_app;
GRANT EXECUTE ON FUNCTION public.hokm_get_leaderboard(integer) TO hokm_app;
GRANT EXECUTE ON FUNCTION public.hokm_league_admin_config(uuid,text,integer,integer,smallint,timestamptz,integer,integer,bigint,text,boolean) TO hokm_app;
GRANT EXECUTE ON FUNCTION public.hokm_league_admin_resolve_fixture(uuid,text,timestamptz,uuid,text,text) TO hokm_app;
GRANT EXECUTE ON FUNCTION public.hokm_league_fixture_mark_started(text) TO hokm_app;
GRANT EXECUTE ON FUNCTION public.hokm_league_record_result(text,text,integer,integer,integer,jsonb) TO hokm_app;
GRANT EXECUTE ON FUNCTION public.hokm_league_register_team(text,text,text,text) TO hokm_app;
GRANT EXECUTE ON FUNCTION public.hokm_league_room_join(text,text) TO hokm_app;
GRANT EXECUTE ON FUNCTION public.hokm_league_start(uuid) TO hokm_app;
GRANT EXECUTE ON FUNCTION public.hokm_league_start_due() TO hokm_app;
GRANT EXECUTE ON FUNCTION public.hokm_league_update_team(text,uuid,text,text) TO hokm_app;
GRANT EXECUTE ON FUNCTION public.hokm_publish_theme_release(uuid,text) TO hokm_app;
GRANT EXECUTE ON FUNCTION public.hokm_record_match(text,text,integer,jsonb,jsonb) TO hokm_app;
GRANT EXECUTE ON FUNCTION public.hokm_register_user(text,text,text,text) TO hokm_app;
GRANT EXECUTE ON FUNCTION public.hokm_reject_orphan_room_action(text,text,bigint,text) TO hokm_app;
GRANT EXECUTE ON FUNCTION public.hokm_resolve_coin_request(uuid,text,boolean,text) TO hokm_app;
GRANT EXECUTE ON FUNCTION public.hokm_room_join(text,text,text,integer) TO hokm_app;
GRANT EXECUTE ON FUNCTION public.hokm_room_leave(text,text) TO hokm_app;
GRANT EXECUTE ON FUNCTION public.hokm_runtime_claim(text,integer) TO hokm_app;
GRANT EXECUTE ON FUNCTION public.hokm_runtime_commit_room_action(text,text,bigint,jsonb,jsonb,jsonb) TO hokm_app;
GRANT EXECUTE ON FUNCTION public.hokm_runtime_release(text) TO hokm_app;
GRANT EXECUTE ON FUNCTION public.hokm_runtime_renew(text,integer) TO hokm_app;
GRANT EXECUTE ON FUNCTION public.hokm_runtime_store_put(text,text,jsonb) TO hokm_app;
GRANT EXECUTE ON FUNCTION public.hokm_submit_room_action(text,text,text,text,jsonb) TO hokm_app;

-- Deliberately not granted: trigger/internal helpers and legacy batch functions.
