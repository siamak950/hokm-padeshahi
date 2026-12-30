-- Clean PostgreSQL 17 table baseline reconstructed from read-only catalog export.
-- The original export encoded table-body line breaks as literal backslash-n text;
-- this normalized file contains real SQL newlines and defers all foreign keys
-- until all referenced tables exist (including cyclic league relationships).
-- Includes three current-runtime tables recovered from checked-in migrations.
-- Install functions, triggers, roles, ownership and least-privilege grants separately.
-- Reconcile against docs/selfhost-migration-history-reconciliation.md.

CREATE TABLE public.hokm_auth_rate_limits (
scope text NOT NULL,
bucket_hash text NOT NULL,
window_started_at timestamp with time zone NOT NULL,
attempts integer NOT NULL,
updated_at timestamp with time zone DEFAULT now() NOT NULL,
CONSTRAINT hokm_auth_rate_limits_attempts_check CHECK (attempts > 0),
CONSTRAINT hokm_auth_rate_limits_pkey PRIMARY KEY (scope, bucket_hash)
);

CREATE TABLE public.hokm_bot_ledger (
event_id text NOT NULL,
bot_id text NOT NULL,
amount bigint NOT NULL,
balance_after bigint NOT NULL,
kind text NOT NULL,
reason text NOT NULL,
created_at timestamp with time zone DEFAULT now() NOT NULL,
CONSTRAINT hokm_bot_ledger_amount_check CHECK (amount <> 0),
CONSTRAINT hokm_bot_ledger_balance_after_check CHECK (balance_after >= 0),
CONSTRAINT hokm_bot_ledger_pkey PRIMARY KEY (event_id)
);

CREATE TABLE public.hokm_bot_seats (
id text NOT NULL,
display_name text NOT NULL,
coins bigint DEFAULT 1000 NOT NULL,
profile jsonb DEFAULT '{}'::jsonb NOT NULL,
updated_at timestamp with time zone DEFAULT now() NOT NULL,
CONSTRAINT hokm_bot_seats_pkey PRIMARY KEY (id)
);

CREATE TABLE public.hokm_chat_messages (
id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
room_code text,
user_id text,
message text NOT NULL,
created_at timestamp with time zone DEFAULT now() NOT NULL,
CONSTRAINT hokm_chat_messages_pkey PRIMARY KEY (id)
);

CREATE TABLE public.hokm_coin_ledger (
id text NOT NULL,
user_id text NOT NULL,
amount bigint NOT NULL,
balance_after bigint NOT NULL,
kind text NOT NULL,
reason text NOT NULL,
actor_id text,
created_at timestamp with time zone DEFAULT now() NOT NULL,
CONSTRAINT hokm_coin_ledger_pkey PRIMARY KEY (id)
);

CREATE TABLE public.hokm_coin_transfers (
transfer_id text NOT NULL,
sender_id text NOT NULL,
recipient_id text NOT NULL,
amount bigint NOT NULL,
created_at timestamp with time zone DEFAULT now() NOT NULL,
CONSTRAINT hokm_coin_transfers_amount_check CHECK (amount > 0 AND amount <= 100000000),
CONSTRAINT hokm_coin_transfers_check CHECK (sender_id <> recipient_id),
CONSTRAINT hokm_coin_transfers_pkey PRIMARY KEY (transfer_id),
CONSTRAINT hokm_coin_transfers_transfer_id_check CHECK (length(transfer_id) >= 12 AND length(transfer_id) <= 100)
);

CREATE TABLE public.hokm_fee_events (
event_id text NOT NULL,
user_id text NOT NULL,
amount bigint NOT NULL,
kind text NOT NULL,
created_at timestamp with time zone DEFAULT now() NOT NULL,
CONSTRAINT hokm_fee_events_amount_check CHECK (amount < 0 AND amount >= '-100000000'::integer),
CONSTRAINT hokm_fee_events_event_id_check CHECK (length(event_id) >= 12 AND length(event_id) <= 100),
CONSTRAINT hokm_fee_events_kind_check CHECK (kind = 'game_fee'::text),
CONSTRAINT hokm_fee_events_pkey PRIMARY KEY (event_id)
);

CREATE TABLE public.hokm_game_event_payloads (
event_id text NOT NULL,
user_id text NOT NULL,
amount bigint NOT NULL,
kind text NOT NULL,
reason text NOT NULL,
level_delta integer NOT NULL,
created_at timestamp with time zone DEFAULT now() NOT NULL,
CONSTRAINT hokm_game_event_payloads_level_delta_check CHECK (level_delta >= 0 AND level_delta <= 10),
CONSTRAINT hokm_game_event_payloads_pkey PRIMARY KEY (event_id)
);

CREATE TABLE public.hokm_game_events (
event_id text NOT NULL,
user_id text NOT NULL,
event_kind text NOT NULL,
created_at timestamp with time zone DEFAULT now() NOT NULL,
CONSTRAINT hokm_game_events_pkey PRIMARY KEY (event_id)
);

CREATE TABLE public.hokm_league_chat_messages (
id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
season_id uuid NOT NULL,
user_id text NOT NULL,
message text NOT NULL,
created_at timestamp with time zone DEFAULT now() NOT NULL,
CONSTRAINT hokm_league_chat_messages_message_check CHECK (length(message) >= 1 AND length(message) <= 500),
CONSTRAINT hokm_league_chat_messages_pkey PRIMARY KEY (id)
);

