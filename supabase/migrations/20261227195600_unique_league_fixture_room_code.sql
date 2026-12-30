-- Each league fixture must map to at most one room; result recording resolves fixtures by room_code.
create unique index if not exists hokm_league_fixtures_room_code_key
on public.hokm_league_fixtures(room_code)
where room_code is not null;
