-- Prevent a league from paying a champion while any fixture is postponed or unfinished.
-- A postponed fixture requires explicit administrator resolution; it is never silently treated as a loss.
alter table public.hokm_league_seasons drop constraint if exists hokm_league_seasons_hands_check;
alter table public.hokm_league_seasons add constraint hokm_league_seasons_hands_check
 check(hands_per_match between 1 and 9 and hands_per_match%2=1);
alter table public.hokm_league_fixtures drop constraint if exists hokm_league_fixtures_hands_required_check;
alter table public.hokm_league_fixtures add constraint hokm_league_fixtures_hands_required_check
 check(hands_required between 1 and 9 and hands_required%2=1);
CREATE OR REPLACE FUNCTION public.hokm_league_admin_config(p_season uuid, p_name text, p_min_teams integer, p_max_teams integer, p_hands smallint, p_deadline timestamp with time zone, p_duration_hours integer, p_match_interval integer, p_entry_fee bigint, p_format text, p_auto_start boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare s public.hokm_league_seasons%rowtype;n integer;
begin
 select * into s from public.hokm_league_seasons where id=p_season and status='registration' for update;
 if not found then raise exception 'LEAGUE_NOT_CONFIGURABLE';end if;
 select count(*) into n from public.hokm_league_teams where season_id=p_season;
 if p_min_teams not between 2 and 64 or p_max_teams not between p_min_teams and 64 or p_max_teams<n or p_hands not between 1 and 9 or p_hands%2=0 or p_duration_hours not between 1 and 720 or p_match_interval not between 1 and 1440 or p_entry_fee not between 0 and 10000000 or p_format not in ('single_round_robin','double_round_robin') then raise exception 'INVALID_LEAGUE_CONFIG';end if;
 update public.hokm_league_seasons set name=coalesce(nullif(trim(p_name),''),name),min_teams=p_min_teams,max_teams=p_max_teams,hands_per_match=p_hands,registration_deadline=p_deadline,duration_hours=p_duration_hours,match_interval_minutes=p_match_interval,entry_fee_per_team=p_entry_fee,format=p_format,auto_start=coalesce(p_auto_start,true) where id=p_season returning * into s;
 return jsonb_build_object('id',s.id,'name',s.name,'status',s.status,'minTeams',s.min_teams,'maxTeams',s.max_teams,'handsPerMatch',s.hands_per_match,'registrationDeadline',s.registration_deadline,'durationHours',s.duration_hours,'matchIntervalMinutes',s.match_interval_minutes,'entryFeePerTeam',s.entry_fee_per_team,'prizePool',s.prize_pool,'format',s.format,'autoStart',s.auto_start);
end $function$
;
CREATE OR REPLACE FUNCTION public.hokm_league_record_result(p_match_id text, p_room_code text, p_winner_team integer, p_score0 integer, p_score1 integer, p_players jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
 f public.hokm_league_fixtures%rowtype;
 t0 public.hokm_league_teams%rowtype;
 t1 public.hokm_league_teams%rowtype;
 h public.hokm_league_fixture_hands%rowtype;
 next_played integer; next0 integer; next1 integer;
 total0 integer; total1 integer; final_winner integer;
begin
 if p_match_id is null or length(p_match_id) not between 8 and 80
    or p_room_code is null or p_winner_team not in (0,1)
    or p_score0<0 or p_score1<0 or jsonb_typeof(p_players)<>'array'
    or jsonb_array_length(p_players)<>4 then
   raise exception 'INVALID_LEAGUE_RESULT';
 end if;

 -- Serialize retries by match ID even when concurrent callers target different rooms.
 perform pg_advisory_xact_lock(hashtextextended('league-match:'||p_match_id,0));

 select * into f from public.hokm_league_fixtures
 where room_code=p_room_code for update;
 if not found then return jsonb_build_object('ok',true,'leagueFixture',false); end if;
 select * into h from public.hokm_league_fixture_hands where match_id=p_match_id;
 if found then
   if h.fixture_id<>f.id or h.winner_team<>p_winner_team
      or h.team0_score<>p_score0 or h.team1_score<>p_score1 then
     raise exception 'MATCH_ID_PAYLOAD_CONFLICT';
   end if;
   return jsonb_build_object('ok',true,'duplicate',true,'fixtureId',f.id,'handsPlayed',f.hands_played);
 end if;
 if f.status<>'playing' or f.team0_id is null or f.team1_id is null
    or f.hands_played>=f.hands_required then raise exception 'FIXTURE_NOT_READY'; end if;
 select * into t0 from public.hokm_league_teams where id=f.team0_id;
 select * into t1 from public.hokm_league_teams where id=f.team1_id;
 if (select count(distinct nullif(x->>'user_id',''))
     from jsonb_array_elements(p_players) x
     where coalesce((x->>'is_bot')::boolean,false)=false)<>4
    or exists(select 1 from jsonb_array_elements(p_players) x
      where coalesce((x->>'is_bot')::boolean,false)=true
      or nullif(x->>'user_id','') not in
       (t0.captain_id,t0.partner_id,t1.captain_id,t1.partner_id)) then
   raise exception 'LEAGUE_PLAYER_MISMATCH';
 end if;
 insert into public.hokm_league_fixture_hands
  (match_id,fixture_id,winner_team,team0_score,team1_score,result)
 values(p_match_id,f.id,p_winner_team,p_score0,p_score1,
  coalesce((select result from public.hokm_match_history where id=p_match_id),'{}'::jsonb));
 next_played:=f.hands_played+1;
 next0:=f.team0_hands_won+case when p_winner_team=0 then 1 else 0 end;
 next1:=f.team1_hands_won+case when p_winner_team=1 then 1 else 0 end;
 total0:=coalesce(f.home_score,0)+case when f.home_team=f.team0_id then p_score0 else p_score1 end;
 total1:=coalesce(f.away_score,0)+case when f.away_team=f.team1_id then p_score1 else p_score0 end;
 final_winner:=case when next_played>=f.hands_required
   then case when next0>next1 then 0 else 1 end else null end;
 update public.hokm_league_fixtures set hands_played=next_played,
  team0_hands_won=next0,team1_hands_won=next1,home_score=total0,away_score=total1,
  status=case when final_winner is null then 'playing' else 'finished' end,
  match_id=case when final_winner is null then match_id else p_match_id end,
  finished_at=case when final_winner is null then null else now() end
 where id=f.id;
 if final_winner is not null then
   -- Lock team rows in a deterministic order to avoid cross-fixture deadlocks.
   perform 1 from public.hokm_league_teams
    where id in (f.team0_id,f.team1_id) order by id for update;
   update public.hokm_league_teams set played=played+1,
    goals_for=goals_for+case when f.home_team=f.team0_id then total0 else total1 end,
    goals_against=goals_against+case when f.home_team=f.team0_id then total1 else total0 end,
    wins=wins+case when id=case when final_winner=0 then f.team0_id else f.team1_id end then 1 else 0 end,
    losses=losses+case when id=case when final_winner=0 then f.team1_id else f.team0_id end then 1 else 0 end,
    points=points+case when id=case when final_winner=0 then f.team0_id else f.team1_id end then 3 else 0 end,
    updated_at=now() where id in (f.team0_id,f.team1_id);
   -- Serialize the season-completion check after all fixture/team writes.
   perform 1 from public.hokm_league_seasons where id=f.season_id for update;
   if not exists(select 1 from public.hokm_league_fixtures
      where season_id=f.season_id and status<>'finished' and id<>f.id) then
     update public.hokm_league_seasons set status='completed',completed_at=now()
      where id=f.season_id;
     perform public.hokm_league_payout_champion(f.season_id);
   end if;
 end if;
 return jsonb_build_object('ok',true,'leagueFixture',true,'fixtureId',f.id,
  'handsPlayed',next_played,'handsRequired',f.hands_required,
  'finished',final_winner is not null,'winnerTeam',final_winner);
end $function$
;
CREATE OR REPLACE FUNCTION public.hokm_league_start_due()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare s record;started integer:=0;completed integer:=0;result jsonb;
begin
 for s in select id from public.hokm_league_seasons where status='active' and ends_at is not null and ends_at<=now() order by ends_at for update skip locked loop
  update public.hokm_league_fixtures set status='postponed' where season_id=s.id and status='scheduled';
  update public.hokm_rooms r set is_open=false,updated_at=now() from public.hokm_league_fixtures f
   where f.season_id=s.id and f.status='postponed' and f.room_code=r.code;
  if not exists(select 1 from public.hokm_league_fixtures where season_id=s.id and status<>'finished') then
   update public.hokm_league_seasons set status='completed',completed_at=now() where id=s.id;
   perform public.hokm_league_payout_champion(s.id);completed:=completed+1;
  end if;
 end loop;
 for s in select x.id from public.hokm_league_seasons x where x.status='registration' and x.auto_start=true
  and ((x.registration_deadline is not null and x.registration_deadline<=now()) or (select count(*) from public.hokm_league_teams t where t.season_id=x.id and t.ready=true)>=x.max_teams)
  and (select count(*) from public.hokm_league_teams t where t.season_id=x.id and t.ready=true)>=x.min_teams
  order by x.created_at for update skip locked loop
  begin result:=public.hokm_league_start(s.id);started:=started+1;
  exception when others then raise warning 'league_auto_start_failed % %',s.id,sqlerrm;end;
 end loop;
 return jsonb_build_object('started',started,'completed',completed);
end $function$
;