CREATE TABLE public.hokm_league_fixture_admin_actions (
id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
fixture_id uuid NOT NULL,
season_id uuid NOT NULL,
admin_user_id text NOT NULL,
action text NOT NULL,
forfeiting_team_id uuid,
old_scheduled_at timestamp with time zone,
new_scheduled_at timestamp with time zone,
reason text DEFAULT ''::text NOT NULL,
created_at timestamp with time zone DEFAULT now() NOT NULL,
CONSTRAINT hokm_league_fixture_admin_actions_action_check CHECK (action = ANY (ARRAY['reschedule'::text, 'forfeit'::text])),
CONSTRAINT hokm_league_fixture_admin_actions_pkey PRIMARY KEY (id)
);

CREATE TABLE public.hokm_league_fixture_hands (
match_id text NOT NULL,
fixture_id uuid NOT NULL,
winner_team smallint NOT NULL,
team0_score integer DEFAULT 0 NOT NULL,
team1_score integer DEFAULT 0 NOT NULL,
result jsonb DEFAULT '{}'::jsonb NOT NULL,
created_at timestamp with time zone DEFAULT now() NOT NULL,
CONSTRAINT hokm_league_fixture_hands_match_id_check CHECK (length(match_id) >= 8 AND length(match_id) <= 80),
CONSTRAINT hokm_league_fixture_hands_pkey PRIMARY KEY (match_id),
CONSTRAINT hokm_league_fixture_hands_team0_score_check CHECK (team0_score >= 0),
CONSTRAINT hokm_league_fixture_hands_team1_score_check CHECK (team1_score >= 0),
CONSTRAINT hokm_league_fixture_hands_winner_team_check CHECK (winner_team = ANY (ARRAY[0, 1]))
);

CREATE TABLE public.hokm_league_fixtures (
id uuid DEFAULT gen_random_uuid() NOT NULL,
season_id uuid NOT NULL,
round_no integer NOT NULL,
leg smallint NOT NULL,
home_team uuid NOT NULL,
away_team uuid NOT NULL,
status text DEFAULT 'scheduled'::text NOT NULL,
room_code text,
home_score integer,
away_score integer,
scheduled_at timestamp with time zone,
finished_at timestamp with time zone,
team0_id uuid,
team1_id uuid,
match_id text,
hands_required smallint DEFAULT 3 NOT NULL,
hands_played smallint DEFAULT 0 NOT NULL,
team0_hands_won smallint DEFAULT 0 NOT NULL,
team1_hands_won smallint DEFAULT 0 NOT NULL,
started_at timestamp with time zone,
CONSTRAINT hokm_league_fixtures_check CHECK (home_team <> away_team),
CONSTRAINT hokm_league_fixtures_hands_played_check CHECK (hands_played >= 0 AND hands_played <= hands_required),
CONSTRAINT hokm_league_fixtures_hands_required_check CHECK (hands_required >= 1 AND hands_required <= 9 AND (hands_required::integer % 2) = 1),
CONSTRAINT hokm_league_fixtures_leg_check CHECK (leg = ANY (ARRAY[1, 2])),
CONSTRAINT hokm_league_fixtures_match_id_key UNIQUE (match_id),
CONSTRAINT hokm_league_fixtures_pkey PRIMARY KEY (id),
CONSTRAINT hokm_league_fixtures_round_no_check CHECK (round_no >= 1 AND round_no <= 126),
CONSTRAINT hokm_league_fixtures_season_id_round_no_home_team_away_team_key UNIQUE (season_id, round_no, home_team, away_team),
CONSTRAINT hokm_league_fixtures_status_check CHECK (status = ANY (ARRAY['scheduled'::text, 'playing'::text, 'finished'::text, 'postponed'::text]))
);

CREATE TABLE public.hokm_league_prize_payouts (
season_id uuid NOT NULL,
user_id text NOT NULL,
amount bigint NOT NULL,
created_at timestamp with time zone DEFAULT now() NOT NULL,
CONSTRAINT hokm_league_prize_payouts_amount_check CHECK (amount > 0),
CONSTRAINT hokm_league_prize_payouts_pkey PRIMARY KEY (season_id, user_id)
);

CREATE TABLE public.hokm_league_seasons (
id uuid DEFAULT gen_random_uuid() NOT NULL,
name text DEFAULT 'لیگ حکم'::text NOT NULL,
status text DEFAULT 'registration'::text NOT NULL,
max_teams integer DEFAULT 20 NOT NULL,
created_at timestamp with time zone DEFAULT now() NOT NULL,
started_at timestamp with time zone,
completed_at timestamp with time zone,
min_teams integer DEFAULT 2 NOT NULL,
hands_per_match smallint DEFAULT 3 NOT NULL,
registration_deadline timestamp with time zone,
duration_hours integer DEFAULT 168 NOT NULL,
match_interval_minutes integer DEFAULT 15 NOT NULL,
entry_fee_per_team bigint DEFAULT 0 NOT NULL,
prize_pool bigint DEFAULT 0 NOT NULL,
auto_start boolean DEFAULT true NOT NULL,
format text DEFAULT 'double_round_robin'::text NOT NULL,
champion_team_id uuid,
payout_completed_at timestamp with time zone,
ends_at timestamp with time zone,
CONSTRAINT hokm_league_seasons_duration_check CHECK (duration_hours >= 1 AND duration_hours <= 720),
CONSTRAINT hokm_league_seasons_entry_fee_check CHECK (entry_fee_per_team >= 0 AND entry_fee_per_team <= 10000000),
CONSTRAINT hokm_league_seasons_format_check CHECK (format = ANY (ARRAY['single_round_robin'::text, 'double_round_robin'::text])),
CONSTRAINT hokm_league_seasons_hands_check CHECK (hands_per_match >= 1 AND hands_per_match <= 9 AND (hands_per_match::integer % 2) = 1),
CONSTRAINT hokm_league_seasons_interval_check CHECK (match_interval_minutes >= 1 AND match_interval_minutes <= 1440),
CONSTRAINT hokm_league_seasons_max_teams_check CHECK (max_teams >= 2 AND max_teams <= 64),
CONSTRAINT hokm_league_seasons_min_teams_check CHECK (min_teams >= 2 AND min_teams <= max_teams),
CONSTRAINT hokm_league_seasons_pkey PRIMARY KEY (id),
CONSTRAINT hokm_league_seasons_prize_pool_check CHECK (prize_pool >= 0),
CONSTRAINT hokm_league_seasons_status_check CHECK (status = ANY (ARRAY['registration'::text, 'active'::text, 'completed'::text]))
);

