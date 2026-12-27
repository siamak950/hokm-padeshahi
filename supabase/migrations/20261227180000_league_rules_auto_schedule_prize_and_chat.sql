-- Configurable league format, automatic scheduling, isolated chat and champion payout.
-- Additive migration; game-room and central wallet mechanics remain unchanged.
alter table public.hokm_league_seasons
 drop constraint if exists hokm_league_seasons_max_teams_check,
 add column if not exists min_teams integer not null default 2,
 add column if not exists hands_per_match smallint not null default 3,
 add column if not exists registration_deadline timestamptz,
 add column if not exists duration_hours integer not null default 168,
 add column if not exists match_interval_minutes integer not null default 15,
 add column if not exists entry_fee_per_player bigint not null default 0,
 add column if not exists prize_pool bigint not null default 0,
 add column if not exists auto_start boolean not null default true,
 add column if not exists format text not null default 'double_round_robin',
 add column if not exists champion_team_id uuid references public.hokm_league_teams(id),
 add column if not exists payout_completed_at timestamptz;
alter table public.hokm_league_seasons
 add constraint hokm_league_seasons_max_teams_check check(max_teams between 2 and 64),
 add constraint hokm_league_seasons_min_teams_check check(min_teams between 2 and max_teams),
 add constraint hokm_league_seasons_hands_check check(hands_per_match between 1 and 9),
 add constraint hokm_league_seasons_duration_check check(duration_hours between 1 and 720),
 add constraint hokm_league_seasons_interval_check check(match_interval_minutes between 1 and 1440),
 add constraint hokm_league_seasons_entry_fee_check check(entry_fee_per_player between 0 and 10000000),
 add constraint hokm_league_seasons_prize_pool_check check(prize_pool>=0),
 add constraint hokm_league_seasons_format_check check(format in ('single_round_robin','double_round_robin'));
alter table public.hokm_league_teams add column if not exists ready boolean not null default true,
 add column if not exists entry_paid boolean not null default false;
alter table public.hokm_league_fixtures drop constraint if exists hokm_league_fixtures_round_no_check,
 add column if not exists hands_required smallint not null default 3,
 add column if not exists hands_played smallint not null default 0,
 add column if not exists team0_hands_won smallint not null default 0,
 add column if not exists team1_hands_won smallint not null default 0,
 add column if not exists started_at timestamptz,
 add constraint hokm_league_fixtures_round_no_check check(round_no between 1 and 126),
 add constraint hokm_league_fixtures_hands_required_check check(hands_required between 1 and 9),
 add constraint hokm_league_fixtures_hands_played_check check(hands_played between 0 and hands_required);
alter table public.hokm_league_fixtures add column if not exists team0_id uuid references public.hokm_league_teams(id),
 add column if not exists team1_id uuid references public.hokm_league_teams(id),
 add column if not exists match_id text;
create table if not exists public.hokm_league_fixture_hands(
 match_id text primary key check(length(match_id) between 8 and 80),
 fixture_id uuid not null references public.hokm_league_fixtures(id) on delete cascade,
 winner_team smallint not null check(winner_team in (0,1)),
 team0_score integer not null default 0 check(team0_score>=0),
 team1_score integer not null default 0 check(team1_score>=0),
 result jsonb not null default '{}'::jsonb,created_at timestamptz not null default now()
);
create index if not exists hokm_league_fixture_hands_fixture_idx on public.hokm_league_fixture_hands(fixture_id,created_at);
create table if not exists public.hokm_league_prize_payouts(
 season_id uuid not null references public.hokm_league_seasons(id) on delete cascade,
 user_id text not null references public.hokm_users(id),amount bigint not null check(amount>0),
 created_at timestamptz not null default now(),primary key(season_id,user_id)
);
create table if not exists public.hokm_league_chat_messages(
 id bigint generated always as identity primary key,
 season_id uuid not null references public.hokm_league_seasons(id) on delete cascade,
 user_id text not null references public.hokm_users(id),
 message text not null check(length(message) between 1 and 500),created_at timestamptz not null default now()
);
create index if not exists hokm_league_chat_recent_idx on public.hokm_league_chat_messages(season_id,id desc);
alter table public.hokm_league_fixture_hands enable row level security;
alter table public.hokm_league_prize_payouts enable row level security;
alter table public.hokm_league_chat_messages enable row level security;
revoke all on public.hokm_league_fixture_hands,public.hokm_league_prize_payouts,public.hokm_league_chat_messages from public,anon,authenticated;
grant all on public.hokm_league_fixture_hands,public.hokm_league_prize_payouts,public.hokm_league_chat_messages to service_role;
grant usage,select on sequence public.hokm_league_chat_messages_id_seq to service_role;

