-- DEPRECATED: this file is the original D1/SQLite schema.
-- It is NOT used by the current production deployment.
-- Production persistence is exclusively Supabase PostgreSQL in project
-- cfycepzmzvhytplqrnkn. Do not apply this legacy schema.
-- Hokm Padeshahi isolated database schema
CREATE TABLE users (
 id TEXT PRIMARY KEY,
 username TEXT NOT NULL UNIQUE COLLATE NOCASE,
 display_name TEXT NOT NULL,
 password_hash TEXT NOT NULL,
 level INTEGER NOT NULL DEFAULT 1,
 banned INTEGER NOT NULL DEFAULT 0,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 role TEXT NOT NULL DEFAULT 'player'
);
CREATE TABLE sessions (
 token_hash TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 expires_at INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE wallets (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 balance INTEGER NOT NULL DEFAULT 0 CHECK(balance>=0),
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE coin_ledger (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id),
 amount INTEGER NOT NULL,
 balance_after INTEGER NOT NULL CHECK(balance_after>=0),
 kind TEXT NOT NULL,
 reason TEXT NOT NULL,
 reference_id TEXT,
 actor_id TEXT,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE rooms (
 id TEXT PRIMARY KEY,
 title TEXT NOT NULL,
 entry_fee INTEGER NOT NULL DEFAULT 0,
 min_level INTEGER NOT NULL DEFAULT 0,
 max_players INTEGER NOT NULL DEFAULT 4,
 is_open INTEGER NOT NULL DEFAULT 1,
 settings_json TEXT NOT NULL DEFAULT '{}',
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE matches (
 id TEXT PRIMARY KEY,
 room_id TEXT REFERENCES rooms(id),
 state TEXT NOT NULL,
 players_json TEXT NOT NULL,
 result_json TEXT,
 started_at TEXT,
 ended_at TEXT
);
CREATE TABLE admin_settings (
 key TEXT PRIMARY KEY,
 value_json TEXT NOT NULL,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_sessions_user ON sessions(user_id);
CREATE INDEX idx_ledger_user_time ON coin_ledger(user_id,created_at);
CREATE INDEX idx_matches_state ON matches(state);