CREATE TABLE public.hokm_league_teams (
id uuid DEFAULT gen_random_uuid() NOT NULL,
season_id uuid NOT NULL,
captain_id text NOT NULL,
partner_id text NOT NULL,
team_name text NOT NULL,
logo_url text,
played integer DEFAULT 0 NOT NULL,
wins integer DEFAULT 0 NOT NULL,
draws integer DEFAULT 0 NOT NULL,
losses integer DEFAULT 0 NOT NULL,
goals_for integer DEFAULT 0 NOT NULL,
goals_against integer DEFAULT 0 NOT NULL,
points integer DEFAULT 0 NOT NULL,
created_at timestamp with time zone DEFAULT now() NOT NULL,
updated_at timestamp with time zone DEFAULT now() NOT NULL,
ready boolean DEFAULT true NOT NULL,
entry_paid boolean DEFAULT false NOT NULL,
CONSTRAINT hokm_league_teams_check CHECK (captain_id <> partner_id),
CONSTRAINT hokm_league_teams_pkey PRIMARY KEY (id),
CONSTRAINT hokm_league_teams_season_id_captain_id_key UNIQUE (season_id, captain_id),
CONSTRAINT hokm_league_teams_season_id_partner_id_key UNIQUE (season_id, partner_id),
CONSTRAINT hokm_league_teams_team_name_check CHECK (length(team_name) >= 2 AND length(team_name) <= 32)
);

CREATE TABLE public.hokm_match_history (
id text NOT NULL,
room_code text,
winner_team integer,
result jsonb DEFAULT '{}'::jsonb NOT NULL,
created_at timestamp with time zone DEFAULT now() NOT NULL,
ended_at timestamp with time zone,
CONSTRAINT hokm_match_history_pkey PRIMARY KEY (id)
);

CREATE TABLE public.hokm_match_players (
match_id text NOT NULL,
user_id text,
seat integer NOT NULL,
team integer NOT NULL,
score integer DEFAULT 0 NOT NULL,
is_bot boolean DEFAULT false NOT NULL,
CONSTRAINT hokm_match_players_pkey PRIMARY KEY (match_id, seat)
);

CREATE TABLE public.hokm_payout_events (
event_id text NOT NULL,
user_id text NOT NULL,
amount bigint NOT NULL,
kind text NOT NULL,
created_at timestamp with time zone DEFAULT now() NOT NULL,
CONSTRAINT hokm_payout_events_amount_check CHECK (amount > 0 AND amount <= 100000000),
CONSTRAINT hokm_payout_events_event_id_check CHECK (length(event_id) >= 12 AND length(event_id) <= 100),
CONSTRAINT hokm_payout_events_kind_check CHECK (kind = 'game_prize'::text),
CONSTRAINT hokm_payout_events_pkey PRIMARY KEY (event_id)
);

CREATE TABLE public.hokm_player_invites (
id uuid DEFAULT gen_random_uuid() NOT NULL,
sender_id text NOT NULL,
recipient_id text NOT NULL,
room_code text,
status text DEFAULT 'pending'::text NOT NULL,
created_at timestamp with time zone DEFAULT now() NOT NULL,
responded_at timestamp with time zone,
expires_at timestamp with time zone DEFAULT (now() + '24:00:00'::interval) NOT NULL,
CONSTRAINT hokm_player_invites_check CHECK (sender_id <> recipient_id),
CONSTRAINT hokm_player_invites_pkey PRIMARY KEY (id),
CONSTRAINT hokm_player_invites_status_check CHECK (status = ANY (ARRAY['pending'::text, 'accepted'::text, 'declined'::text, 'expired'::text]))
);

CREATE TABLE public.hokm_player_stats (
user_id text NOT NULL,
matches_played bigint DEFAULT 0 NOT NULL,
wins bigint DEFAULT 0 NOT NULL,
losses bigint DEFAULT 0 NOT NULL,
total_score bigint DEFAULT 0 NOT NULL,
kot_wins bigint DEFAULT 0 NOT NULL,
updated_at timestamp with time zone DEFAULT now() NOT NULL,
CONSTRAINT hokm_player_stats_nonnegative CHECK (matches_played >= 0 AND wins >= 0 AND losses >= 0 AND total_score >= 0 AND kot_wins >= 0),
CONSTRAINT hokm_player_stats_pkey PRIMARY KEY (user_id)
);