create or replace function public.hokm_league_admin_config(p_season uuid,p_name text,p_min_teams integer,p_max_teams integer,p_hands smallint,p_deadline timestamptz,p_duration_hours integer,p_match_interval integer,p_entry_fee bigint,p_format text,p_auto_start boolean)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare s public.hokm_league_seasons%rowtype;n integer;
begin
 select * into s from public.hokm_league_seasons where id=p_season and status='registration' for update;
 if not found then raise exception 'LEAGUE_NOT_CONFIGURABLE';end if;
 select count(*) into n from public.hokm_league_teams where season_id=p_season;
 if p_min_teams not between 2 and 64 or p_max_teams not between p_min_teams and 64 or p_max_teams<n or p_hands not between 1 and 9 or p_duration_hours not between 1 and 720 or p_match_interval not between 1 and 1440 or p_entry_fee not between 0 and 10000000 or p_format not in ('single_round_robin','double_round_robin') then raise exception 'INVALID_LEAGUE_CONFIG';end if;
 update public.hokm_league_seasons set name=coalesce(nullif(trim(p_name),''),name),min_teams=p_min_teams,max_teams=p_max_teams,hands_per_match=p_hands,registration_deadline=p_deadline,duration_hours=p_duration_hours,match_interval_minutes=p_match_interval,entry_fee_per_player=p_entry_fee,format=p_format,auto_start=coalesce(p_auto_start,true) where id=p_season returning * into s;
 return jsonb_build_object('id',s.id,'name',s.name,'status',s.status,'minTeams',s.min_teams,'maxTeams',s.max_teams,'handsPerMatch',s.hands_per_match,'registrationDeadline',s.registration_deadline,'durationHours',s.duration_hours,'matchIntervalMinutes',s.match_interval_minutes,'entryFeePerPlayer',s.entry_fee_per_player,'prizePool',s.prize_pool,'format',s.format,'autoStart',s.auto_start);
end $$;

