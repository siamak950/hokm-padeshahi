-- Apply the configured league duration to live seasons and close unfinished fixtures at expiry.
alter table public.hokm_league_seasons add column if not exists ends_at timestamptz;
create or replace function public.hokm_league_start(p_season uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare ids uuid[];n integer;slots integer;rounds_per_leg integer;legs integer;r integer;i integer;a uuid;b uuid;tmp uuid;home uuid;away uuid;fixture_count integer:=0;s public.hokm_league_seasons%rowtype;
begin
 select * into s from public.hokm_league_seasons where id=p_season and status='registration' for update;
 if not found then raise exception 'LEAGUE_NOT_REGISTRABLE';end if;
 select array_agg(id order by created_at,id) into ids from public.hokm_league_teams where season_id=p_season and ready=true;
 n:=coalesce(array_length(ids,1),0);if n<s.min_teams then raise exception 'LEAGUE_NEEDS_MORE_TEAMS';end if;
 if n>s.max_teams or n<2 then raise exception 'LEAGUE_EXCEEDS_MAX_TEAMS';end if;
 legs:=case when s.format='single_round_robin' then 1 else 2 end;slots:=case when n%2=0 then n else n+1 end;
 if n%2=1 then ids:=array_append(ids,null::uuid);end if;rounds_per_leg:=slots-1;
 update public.hokm_league_seasons set status='active',started_at=now(),ends_at=now()+make_interval(hours=>s.duration_hours) where id=p_season;
 for r in 1..(rounds_per_leg*legs) loop
  for i in 1..(slots/2) loop
   a:=ids[i];b:=ids[slots+1-i];
   if a is not null and b is not null then
    if r<=rounds_per_leg then home:=a;away:=b;else home:=b;away:=a;end if;
    insert into public.hokm_league_fixtures(season_id,round_no,leg,home_team,away_team,team0_id,team1_id,hands_required,scheduled_at)
    values(p_season,r,case when r<=rounds_per_leg then 1 else 2 end,home,away,a,b,s.hands_per_match,now()+make_interval(mins=>((r-1)*s.match_interval_minutes)));
    fixture_count:=fixture_count+1;
   end if;
  end loop;
  tmp:=ids[slots];for i in reverse slots..3 loop ids[i]:=ids[i-1];end loop;ids[2]:=tmp;
 end loop;
 return jsonb_build_object('seasonId',p_season,'rounds',rounds_per_leg*legs,'fixtures',fixture_count,'teams',n,'handsPerMatch',s.hands_per_match,'endsAt',now()+make_interval(hours=>s.duration_hours));
end $$;
create or replace function public.hokm_league_start_due()
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare s record;started integer:=0;completed integer:=0;result jsonb;
begin
 for s in select id from public.hokm_league_seasons where status='active' and ends_at is not null and ends_at<=now() order by ends_at for update skip locked loop
  update public.hokm_league_fixtures set status='postponed' where season_id=s.id and status='scheduled';
  if not exists(select 1 from public.hokm_league_fixtures where season_id=s.id and status='playing') then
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
end $$;
create or replace function public.hokm_league_record_result(p_match_id text,p_room_code text,p_winner_team integer,p_score0 integer,p_score1 integer,p_players jsonb)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare f public.hokm_league_fixtures%rowtype;t0 public.hokm_league_teams%rowtype;t1 public.hokm_league_teams%rowtype;h public.hokm_league_fixture_hands%rowtype;next_played integer;next0 integer;next1 integer;total0 integer;total1 integer;final_winner integer;
begin
 if p_match_id is null or length(p_match_id) not between 8 and 80 or p_room_code is null or p_winner_team not in (0,1) or p_score0<0 or p_score1<0 or jsonb_typeof(p_players)<>'array' or jsonb_array_length(p_players)<>4 then raise exception 'INVALID_LEAGUE_RESULT';end if;
 select * into f from public.hokm_league_fixtures where room_code=p_room_code for update;if not found then return jsonb_build_object('ok',true,'leagueFixture',false);end if;
 select * into h from public.hokm_league_fixture_hands where match_id=p_match_id;
 if found then if h.fixture_id<>f.id or h.winner_team<>p_winner_team or h.team0_score<>p_score0 or h.team1_score<>p_score1 then raise exception 'MATCH_ID_PAYLOAD_CONFLICT';end if;return jsonb_build_object('ok',true,'duplicate',true,'fixtureId',f.id,'handsPlayed',f.hands_played);end if;
 if f.status<>'playing' or f.team0_id is null or f.team1_id is null or f.hands_played>=f.hands_required then raise exception 'FIXTURE_NOT_READY';end if;
 select * into t0 from public.hokm_league_teams where id=f.team0_id;select * into t1 from public.hokm_league_teams where id=f.team1_id;
 if (select count(distinct nullif(x->>'user_id','')) from jsonb_array_elements(p_players) x where coalesce((x->>'is_bot')::boolean,false)=false)<>4
  or exists(select 1 from jsonb_array_elements(p_players) x where coalesce((x->>'is_bot')::boolean,false)=true or nullif(x->>'user_id','') not in (t0.captain_id,t0.partner_id,t1.captain_id,t1.partner_id)) then raise exception 'LEAGUE_PLAYER_MISMATCH';end if;
 insert into public.hokm_league_fixture_hands(match_id,fixture_id,winner_team,team0_score,team1_score,result)
 values(p_match_id,f.id,p_winner_team,p_score0,p_score1,coalesce((select result from public.hokm_match_history where id=p_match_id),'{}'::jsonb));
 next_played:=f.hands_played+1;next0:=f.team0_hands_won+case when p_winner_team=0 then 1 else 0 end;next1:=f.team1_hands_won+case when p_winner_team=1 then 1 else 0 end;
 total0:=coalesce(f.home_score,0)+case when f.home_team=f.team0_id then p_score0 else p_score1 end;
 total1:=coalesce(f.away_score,0)+case when f.away_team=f.team1_id then p_score1 else p_score0 end;
 final_winner:=case when next_played>=f.hands_required then case when next0>next1 then 0 else 1 end else null end;
 update public.hokm_league_fixtures set hands_played=next_played,team0_hands_won=next0,team1_hands_won=next1,home_score=total0,away_score=total1,status=case when final_winner is null then 'playing' else 'finished' end,match_id=case when final_winner is null then match_id else p_match_id end,finished_at=case when final_winner is null then null else now() end where id=f.id;
 if final_winner is not null then
  update public.hokm_league_teams set played=played+1,goals_for=goals_for+case when f.home_team=f.team0_id then total0 else total1 end,goals_against=goals_against+case when f.home_team=f.team0_id then total1 else total0 end,
   wins=wins+case when id=case when final_winner=0 then f.team0_id else f.team1_id end then 1 else 0 end,losses=losses+case when id=case when final_winner=0 then f.team1_id else f.team0_id end then 1 else 0 end,
   points=points+case when id=case when final_winner=0 then f.team0_id else f.team1_id end then 3 else 1 end,updated_at=now() where id in (f.team0_id,f.team1_id);
  if not exists(select 1 from public.hokm_league_fixtures where season_id=f.season_id and status in ('scheduled','playing') and id<>f.id) then update public.hokm_league_seasons set status='completed',completed_at=now() where id=f.season_id;perform public.hokm_league_payout_champion(f.season_id);end if;
 end if;
 return jsonb_build_object('ok',true,'leagueFixture',true,'fixtureId',f.id,'handsPlayed',next_played,'handsRequired',f.hands_required,'finished',final_winner is not null,'winnerTeam',final_winner);
end $$;
revoke all on function public.hokm_league_start_due() from public,anon,authenticated;
grant execute on function public.hokm_league_start_due() to service_role;