CREATE TABLE public.hokm_refund_events (
event_id text NOT NULL,
user_id text NOT NULL,
amount bigint NOT NULL,
kind text NOT NULL,
created_at timestamp with time zone DEFAULT now() NOT NULL,
CONSTRAINT hokm_refund_events_amount_check CHECK (amount > 0 AND amount <= 100000000),
CONSTRAINT hokm_refund_events_event_id_check CHECK (length(event_id) >= 12 AND length(event_id) <= 100),
CONSTRAINT hokm_refund_events_kind_check CHECK (kind = 'game_refund'::text),
CONSTRAINT hokm_refund_events_pkey PRIMARY KEY (event_id)
);

CREATE TABLE public.hokm_room_actions (
id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
room_code text NOT NULL,
user_id text NOT NULL,
action_id text NOT NULL,
action_type text NOT NULL,
payload jsonb DEFAULT '{}'::jsonb NOT NULL,
created_at timestamp with time zone DEFAULT now() NOT NULL,
processed_at timestamp with time zone,
result jsonb,
state_version bigint,
CONSTRAINT hokm_room_actions_pkey PRIMARY KEY (id),
CONSTRAINT hokm_room_actions_room_code_user_id_action_id_key UNIQUE (room_code, user_id, action_id)
);

CREATE TABLE public.hokm_room_audit (
id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
room_code text NOT NULL,
actor_id text NOT NULL,
action text NOT NULL,
target_user_id text,
payload jsonb DEFAULT '{}'::jsonb NOT NULL,
created_at timestamp with time zone DEFAULT now() NOT NULL,
CONSTRAINT hokm_room_audit_action_check CHECK (length(action) >= 2 AND length(action) <= 40),
CONSTRAINT hokm_room_audit_pkey PRIMARY KEY (id)
);

CREATE TABLE public.hokm_room_channels (
room_code text NOT NULL,
channel_key text NOT NULL,
created_at timestamp with time zone DEFAULT now() NOT NULL,
CONSTRAINT hokm_room_channels_channel_key_check CHECK (channel_key ~ '^[a-f0-9]{64}$'::text),
CONSTRAINT hokm_room_channels_pkey PRIMARY KEY (room_code)
);

CREATE TABLE public.hokm_room_chest_ledger (
event_id text NOT NULL,
room_code text NOT NULL,
actor_id text NOT NULL,
amount bigint NOT NULL,
balance_after bigint NOT NULL,
kind text NOT NULL,
created_at timestamp with time zone DEFAULT now() NOT NULL,
CONSTRAINT hokm_room_chest_ledger_amount_check CHECK (amount > 0 AND amount <= 100000000),
CONSTRAINT hokm_room_chest_ledger_balance_after_check CHECK (balance_after >= 0),
CONSTRAINT hokm_room_chest_ledger_event_id_check CHECK (length(event_id) >= 12 AND length(event_id) <= 100),
CONSTRAINT hokm_room_chest_ledger_kind_check CHECK (kind = 'deposit'::text),
CONSTRAINT hokm_room_chest_ledger_pkey PRIMARY KEY (event_id)
);

CREATE TABLE public.hokm_room_chests (
room_code text NOT NULL,
owner_id text NOT NULL,
balance bigint DEFAULT 0 NOT NULL,
updated_at timestamp with time zone DEFAULT now() NOT NULL,
CONSTRAINT hokm_room_chests_balance_check CHECK (balance >= 0),
CONSTRAINT hokm_room_chests_pkey PRIMARY KEY (room_code)
);

CREATE TABLE public.hokm_room_match_players (
match_id text NOT NULL,
user_id text,
username_snapshot text NOT NULL,
seat smallint NOT NULL,
team smallint NOT NULL,
outcome text NOT NULL,
score integer DEFAULT 0 NOT NULL,
coins_received bigint DEFAULT 0 NOT NULL,
coins_sent bigint DEFAULT 0 NOT NULL,
CONSTRAINT hokm_room_match_players_outcome_check CHECK (outcome = ANY (ARRAY['winner'::text, 'loser'::text, 'draw'::text, 'aborted'::text])),
CONSTRAINT hokm_room_match_players_pkey PRIMARY KEY (match_id, seat),
CONSTRAINT hokm_room_match_players_seat_check CHECK (seat >= 0 AND seat <= 3),
CONSTRAINT hokm_room_match_players_team_check CHECK (team = ANY (ARRAY[0, 1]))
);

CREATE TABLE public.hokm_room_matches (
id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
match_id text NOT NULL,
room_code text NOT NULL,
started_at timestamp with time zone DEFAULT now() NOT NULL,
finished_at timestamp with time zone,
status text DEFAULT 'finished'::text NOT NULL,
winner_team smallint,
result jsonb DEFAULT '{}'::jsonb NOT NULL,
participants jsonb DEFAULT '[]'::jsonb NOT NULL,
coin_transfers jsonb DEFAULT '[]'::jsonb NOT NULL,
total_coins_moved bigint DEFAULT 0 NOT NULL,
created_at timestamp with time zone DEFAULT now() NOT NULL,
CONSTRAINT hokm_room_matches_match_id_key UNIQUE (match_id),
CONSTRAINT hokm_room_matches_pkey PRIMARY KEY (id),
CONSTRAINT hokm_room_matches_status_check CHECK (status = ANY (ARRAY['running'::text, 'finished'::text, 'aborted'::text])),
CONSTRAINT hokm_room_matches_total_coins_moved_check CHECK (total_coins_moved >= 0),
CONSTRAINT hokm_room_matches_winner_team_check CHECK (winner_team = ANY (ARRAY[0, 1]))
);

