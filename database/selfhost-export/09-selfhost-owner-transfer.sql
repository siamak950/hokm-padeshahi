-- Ownership transfer for the standalone VPS install only.
-- Run as the database administrator AFTER all 40 tables and all 40 functions
-- have been created, including the local pg_notify replacement for
-- hokm_broadcast_room_action(). Do not run against the hosted project.
-- hokm_owner is NOLOGIN/NOBYPASSRLS; hokm_app receives only explicit grants.

ALTER TABLE public.hokm_auth_rate_limits OWNER TO hokm_owner;
ALTER TABLE public.hokm_bot_ledger OWNER TO hokm_owner;
ALTER TABLE public.hokm_bot_seats OWNER TO hokm_owner;
ALTER TABLE public.hokm_chat_messages OWNER TO hokm_owner;
ALTER TABLE public.hokm_coin_ledger OWNER TO hokm_owner;
ALTER TABLE public.hokm_coin_requests OWNER TO hokm_owner;
ALTER TABLE public.hokm_coin_transfers OWNER TO hokm_owner;
ALTER TABLE public.hokm_fee_events OWNER TO hokm_owner;
ALTER TABLE public.hokm_game_event_payloads OWNER TO hokm_owner;
ALTER TABLE public.hokm_game_events OWNER TO hokm_owner;
ALTER TABLE public.hokm_league_chat_messages OWNER TO hokm_owner;
ALTER TABLE public.hokm_league_fixture_admin_actions OWNER TO hokm_owner;
ALTER TABLE public.hokm_league_fixture_hands OWNER TO hokm_owner;
ALTER TABLE public.hokm_league_fixtures OWNER TO hokm_owner;
ALTER TABLE public.hokm_league_prize_payouts OWNER TO hokm_owner;
ALTER TABLE public.hokm_league_seasons OWNER TO hokm_owner;
ALTER TABLE public.hokm_league_teams OWNER TO hokm_owner;
ALTER TABLE public.hokm_match_history OWNER TO hokm_owner;
ALTER TABLE public.hokm_match_players OWNER TO hokm_owner;
ALTER TABLE public.hokm_payout_events OWNER TO hokm_owner;
ALTER TABLE public.hokm_player_invites OWNER TO hokm_owner;
ALTER TABLE public.hokm_player_stats OWNER TO hokm_owner;
ALTER TABLE public.hokm_refund_events OWNER TO hokm_owner;
ALTER TABLE public.hokm_room_actions OWNER TO hokm_owner;
ALTER TABLE public.hokm_room_audit OWNER TO hokm_owner;
ALTER TABLE public.hokm_room_channels OWNER TO hokm_owner;
ALTER TABLE public.hokm_room_chest_ledger OWNER TO hokm_owner;
ALTER TABLE public.hokm_room_chests OWNER TO hokm_owner;
ALTER TABLE public.hokm_room_match_players OWNER TO hokm_owner;
ALTER TABLE public.hokm_room_matches OWNER TO hokm_owner;
ALTER TABLE public.hokm_room_members OWNER TO hokm_owner;
ALTER TABLE public.hokm_rooms OWNER TO hokm_owner;
ALTER TABLE public.hokm_runtime_store OWNER TO hokm_owner;
ALTER TABLE public.hokm_service_settings OWNER TO hokm_owner;
ALTER TABLE public.hokm_sessions OWNER TO hokm_owner;
ALTER TABLE public.hokm_theme_installs OWNER TO hokm_owner;
ALTER TABLE public.hokm_theme_releases OWNER TO hokm_owner;
ALTER TABLE public.hokm_user_follows OWNER TO hokm_owner;
ALTER TABLE public.hokm_users OWNER TO hokm_owner;
ALTER TABLE public.hokm_wallets OWNER TO hokm_owner;

ALTER FUNCTION public.hokm_apply_bot_ledger_batch(jsonb) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_apply_coin_delta(text,bigint,text,text,text) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_apply_game_event(text,text,bigint,text,text,integer) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_apply_payout_batch(jsonb) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_apply_refund_batch(jsonb) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_broadcast_room_action() OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_check_auth_rate_limit(text,text,integer,integer) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_claim_room_engine(text,text,integer) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_commit_room_state(text,text,bigint,jsonb,bigint[]) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_deposit_room_chest(text,text,text,text,bigint) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_ensure_room_channel(text,text,text) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_get_leaderboard(integer) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_league_admin_config(uuid,text,integer,integer,smallint,timestamp with time zone,integer,integer,bigint,text,boolean) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_league_admin_resolve_fixture(uuid,text,timestamp with time zone,uuid,text,text) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_league_fixture_mark_started(text) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_league_guard_roster() OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_league_payout_champion(uuid) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_league_record_result(text,text,integer,integer,integer,jsonb) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_league_register_team(text,text,text,text) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_league_room_join(text,text) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_league_start(uuid) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_league_start_due() OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_league_update_team(text,uuid,text,text) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_publish_theme_release(uuid,text) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_record_match(text,text,integer,jsonb,jsonb) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_record_room_match(text,text,smallint,jsonb,jsonb,jsonb) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_register_user(text,text,text,text) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_reject_orphan_room_action(text,text,bigint,text) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_reserve_game_fees(jsonb) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_resolve_coin_request(uuid,text,boolean,text) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_room_join(text,text,text,integer) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_room_leave(text,text) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_runtime_claim(text,integer) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_runtime_commit_room_action(text,text,bigint,jsonb,jsonb,jsonb) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_runtime_release(text) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_runtime_renew(text,integer) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_runtime_store_put(text,text,jsonb) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_runtime_takeover(text,integer) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_submit_room_action(text,text,text,text,jsonb) OWNER TO hokm_owner;
ALTER FUNCTION public.hokm_transfer_coins(text,text,text,bigint) OWNER TO hokm_owner;

-- The six identity sequences are internally owned by their identity columns;
-- PostgreSQL should carry their ownership with the owning table. Verify after
-- this step. No sequence privileges are granted to hokm_app.
REVOKE CREATE ON SCHEMA public FROM hokm_owner;
