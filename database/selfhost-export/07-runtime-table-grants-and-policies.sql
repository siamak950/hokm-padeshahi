-- Direct table privileges used by node-api/server.js.
-- Reviewed from the 22 db.from() targets on 2026-12-30.
-- Apply only after all application migrations have created these tables,
-- and after hokm_app exists. This is for a private VPS database/API only.
-- The app role is not a browser credential and must never be exposed to players.
-- RLS stays enabled; policies below allow only the private hokm_app role.
-- No wallet/ledger writes are granted directly: those remain RPC-only.
-- Identity columns use their table defaults; no direct sequence privileges are granted.

GRANT USAGE ON SCHEMA public TO hokm_app;

GRANT SELECT ON TABLE
  public.hokm_chat_messages,
  public.hokm_coin_ledger,
  public.hokm_coin_requests,
  public.hokm_league_chat_messages,
  public.hokm_league_fixture_admin_actions,
  public.hokm_league_fixtures,
  public.hokm_league_prize_payouts,
  public.hokm_league_seasons,
  public.hokm_league_teams,
  public.hokm_player_invites,
  public.hokm_player_stats,
  public.hokm_room_actions,
  public.hokm_room_chests,
  public.hokm_room_members,
  public.hokm_rooms,
  public.hokm_service_settings,
  public.hokm_sessions,
  public.hokm_theme_installs,
  public.hokm_theme_releases,
  public.hokm_user_follows,
  public.hokm_users,
  public.hokm_wallets
TO hokm_app;

GRANT INSERT ON TABLE
  public.hokm_chat_messages,
  public.hokm_coin_requests,
  public.hokm_league_chat_messages,
  public.hokm_league_seasons,
  public.hokm_player_invites,
  public.hokm_rooms,
  public.hokm_sessions,
  public.hokm_theme_installs,
  public.hokm_theme_releases,
  public.hokm_user_follows
TO hokm_app;

GRANT UPDATE ON TABLE
  public.hokm_league_fixtures,
  public.hokm_player_invites,
  public.hokm_rooms,
  public.hokm_theme_releases,
  public.hokm_users
TO hokm_app;

GRANT DELETE ON TABLE
  public.hokm_rooms,
  public.hokm_sessions,
  public.hokm_user_follows
TO hokm_app;

-- One role-scoped policy per API table; SQL table grants still bound allowed verbs.
CREATE POLICY hokm_app_api_access ON public.hokm_chat_messages FOR ALL TO hokm_app USING (true) WITH CHECK (true);
CREATE POLICY hokm_app_api_access ON public.hokm_coin_ledger FOR ALL TO hokm_app USING (true) WITH CHECK (true);
CREATE POLICY hokm_app_api_access ON public.hokm_coin_requests FOR ALL TO hokm_app USING (true) WITH CHECK (true);
CREATE POLICY hokm_app_api_access ON public.hokm_league_chat_messages FOR ALL TO hokm_app USING (true) WITH CHECK (true);
CREATE POLICY hokm_app_api_access ON public.hokm_league_fixture_admin_actions FOR ALL TO hokm_app USING (true) WITH CHECK (true);
CREATE POLICY hokm_app_api_access ON public.hokm_league_fixtures FOR ALL TO hokm_app USING (true) WITH CHECK (true);
CREATE POLICY hokm_app_api_access ON public.hokm_league_prize_payouts FOR ALL TO hokm_app USING (true) WITH CHECK (true);
CREATE POLICY hokm_app_api_access ON public.hokm_league_seasons FOR ALL TO hokm_app USING (true) WITH CHECK (true);
CREATE POLICY hokm_app_api_access ON public.hokm_league_teams FOR ALL TO hokm_app USING (true) WITH CHECK (true);
CREATE POLICY hokm_app_api_access ON public.hokm_player_invites FOR ALL TO hokm_app USING (true) WITH CHECK (true);
CREATE POLICY hokm_app_api_access ON public.hokm_player_stats FOR ALL TO hokm_app USING (true) WITH CHECK (true);
CREATE POLICY hokm_app_api_access ON public.hokm_room_actions FOR ALL TO hokm_app USING (true) WITH CHECK (true);
CREATE POLICY hokm_app_api_access ON public.hokm_room_chests FOR ALL TO hokm_app USING (true) WITH CHECK (true);
CREATE POLICY hokm_app_api_access ON public.hokm_room_members FOR ALL TO hokm_app USING (true) WITH CHECK (true);
CREATE POLICY hokm_app_api_access ON public.hokm_rooms FOR ALL TO hokm_app USING (true) WITH CHECK (true);
CREATE POLICY hokm_app_api_access ON public.hokm_service_settings FOR ALL TO hokm_app USING (true) WITH CHECK (true);
CREATE POLICY hokm_app_api_access ON public.hokm_sessions FOR ALL TO hokm_app USING (true) WITH CHECK (true);
CREATE POLICY hokm_app_api_access ON public.hokm_theme_installs FOR ALL TO hokm_app USING (true) WITH CHECK (true);
CREATE POLICY hokm_app_api_access ON public.hokm_theme_releases FOR ALL TO hokm_app USING (true) WITH CHECK (true);
CREATE POLICY hokm_app_api_access ON public.hokm_user_follows FOR ALL TO hokm_app USING (true) WITH CHECK (true);
CREATE POLICY hokm_app_api_access ON public.hokm_users FOR ALL TO hokm_app USING (true) WITH CHECK (true);
CREATE POLICY hokm_app_api_access ON public.hokm_wallets FOR ALL TO hokm_app USING (true) WITH CHECK (true);

-- Important exclusions:
-- * hokm_wallets and hokm_coin_ledger are SELECT-only for hokm_app.
-- * hokm_coin_requests is SELECT/INSERT only; approval/rejection is via RPC.
-- * hokm_theme_installs is SELECT/INSERT only (upsert uses ignoreDuplicates).
-- * No direct access to bot ledgers/seats, fee/payout/refund events, runtime
--   lease/store internals, room audit/chest ledgers, match history, or match rows.