CREATE TABLE public.hokm_room_members (
room_code text NOT NULL,
user_id text NOT NULL,
seat integer,
member_type text DEFAULT 'player'::text NOT NULL,
joined_at timestamp with time zone DEFAULT now() NOT NULL,
last_seen timestamp with time zone DEFAULT now() NOT NULL,
is_ready boolean DEFAULT false NOT NULL,
invited_by text,
updated_at timestamp with time zone DEFAULT now() NOT NULL,
CONSTRAINT hokm_room_members_member_type_check CHECK (member_type = ANY (ARRAY['player'::text, 'spectator'::text, 'host'::text])),
CONSTRAINT hokm_room_members_pkey PRIMARY KEY (room_code, user_id),
CONSTRAINT hokm_room_members_room_code_seat_key UNIQUE (room_code, seat),
CONSTRAINT hokm_room_members_seat_check CHECK (seat IS NULL OR seat >= 0 AND seat <= 3)
);

CREATE TABLE public.hokm_rooms (
code text NOT NULL,
owner_id text,
title text NOT NULL,
rules jsonb DEFAULT '{}'::jsonb NOT NULL,
is_open boolean DEFAULT true NOT NULL,
is_private boolean DEFAULT false NOT NULL,
state jsonb DEFAULT '{}'::jsonb NOT NULL,
updated_at timestamp with time zone DEFAULT now() NOT NULL,
cover_url text,
state_version bigint DEFAULT 0 NOT NULL,
engine_owner text,
engine_lease_until timestamp with time zone,
CONSTRAINT hokm_rooms_pkey PRIMARY KEY (code)
);

CREATE TABLE public.hokm_runtime_store (
singleton boolean DEFAULT true NOT NULL,
runtime_data jsonb DEFAULT '{}'::jsonb NOT NULL,
owner_token text,
lease_until timestamp with time zone,
revision bigint DEFAULT 0 NOT NULL,
updated_at timestamp with time zone DEFAULT now() NOT NULL,
CONSTRAINT hokm_runtime_store_pkey PRIMARY KEY (singleton),
CONSTRAINT hokm_runtime_store_singleton_check CHECK (singleton)
);

CREATE TABLE public.hokm_service_settings (
key text NOT NULL,
value jsonb DEFAULT '{}'::jsonb NOT NULL,
updated_at timestamp with time zone DEFAULT now() NOT NULL,
CONSTRAINT hokm_service_settings_pkey PRIMARY KEY (key)
);

CREATE TABLE public.hokm_sessions (
token_hash text NOT NULL,
user_id text NOT NULL,
expires_at bigint NOT NULL,
created_at timestamp with time zone DEFAULT now() NOT NULL,
CONSTRAINT hokm_sessions_pkey PRIMARY KEY (token_hash)
);

CREATE TABLE public.hokm_user_follows (
follower_id text NOT NULL,
following_id text NOT NULL,
created_at timestamp with time zone DEFAULT now() NOT NULL,
CONSTRAINT hokm_no_self_follow CHECK (follower_id <> following_id),
CONSTRAINT hokm_user_follows_pkey PRIMARY KEY (follower_id, following_id)
);

CREATE TABLE public.hokm_users (
id text NOT NULL,
username text NOT NULL,
display_name text NOT NULL,
password_hash text NOT NULL,
role text DEFAULT 'user'::text NOT NULL,
level integer DEFAULT 1 NOT NULL,
banned boolean DEFAULT false NOT NULL,
created_at timestamp with time zone DEFAULT now() NOT NULL,
profile jsonb DEFAULT '{}'::jsonb NOT NULL,
avatar_url text,
CONSTRAINT hokm_users_pkey PRIMARY KEY (id),
CONSTRAINT hokm_users_role_check CHECK (role = ANY (ARRAY['user'::text, 'admin'::text])),
CONSTRAINT hokm_users_username_key UNIQUE (username)
);

CREATE TABLE public.hokm_wallets (
user_id text NOT NULL,
balance bigint DEFAULT 1000 NOT NULL,
updated_at timestamp with time zone DEFAULT now() NOT NULL,
CONSTRAINT hokm_wallets_balance_check CHECK (balance >= 0),
CONSTRAINT hokm_wallets_pkey PRIMARY KEY (user_id)
);

CREATE TABLE public.hokm_coin_requests (
id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
user_id text NOT NULL,
request_type text NOT NULL CHECK (request_type IN ('free','purchase')),
amount bigint NOT NULL CHECK (amount BETWEEN 1 AND 100000000),
receipt_data text,
status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
admin_user_id text,
admin_reason text,
ledger_balance_after bigint,
created_at timestamptz NOT NULL DEFAULT now(),
resolved_at timestamptz,
CONSTRAINT hokm_coin_requests_check CHECK ((request_type='purchase' AND receipt_data IS NOT NULL) OR (request_type='free' AND receipt_data IS NULL))
);

CREATE TABLE public.hokm_theme_releases (
id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
version bigint NOT NULL UNIQUE CHECK (version BETWEEN 1 AND 9223372036854775807),
title text NOT NULL CHECK (length(title) BETWEEN 1 AND 100),
notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
css text NOT NULL DEFAULT '' CHECK (length(css) <= 40000),
ui jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(ui)='object'),
status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','paused','archived')),
created_by text NOT NULL,
created_at timestamptz NOT NULL DEFAULT now(),
published_at timestamptz,
target text NOT NULL DEFAULT 'both' CHECK (target IN ('players','vps','both'))
);

CREATE TABLE public.hokm_theme_installs (
user_id text NOT NULL,
version bigint NOT NULL,
installed_at timestamptz NOT NULL DEFAULT now(),
CONSTRAINT hokm_theme_installs_pkey PRIMARY KEY (user_id,version)
);