create or replace function public.hokm_league_start(p_season uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare ids uuid[];n integer;slots integer;rounds_per_leg integer;legs integer;r integer;i integer;a uuid;b uuid;tmp uuid;home uuid;away uuid;fixture_count integer:=0;s public.hokm_league_seasons%rowtype;
begin
 select * into s from public.hokm_league_seasons where id=p_season and status='registration' for update;
 if not found then raise exception 'LEAGUE_NOT_REGISTRABLE';end if;
 select array_agg(id order by created_at,id) into ids from public.hokm_league_teams where season_id=p_season and ready=true;
 n:=coalesce(array_length(ids,1),0);
 if n<s.min_teams then raise exception 'LEAGUE_NEEDS_MORE_TEAMS';end if;
 if n>s.max_teams or n<2 then raise exception 'LEAGUE_EXCEEDS_MAX_TEAMS';end if;
 legs:=case when s.format='single_round_robin' then 1 else 2 end;slots:=case when n%2=0 then n else n+1 end;
 if n%2=1 then ids:=array_append(ids,null::uuid);end if;
 rounds_per_leg:=slots-1;
 update public.hokm_league_seasons set status='active',started_at=now() where id=p_season;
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
 return jsonb_build_object('seasonId',p_season,'rounds',rounds_per_leg*legs,'fixtures',fixture_count,'teams',n,'handsPerMatch',s.hands_per_match);
end $$;

create or replace function public.hokm_league_start_due()
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare s record;started integer:=0;result jsonb;
begin
 for s in select x.id from public.hokm_league_seasons x where x.status='registration' and x.auto_start=true and
  ((x.registration_deadline is not null and x.registration_deadline<=now()) or
   (select count(*) from public.hokm_league_teams t where t.season_id=x.id and t.ready=true)>=x.max_teams)
  and (select count(*) from public.hokm_league_teams t where t.season_id=x.id and t.ready=true)>=x.min_teams
  order by x.created_at for update skip locked
 loop
  begin result:=public.hokm_league_start(s.id);started:=started+1;
  exception when others then raise warning 'league_auto_start_failed % %',s.id,sqlerrm;end;
 end loop;
 return jsonb_build_object('started',started);
end $$;

create or replace function public.hokm_league_register_team(p_captain text,p_partner text,p_name text,p_logo text default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare s public.hokm_league_seasons%rowtype;t public.hokm_league_teams%rowtype;n integer;fee bigint;
begin
 select * into s from public.hokm_league_seasons where status='registration' order by created_at desc limit 1 for update;
 if not found then raise exception 'LEAGUE_CLOSED';end if;
 if p_captain is null or p_partner is null or p_captain=p_partner then raise exception 'INVALID_TEAM';end if;
 if not exists(select 1 from public.hokm_user_follows where follower_id=p_partner and following_id=p_captain) then raise exception 'PARTNER_MUST_FOLLOW_CAPTAIN';end if;
 if length(trim(coalesce(p_name,''))) not between 2 and 32 then raise exception 'INVALID_TEAM_NAME';end if;
 if p_logo is not null and (length(p_logo)>200000 or p_logo !~* '^(https://|data:image/(png|jpeg|webp);base64,)') then raise exception 'INVALID_TEAM_LOGO';end if;
 if exists(select 1 from public.hokm_league_teams where season_id=s.id and (captain_id in (p_captain,p_partner) or partner_id in (p_captain,p_partner))) then raise exception 'PLAYER_ALREADY_REGISTERED';end if;
 select count(*) into n from public.hokm_league_teams where season_id=s.id;if n>=s.max_teams then raise exception 'LEAGUE_FULL';end if;
 fee:=s.entry_fee_per_player;
 if fee>0 then perform public.hokm_apply_coin_delta(p_captain,-fee,'league_entry','هزینه ورود به لیگ حکم',p_captain);perform public.hokm_apply_coin_delta(p_partner,-fee,'league_entry','هزینه ورود به لیگ حکم',p_captain);end if;
 insert into public.hokm_league_teams(season_id,captain_id,partner_id,team_name,logo_url,ready,entry_paid) values(s.id,p_captain,p_partner,trim(p_name),p_logo,true,true) returning * into t;
 update public.hokm_league_seasons set prize_pool=prize_pool+(fee*2) where id=s.id;
 return jsonb_build_object('teamId',t.id,'seasonId',s.id,'teamName',t.team_name,'teamsRegistered',n+1,'teamsRequired',s.max_teams,'entryFeePerPlayer',fee,'teamEntryFee',fee*2,'prizePool',s.prize_pool+(fee*2));
end $$;

create or replace function public.hokm_league_payout_champion(p_season uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare s public.hokm_league_seasons%rowtype;t public.hokm_league_teams%rowtype;captain_amount bigint;partner_amount bigint;
begin
 select * into s from public.hokm_league_seasons where id=p_season for update;
 if not found or s.status<>'completed' then raise exception 'LEAGUE_NOT_COMPLETED';end if;
 if s.payout_completed_at is not null then return jsonb_build_object('paid',true,'duplicate',true,'prizePool',s.prize_pool);end if;
 select * into t from public.hokm_league_teams where season_id=p_season and ready=true order by points desc,wins desc,(goals_for-goals_against) desc,goals_for desc,created_at asc limit 1;
 if not found then raise exception 'LEAGUE_CHAMPION_NOT_FOUND';end if;
 captain_amount:=(s.prize_pool+1)/2;partner_amount:=s.prize_pool/2;
 if captain_amount>0 then insert into public.hokm_league_prize_payouts(season_id,user_id,amount) values(p_season,t.captain_id,captain_amount) on conflict do nothing;
  if found then perform public.hokm_apply_coin_delta(t.captain_id,captain_amount,'league_prize','جایزه قهرمانی لیگ حکم',null);end if;end if;
 if partner_amount>0 then insert into public.hokm_league_prize_payouts(season_id,user_id,amount) values(p_season,t.partner_id,partner_amount) on conflict do nothing;
  if found then perform public.hokm_apply_coin_delta(t.partner_id,partner_amount,'league_prize','جایزه قهرمانی لیگ حکم',null);end if;end if;
 update public.hokm_league_seasons set champion_team_id=t.id,payout_completed_at=now() where id=p_season;
 return jsonb_build_object('paid',true,'teamId',t.id,'teamName',t.team_name,'prizePool',s.prize_pool,'captainAmount',captain_amount,'partnerAmount',partner_amount);
end $$;

create or replace function public.hokm_league_record_result(p_match_id text,p_room_code text,p_winner_team integer,p_score0 integer,p_score1 integer,p_players jsonb)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare f public.hokm_league_fixtures%rowtype;t0 public.hokm_league_teams%rowtype;t1 public.hokm_league_teams%rowtype;h public.hokm_league_fixture_hands%rowtype;
 next_played integer;next0 integer;next1 integer;total0 integer;total1 integer;final_winner integer;
begin
 if p_match_id is null or length(p_match_id) not between 8 and 80 or p_room_code is null or p_winner_team not in (0,1) or p_score0<0 or p_score1<0 or jsonb_typeof(p_players)<>'array' or jsonb_array_length(p_players)<>4 then raise exception 'INVALID_LEAGUE_RESULT';end if;
 select * into f from public.hokm_league_fixtures where room_code=p_room_code for update;
 if not found then return jsonb_build_object('ok',true,'leagueFixture',false);end if;
 select * into h from public.hokm_league_fixture_hands where match_id=p_match_id;
 if found then if h.fixture_id<>f.id or h.winner_team<>p_winner_team or h.team0_score<>p_score0 or h.team1_score<>p_score1 then raise exception 'MATCH_ID_PAYLOAD_CONFLICT';end if;
  return jsonb_build_object('ok',true,'duplicate',true,'fixtureId',f.id,'handsPlayed',f.hands_played);end if;
 if f.status<>'playing' or f.team0_id is null or f.team1_id is null or f.hands_played>=f.hands_required then raise exception 'FIXTURE_NOT_READY';end if;
 select * into t0 from public.hokm_league_teams where id=f.team0_id;select * into t1 from public.hokm_league_teams where id=f.team1_id;
 if (select count(distinct nullif(x->>'user_id','')) from jsonb_array_elements(p_players) x where coalesce((x->>'is_bot')::boolean,false)=false)<>4
  or exists(select 1 from jsonb_array_elements(p_players) x where coalesce((x->>'is_bot')::boolean,false)=true or nullif(x->>'user_id','') not in (t0.captain_id,t0.partner_id,t1.captain_id,t1.partner_id))
 then raise exception 'LEAGUE_PLAYER_MISMATCH';end if;
 insert into public.hokm_league_fixture_hands(match_id,fixture_id,winner_team,team0_score,team1_score,result)
 values(p_match_id,f.id,p_winner_team,p_score0,p_score1,coalesce((select result from public.hokm_match_history where id=p_match_id),'{}'::jsonb));
 next_played:=f.hands_played+1;next0:=f.team0_hands_won+case when p_winner_team=0 then 1 else 0 end;next1:=f.team1_hands_won+case when p_winner_team=1 then 1 else 0 end;
 total0:=coalesce(f.home_score,0)+case when f.home_team=f.team0_id then p_score0 else p_score1 end;
 total1:=coalesce(f.away_score,0)+case when f.away_team=f.team1_id then p_score1 else p_score0 end;
 final_winner:=case when next_played>=f.hands_required then case when next0>next1 then 0 else 1 end else null end;
 update public.hokm_league_fixtures set hands_played=next_played,team0_hands_won=next0,team1_hands_won=next1,home_score=total0,away_score=total1,
  status=case when final_winner is null then 'playing' else 'finished' end,match_id=case when final_winner is null then match_id else p_match_id end,
  finished_at=case when final_winner is null then null else now() end where id=f.id;
 if final_winner is not null then
  update public.hokm_league_teams set played=played+1,
   goals_for=goals_for+case when f.home_team=f.team0_id then total0 else total1 end,
   goals_against=goals_against+case when f.home_team=f.team0_id then total1 else total0 end,
   wins=wins+case when id=case when final_winner=0 then f.team0_id else f.team1_id end then 1 else 0 end,
   losses=losses+case when id=case when final_winner=0 then f.team1_id else f.team0_id end then 1 else 0 end,
   points=points+case when id=case when final_winner=0 then f.team0_id else f.team1_id end then 3 else 1 end,
   updated_at=now() where id in (f.team0_id,f.team1_id);
  if not exists(select 1 from public.hokm_league_fixtures where season_id=f.season_id and status<>'finished' and id<>f.id) then
   update public.hokm_league_seasons set status='completed',completed_at=now() where id=f.season_id;
   perform public.hokm_league_payout_champion(f.season_id);
  end if;
 end if;
 return jsonb_build_object('ok',true,'leagueFixture',true,'fixtureId',f.id,'handsPlayed',next_played,'handsRequired',f.hands_required,'finished',final_winner is not null,'winnerTeam',final_winner);
end $$;

create or replace function public.hokm_league_room_join(p_room_code text,p_user_id text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare f public.hokm_league_fixtures%rowtype;t0 public.hokm_league_teams%rowtype;t1 public.hokm_league_teams%rowtype;v_seat integer;v_existing public.hokm_room_members%rowtype;
begin
 select * into f from public.hokm_league_fixtures where room_code=p_room_code for update;
 if not found or f.status<>'playing' then raise exception 'LEAGUE_FIXTURE_UNAVAILABLE';end if;
 select * into t0 from public.hokm_league_teams where id=f.team0_id;select * into t1 from public.hokm_league_teams where id=f.team1_id;
 if p_user_id=t0.captain_id then v_seat:=0;elsif p_user_id=t0.partner_id then v_seat:=2;elsif p_user_id=t1.captain_id then v_seat:=1;elsif p_user_id=t1.partner_id then v_seat:=3;else raise exception 'LEAGUE_PLAYER_MISMATCH';end if;
 perform 1 from public.hokm_rooms where code=p_room_code and is_open=true for update;if not found then raise exception 'ROOM_UNAVAILABLE';end if;
 select * into v_existing from public.hokm_room_members where room_code=p_room_code and user_id=p_user_id;
 if found then if v_existing.seat<>v_seat or v_existing.member_type<>'player' then raise exception 'LEAGUE_SEAT_CONFLICT';end if;return jsonb_build_object('ok',true,'seat',v_seat,'memberType','player');end if;
 insert into public.hokm_room_members(room_code,user_id,seat,member_type) values(p_room_code,p_user_id,v_seat,'player');
 return jsonb_build_object('ok',true,'seat',v_seat,'memberType','player');
end $$;

revoke all on function public.hokm_league_admin_config(uuid,text,integer,integer,smallint,timestamptz,integer,integer,bigint,text,boolean) from public,anon,authenticated;
revoke all on function public.hokm_league_start(uuid) from public,anon,authenticated;
revoke all on function public.hokm_league_start_due() from public,anon,authenticated;
revoke all on function public.hokm_league_register_team(text,text,text,text) from public,anon,authenticated;
revoke all on function public.hokm_league_payout_champion(uuid) from public,anon,authenticated;
revoke all on function public.hokm_league_record_result(text,text,integer,integer,integer,jsonb) from public,anon,authenticated;
revoke all on function public.hokm_league_room_join(text,text) from public,anon,authenticated;
grant execute on function public.hokm_league_admin_config(uuid,text,integer,integer,smallint,timestamptz,integer,integer,bigint,text,boolean) to service_role;
grant execute on function public.hokm_league_start(uuid) to service_role;
grant execute on function public.hokm_league_start_due() to service_role;
grant execute on function public.hokm_league_register_team(text,text,text,text) to service_role;
grant execute on function public.hokm_league_payout_champion(uuid) to service_role;
grant execute on function public.hokm_league_record_result(text,text,integer,integer,integer,jsonb) to service_role;
grant execute on function public.hokm_league_room_join(text,text) to service_role;
