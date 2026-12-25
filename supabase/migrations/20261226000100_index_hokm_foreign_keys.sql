create index if not exists hokm_chat_messages_user_id_idx on public.hokm_chat_messages(user_id);
create index if not exists hokm_game_events_user_id_idx on public.hokm_game_events(user_id);
create index if not exists hokm_match_players_user_id_idx on public.hokm_match_players(user_id);
create index if not exists hokm_room_actions_user_id_idx on public.hokm_room_actions(user_id);
create index if not exists hokm_rooms_owner_id_idx on public.hokm_rooms(owner_id);
create index if not exists hokm_sessions_user_id_idx on public.hokm_sessions(user_id);