-- Required singleton row: runtime lease RPCs update this row and otherwise
-- could report a claimed lease without persisting an owner token.
INSERT INTO public.hokm_runtime_store(singleton) VALUES (true)
ON CONFLICT (singleton) DO NOTHING;

-- Add all foreign keys after all 40 tables exist.
ALTER TABLE public.hokm_bot_ledger ADD CONSTRAINT hokm_bot_ledger_bot_id_fkey FOREIGN KEY (bot_id) REFERENCES hokm_bot_seats(id) ON DELETE RESTRICT;
ALTER TABLE public.hokm_chat_messages ADD CONSTRAINT hokm_chat_messages_user_id_fkey FOREIGN KEY (user_id) REFERENCES hokm_users(id);
ALTER TABLE public.hokm_coin_ledger ADD CONSTRAINT hokm_coin_ledger_user_id_fkey FOREIGN KEY (user_id) REFERENCES hokm_users(id);
ALTER TABLE public.hokm_game_events ADD CONSTRAINT hokm_game_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES hokm_users(id);
ALTER TABLE public.hokm_league_chat_messages ADD CONSTRAINT hokm_league_chat_messages_season_id_fkey FOREIGN KEY (season_id) REFERENCES hokm_league_seasons(id) ON DELETE CASCADE;
ALTER TABLE public.hokm_league_chat_messages ADD CONSTRAINT hokm_league_chat_messages_user_id_fkey FOREIGN KEY (user_id) REFERENCES hokm_users(id);
ALTER TABLE public.hokm_league_fixture_admin_actions ADD CONSTRAINT hokm_league_fixture_admin_actions_admin_user_id_fkey FOREIGN KEY (admin_user_id) REFERENCES hokm_users(id);
ALTER TABLE public.hokm_league_fixture_admin_actions ADD CONSTRAINT hokm_league_fixture_admin_actions_fixture_id_fkey FOREIGN KEY (fixture_id) REFERENCES hokm_league_fixtures(id);
ALTER TABLE public.hokm_league_fixture_admin_actions ADD CONSTRAINT hokm_league_fixture_admin_actions_forfeiting_team_id_fkey FOREIGN KEY (forfeiting_team_id) REFERENCES hokm_league_teams(id);
ALTER TABLE public.hokm_league_fixture_admin_actions ADD CONSTRAINT hokm_league_fixture_admin_actions_season_id_fkey FOREIGN KEY (season_id) REFERENCES hokm_league_seasons(id);
ALTER TABLE public.hokm_league_fixture_hands ADD CONSTRAINT hokm_league_fixture_hands_fixture_id_fkey FOREIGN KEY (fixture_id) REFERENCES hokm_league_fixtures(id) ON DELETE CASCADE;
ALTER TABLE public.hokm_league_fixtures ADD CONSTRAINT hokm_league_fixtures_away_team_fkey FOREIGN KEY (away_team) REFERENCES hokm_league_teams(id);
ALTER TABLE public.hokm_league_fixtures ADD CONSTRAINT hokm_league_fixtures_home_team_fkey FOREIGN KEY (home_team) REFERENCES hokm_league_teams(id);
ALTER TABLE public.hokm_league_fixtures ADD CONSTRAINT hokm_league_fixtures_season_id_fkey FOREIGN KEY (season_id) REFERENCES hokm_league_seasons(id) ON DELETE CASCADE;
ALTER TABLE public.hokm_league_fixtures ADD CONSTRAINT hokm_league_fixtures_team0_id_fkey FOREIGN KEY (team0_id) REFERENCES hokm_league_teams(id);
ALTER TABLE public.hokm_league_fixtures ADD CONSTRAINT hokm_league_fixtures_team1_id_fkey FOREIGN KEY (team1_id) REFERENCES hokm_league_teams(id);
ALTER TABLE public.hokm_league_prize_payouts ADD CONSTRAINT hokm_league_prize_payouts_season_id_fkey FOREIGN KEY (season_id) REFERENCES hokm_league_seasons(id) ON DELETE CASCADE;
ALTER TABLE public.hokm_league_prize_payouts ADD CONSTRAINT hokm_league_prize_payouts_user_id_fkey FOREIGN KEY (user_id) REFERENCES hokm_users(id);
ALTER TABLE public.hokm_league_seasons ADD CONSTRAINT hokm_league_seasons_champion_team_id_fkey FOREIGN KEY (champion_team_id) REFERENCES hokm_league_teams(id);
ALTER TABLE public.hokm_league_teams ADD CONSTRAINT hokm_league_teams_captain_id_fkey FOREIGN KEY (captain_id) REFERENCES hokm_users(id);
ALTER TABLE public.hokm_league_teams ADD CONSTRAINT hokm_league_teams_partner_id_fkey FOREIGN KEY (partner_id) REFERENCES hokm_users(id);
ALTER TABLE public.hokm_league_teams ADD CONSTRAINT hokm_league_teams_season_id_fkey FOREIGN KEY (season_id) REFERENCES hokm_league_seasons(id) ON DELETE CASCADE;
ALTER TABLE public.hokm_match_players ADD CONSTRAINT hokm_match_players_match_id_fkey FOREIGN KEY (match_id) REFERENCES hokm_match_history(id) ON DELETE CASCADE;
ALTER TABLE public.hokm_match_players ADD CONSTRAINT hokm_match_players_user_id_fkey FOREIGN KEY (user_id) REFERENCES hokm_users(id);
ALTER TABLE public.hokm_player_invites ADD CONSTRAINT hokm_player_invites_recipient_id_fkey FOREIGN KEY (recipient_id) REFERENCES hokm_users(id) ON DELETE CASCADE;
ALTER TABLE public.hokm_player_invites ADD CONSTRAINT hokm_player_invites_sender_id_fkey FOREIGN KEY (sender_id) REFERENCES hokm_users(id) ON DELETE CASCADE;
ALTER TABLE public.hokm_player_stats ADD CONSTRAINT hokm_player_stats_user_id_fkey FOREIGN KEY (user_id) REFERENCES hokm_users(id) ON DELETE CASCADE;
ALTER TABLE public.hokm_room_actions ADD CONSTRAINT hokm_room_actions_room_code_fkey FOREIGN KEY (room_code) REFERENCES hokm_rooms(code) ON DELETE CASCADE;
ALTER TABLE public.hokm_room_actions ADD CONSTRAINT hokm_room_actions_user_id_fkey FOREIGN KEY (user_id) REFERENCES hokm_users(id) ON DELETE CASCADE;
ALTER TABLE public.hokm_room_audit ADD CONSTRAINT hokm_room_audit_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES hokm_users(id);
ALTER TABLE public.hokm_room_audit ADD CONSTRAINT hokm_room_audit_room_code_fkey FOREIGN KEY (room_code) REFERENCES hokm_rooms(code) ON DELETE CASCADE;
ALTER TABLE public.hokm_room_audit ADD CONSTRAINT hokm_room_audit_target_user_id_fkey FOREIGN KEY (target_user_id) REFERENCES hokm_users(id);
ALTER TABLE public.hokm_room_channels ADD CONSTRAINT hokm_room_channels_room_code_fkey FOREIGN KEY (room_code) REFERENCES hokm_rooms(code) ON DELETE CASCADE;
ALTER TABLE public.hokm_room_chest_ledger ADD CONSTRAINT hokm_room_chest_ledger_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES hokm_users(id) ON DELETE RESTRICT;
ALTER TABLE public.hokm_room_chest_ledger ADD CONSTRAINT hokm_room_chest_ledger_room_code_fkey FOREIGN KEY (room_code) REFERENCES hokm_room_chests(room_code) ON DELETE RESTRICT;
ALTER TABLE public.hokm_room_chests ADD CONSTRAINT hokm_room_chests_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES hokm_users(id) ON DELETE RESTRICT;
ALTER TABLE public.hokm_room_match_players ADD CONSTRAINT hokm_room_match_players_match_id_fkey FOREIGN KEY (match_id) REFERENCES hokm_room_matches(match_id) ON DELETE CASCADE;
ALTER TABLE public.hokm_room_match_players ADD CONSTRAINT hokm_room_match_players_user_id_fkey FOREIGN KEY (user_id) REFERENCES hokm_users(id) ON DELETE SET NULL;
ALTER TABLE public.hokm_room_matches ADD CONSTRAINT hokm_room_matches_room_code_fkey FOREIGN KEY (room_code) REFERENCES hokm_rooms(code) ON DELETE CASCADE;
ALTER TABLE public.hokm_room_members ADD CONSTRAINT hokm_room_members_invited_by_fkey FOREIGN KEY (invited_by) REFERENCES hokm_users(id) ON DELETE SET NULL;
ALTER TABLE public.hokm_room_members ADD CONSTRAINT hokm_room_members_room_code_fkey FOREIGN KEY (room_code) REFERENCES hokm_rooms(code) ON DELETE CASCADE;
ALTER TABLE public.hokm_room_members ADD CONSTRAINT hokm_room_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES hokm_users(id) ON DELETE CASCADE;
ALTER TABLE public.hokm_rooms ADD CONSTRAINT hokm_rooms_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES hokm_users(id);
ALTER TABLE public.hokm_sessions ADD CONSTRAINT hokm_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES hokm_users(id) ON DELETE CASCADE;
ALTER TABLE public.hokm_user_follows ADD CONSTRAINT hokm_user_follows_follower_id_fkey FOREIGN KEY (follower_id) REFERENCES hokm_users(id) ON DELETE CASCADE;
ALTER TABLE public.hokm_user_follows ADD CONSTRAINT hokm_user_follows_following_id_fkey FOREIGN KEY (following_id) REFERENCES hokm_users(id) ON DELETE CASCADE;
ALTER TABLE public.hokm_wallets ADD CONSTRAINT hokm_wallets_user_id_fkey FOREIGN KEY (user_id) REFERENCES hokm_users(id) ON DELETE CASCADE;
ALTER TABLE public.hokm_coin_requests ADD CONSTRAINT hokm_coin_requests_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.hokm_users(id) ON DELETE RESTRICT;
ALTER TABLE public.hokm_coin_requests ADD CONSTRAINT hokm_coin_requests_admin_user_id_fkey FOREIGN KEY (admin_user_id) REFERENCES public.hokm_users(id) ON DELETE RESTRICT;
ALTER TABLE public.hokm_theme_releases ADD CONSTRAINT hokm_theme_releases_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.hokm_users(id) ON DELETE RESTRICT;
ALTER TABLE public.hokm_theme_installs ADD CONSTRAINT hokm_theme_installs_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.hokm_users(id) ON DELETE CASCADE;

