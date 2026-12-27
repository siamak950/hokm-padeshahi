-- Audited administrator resolution for postponed league fixtures.
create table if not exists public.hokm_league_fixture_admin_actions(
 id bigint generated always as identity primary key,
 fixture_id uuid not null references public.hokm_league_fixtures(id),
 season_id uuid not null references public.hokm_league_seasons(id),
 admin_user_id text not null references public.hokm_users(id),
 action text not null check(action in ('reschedule','forfeit')),
 forfeiting_team_id uuid references public.hokm_league_teams(id),
 old_scheduled_at timestamptz,
 new_scheduled_at timestamptz,
 reason text not null default '',
 created_at timestamptz not null default now()
);
create index if not exists hokm_league_fixture_admin_actions_fixture_idx
 on public.hokm_league_fixture_admin_actions(fixture_id,created_at desc);
alter table public.hokm_league_fixture_admin_actions enable row level security;
revoke all on public.hokm_league_fixture_admin_actions from public,anon,authenticated;
grant all on public.hokm_league_fixture_admin_actions to service_role;

create or replace function public.hokm_league_admin_resolve_fixture(
 p_fixture uuid,p_action text,p_rescheduled_at timestamptz,
 p_forfeit_team uuid,p_admin_id text,p_reason text default ''
) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $function$
declare f public.hokm_league_fixtures%rowtype;
 s public.hokm_league_seasons%rowtype;
 winner_id uuid;v_home_score integer;v_away_score integer;
begin
 if p_admin_id is null or not exists(select 1 from public.hokm_users where id=p_admin_id and role='admin' and banned=false) then
  raise exception 'LEAGUE_ADMIN_REQUIRED';
 end if;
 if p_action is null or p_action not in ('reschedule','forfeit') then raise exception 'INVALID_FIXTURE_ACTION';end if;
 select * into f from public.hokm_league_fixtures where id=p_fixture for update;
 if not found then raise exception 'FIXTURE_NOT_FOUND';end if;
 if f.status<>'postponed' then raise exception 'FIXTURE_NOT_POSTPONED';end if;
 select * into s from public.hokm_league_seasons where id=f.season_id for update;
 if not found or s.status<>'active' then raise exception 'LEAGUE_NOT_ACTIVE';end if;
 if p_action='reschedule' then
  if p_rescheduled_at is null or p_rescheduled_at<=now() or f.hands_played<>0 then raise exception 'INVALID_RESCHEDULE_TIME';end if;
  update public.hokm_league_fixtures set status='scheduled',scheduled_at=p_rescheduled_at,
   room_code=null,started_at=null,finished_at=null,match_id=null,
   hands_played=0,team0_hands_won=0,team1_hands_won=0,home_score=null,away_score=null
  where id=f.id;
  update public.hokm_league_seasons set ends_at=greatest(coalesce(ends_at,p_rescheduled_at),p_rescheduled_at+interval '1 minute')
   where id=s.id;
 elsif p_action='forfeit' then
  if p_forfeit_team is null or f.team0_id is null or f.team1_id is null or p_forfeit_team not in (f.team0_id,f.team1_id) then raise exception 'INVALID_FORFEIT_TEAM';end if;
  winner_id:=case when p_forfeit_team=f.team0_id then f.team1_id else f.team0_id end;
  v_home_score:=case when p_forfeit_team=f.home_team then 0 else 1 end;
  v_away_score:=case when p_forfeit_team=f.away_team then 0 else 1 end;
  update public.hokm_league_fixtures set status='finished',hands_played=hands_required,
   team0_hands_won=case when winner_id=team0_id then hands_required else 0 end,
   team1_hands_won=case when winner_id=team1_id then hands_required else 0 end,
   home_score=v_home_score,away_score=v_away_score,finished_at=now(),match_id=null
  where id=f.id;
  update public.hokm_league_teams set played=played+1,
   wins=wins+case when id=winner_id then 1 else 0 end,
   losses=losses+case when id=p_forfeit_team then 1 else 0 end,
   points=points+case when id=winner_id then 3 else 0 end,
   goals_for=goals_for+case when id=f.home_team then v_home_score else v_away_score end,
   goals_against=goals_against+case when id=f.home_team then v_away_score else v_home_score end,
   updated_at=now() where id in (f.home_team,f.away_team);
 end if;
 insert into public.hokm_league_fixture_admin_actions
  (fixture_id,season_id,admin_user_id,action,forfeiting_team_id,old_scheduled_at,new_scheduled_at,reason)
 values(f.id,f.season_id,p_admin_id,p_action,p_forfeit_team,f.scheduled_at,
  case when p_action='reschedule' then p_rescheduled_at else null end,
  left(coalesce(p_reason,''),300));
 if p_action='forfeit' and not exists(
  select 1 from public.hokm_league_fixtures where season_id=f.season_id and status<>'finished' and id<>f.id
 ) then
  update public.hokm_league_seasons set status='completed',completed_at=now() where id=f.season_id;
  perform public.hokm_league_payout_champion(f.season_id);
 end if;
 return jsonb_build_object('ok',true,'action',p_action,'fixtureId',f.id,
  'winnerTeamId',case when p_action='forfeit' then winner_id else null end,
  'seasonCompleted',p_action='forfeit' and not exists(select 1 from public.hokm_league_fixtures where season_id=f.season_id and status<>'finished'));
end $function$;
revoke all on function public.hokm_league_admin_resolve_fixture(uuid,text,timestamptz,uuid,text,text) from public,anon,authenticated;
grant execute on function public.hokm_league_admin_resolve_fixture(uuid,text,timestamptz,uuid,text,text) to service_role;