-- Non-constraint indexes from the live catalog snapshot.
CREATE INDEX hokm_auth_rate_limits_updated_idx ON public.hokm_auth_rate_limits USING btree (updated_at);
CREATE INDEX hokm_bot_ledger_bot_created_idx ON public.hokm_bot_ledger USING btree (bot_id, created_at DESC);
CREATE INDEX hokm_chat_messages_user_id_idx ON public.hokm_chat_messages USING btree (user_id);
CREATE INDEX hokm_ledger_user_time ON public.hokm_coin_ledger USING btree (user_id, created_at DESC);
CREATE INDEX hokm_game_events_user_id_idx ON public.hokm_game_events USING btree (user_id);
CREATE INDEX hokm_league_chat_recent_idx ON public.hokm_league_chat_messages USING btree (season_id, id DESC);
CREATE INDEX hokm_league_fixture_admin_actions_fixture_idx ON public.hokm_league_fixture_admin_actions USING btree (fixture_id, created_at DESC);
CREATE INDEX hokm_league_fixture_hands_fixture_idx ON public.hokm_league_fixture_hands USING btree (fixture_id, created_at);
CREATE UNIQUE INDEX hokm_league_fixtures_room_code_key ON public.hokm_league_fixtures USING btree (room_code) WHERE (room_code IS NOT NULL);
CREATE INDEX hokm_league_fixtures_season_round ON public.hokm_league_fixtures USING btree (season_id, round_no, status);
CREATE UNIQUE INDEX hokm_one_open_league_season ON public.hokm_league_seasons USING btree (status) WHERE (status = ANY (ARRAY['registration'::text, 'active'::text]));
CREATE UNIQUE INDEX hokm_league_unique_player_per_season ON public.hokm_league_teams USING btree (season_id, LEAST(captain_id, partner_id), GREATEST(captain_id, partner_id));
CREATE INDEX hokm_match_players_user_id_idx ON public.hokm_match_players USING btree (user_id);
CREATE UNIQUE INDEX hokm_player_invites_pending_unique ON public.hokm_player_invites USING btree (sender_id, recipient_id, COALESCE(room_code, ''::text)) WHERE (status = 'pending'::text);
CREATE INDEX hokm_player_invites_recipient_idx ON public.hokm_player_invites USING btree (recipient_id, status, created_at DESC);
CREATE INDEX hokm_room_actions_pending_idx ON public.hokm_room_actions USING btree (room_code, id) WHERE (processed_at IS NULL);
CREATE INDEX hokm_room_actions_room_created_idx ON public.hokm_room_actions USING btree (room_code, created_at DESC);
CREATE INDEX hokm_room_actions_user_id_idx ON public.hokm_room_actions USING btree (user_id);
CREATE INDEX hokm_room_audit_actor_id_idx ON public.hokm_room_audit USING btree (actor_id);
CREATE INDEX hokm_room_audit_room_code_idx ON public.hokm_room_audit USING btree (room_code);
CREATE INDEX hokm_room_audit_target_user_id_idx ON public.hokm_room_audit USING btree (target_user_id);
CREATE INDEX hokm_room_chest_ledger_room_created_idx ON public.hokm_room_chest_ledger USING btree (room_code, created_at DESC);
CREATE INDEX hokm_room_match_players_user_idx ON public.hokm_room_match_players USING btree (user_id, match_id);
CREATE INDEX hokm_room_matches_room_recent_idx ON public.hokm_room_matches USING btree (room_code, finished_at DESC, id DESC);
CREATE INDEX hokm_room_members_invited_by_idx ON public.hokm_room_members USING btree (invited_by);
CREATE INDEX hokm_room_members_room_seen_idx ON public.hokm_room_members USING btree (room_code, last_seen DESC);
CREATE INDEX hokm_room_members_user_idx ON public.hokm_room_members USING btree (user_id);
CREATE UNIQUE INDEX hokm_one_online_room_per_owner ON public.hokm_rooms USING btree (owner_id) WHERE ((is_open = true) AND (owner_id IS NOT NULL));
CREATE INDEX hokm_rooms_owner_id_idx ON public.hokm_rooms USING btree (owner_id);
CREATE INDEX hokm_sessions_expiry ON public.hokm_sessions USING btree (expires_at);
CREATE INDEX hokm_sessions_user_id_idx ON public.hokm_sessions USING btree (user_id);
CREATE INDEX hokm_user_follows_following_idx ON public.hokm_user_follows USING btree (following_id);
-- Current-runtime indexes from checked-in migrations.
CREATE INDEX hokm_coin_requests_status_created_idx ON public.hokm_coin_requests(status,created_at DESC);
CREATE INDEX hokm_coin_requests_user_created_idx ON public.hokm_coin_requests(user_id,created_at DESC);
CREATE UNIQUE INDEX hokm_one_published_theme_release_per_target ON public.hokm_theme_releases(target) WHERE status='published';
CREATE INDEX hokm_theme_installs_version_idx ON public.hokm_theme_installs(version,installed_at DESC);

-- Match the live database RLS posture: enabled, not FORCE.
ALTER TABLE public.hokm_auth_rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_bot_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_bot_seats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_coin_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_coin_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_fee_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_game_event_payloads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_game_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_league_chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_league_fixture_admin_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_league_fixture_hands ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_league_fixtures ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_league_prize_payouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_league_seasons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_league_teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_match_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_match_players ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_payout_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_player_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_player_stats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_refund_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_room_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_room_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_room_channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_room_chest_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_room_chests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_room_match_players ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_room_matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_room_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_runtime_store ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_service_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_user_follows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_coin_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_theme_releases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hokm_theme_installs ENABLE ROW LEVEL SECURITY;
