-- Two-player teams and a 20-team double round-robin league.
-- Season registration is serialized by locking the season row in hokm_league_register_team.
create table if not exists public.hokm_league_seasons(
 id uuid primary key default gen_random_uuid(), name text not null default 'لیگ حکم',
 status text not null default 'registration' check(status in ('registration','active','completed')),
 max_teams integer not null default 20 check(max_teams=20), created_at timestamptz not null default now(),
 started_at timestamptz, completed_at timestamptz
);
create unique index if not exists hokm_one_open_league_season on public.hokm_league_seasons((status)) where status in ('registration','active');
insert into public.hokm_league_seasons(name) select 'لیگ حکم - فصل اول' where not exists(select 1 from public.hokm_league_seasons where status in ('registration','active'));
create table if not exists public.hokm_league_teams(
 id uuid primary key default gen_random_uuid(), season_id uuid not null references public.hokm_league_seasons(id) on delete cascade,
 captain_id text not null references public.hokm_users(id), partner_id text not null references public.hokm_users(id),
 team_name text not null check(length(team_name) between 2 and 32), logo_url text,
 played integer not null default 0,wins integer not null default 0,draws integer not null default 0,losses integer not null default 0,
 goals_for integer not null default 0,goals_against integer not null default 0,points integer not null default 0,
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),unique(season_id,captain_id),unique(season_id,partner_id),check(captain_id<>partner_id)
);
create unique index if not exists hokm_league_unique_player_per_season on public.hokm_league_teams(season_id,least(captain_id,partner_id),greatest(captain_id,partner_id));
create table if not exists public.hokm_league_fixtures(
 id uuid primary key default gen_random_uuid(),season_id uuid not null references public.hokm_league_seasons(id) on delete cascade,
 round_no integer not null check(round_no between 1 and 38),leg smallint not null check(leg in (1,2)),
 home_team uuid not null references public.hokm_league_teams(id),away_team uuid not null references public.hokm_league_teams(id),
 status text not null default 'scheduled' check(status in ('scheduled','playing','finished','postponed')),room_code text,
 home_score integer,away_score integer,scheduled_at timestamptz,finished_at timestamptz,check(home_team<>away_team),unique(season_id,round_no,home_team,away_team)
);
create index if not exists hokm_league_fixtures_season_round on public.hokm_league_fixtures(season_id,round_no,status);
alter table public.hokm_league_seasons enable row level security;alter table public.hokm_league_teams enable row level security;alter table public.hokm_league_fixtures enable row level security;
revoke all on public.hokm_league_seasons,public.hokm_league_teams,public.hokm_league_fixtures from anon,authenticated;
grant all on public.hokm_league_seasons,public.hokm_league_teams,public.hokm_league_fixtures to service_role;
create or replace function public.hokm_league_register_team(p_captain text,p_partner text,p_name text,p_logo text default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare s hokm_league_seasons%rowtype;t hokm_league_teams%rowtype;n integer;
begin
 select * into s from hokm_league_seasons where status='registration' order by created_at desc limit 1 for update;
 if not found then raise exception 'LEAGUE_CLOSED';end if;
 if p_captain is null or p_partner is null or p_captain=p_partner then raise exception 'INVALID_TEAM';end if;
 if not exists(select 1 from hokm_user_follows where follower_id=p_partner and following_id=p_captain) then raise exception 'PARTNER_MUST_FOLLOW_CAPTAIN';end if;
 if length(trim(coalesce(p_name,''))) not between 2 and 32 then raise exception 'INVALID_TEAM_NAME';end if;
 if p_logo is not null and (length(p_logo)>200000 or p_logo !~* '^(https://|data:image/(png|jpeg|webp);base64,)') then raise exception 'INVALID_TEAM_LOGO';end if;
 if exists(select 1 from hokm_league_teams where season_id=s.id and (captain_id in (p_captain,p_partner) or partner_id in (p_captain,p_partner))) then raise exception 'PLAYER_ALREADY_REGISTERED';end if;
 select count(*) into n from hokm_league_teams where season_id=s.id;if n>=s.max_teams then raise exception 'LEAGUE_FULL';end if;
 insert into hokm_league_teams(season_id,captain_id,partner_id,team_name,logo_url) values(s.id,p_captain,p_partner,trim(p_name),p_logo) returning * into t;
 return jsonb_build_object('teamId',t.id,'seasonId',s.id,'teamName',t.team_name,'teamsRegistered',n+1,'teamsRequired',20);
end $$;
create or replace function public.hokm_league_update_team(p_user text,p_team uuid,p_name text,p_logo text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare t hokm_league_teams%rowtype;
begin
 update hokm_league_teams x set team_name=coalesce(nullif(trim(p_name),''),x.team_name),logo_url=case when p_logo is null then x.logo_url else p_logo end,updated_at=now()
 from hokm_league_seasons s where x.id=p_team and x.season_id=s.id and s.status='registration' and x.captain_id=p_user returning x.* into t;
 if not found then raise exception 'TEAM_NOT_EDITABLE';end if;
 if length(t.team_name) not between 2 and 32 then raise exception 'INVALID_TEAM_NAME';end if;
 if t.logo_url is not null and (length(t.logo_url)>200000 or t.logo_url !~* '^(https://|data:image/(png|jpeg|webp);base64,)') then raise exception 'INVALID_TEAM_LOGO';end if;
 return jsonb_build_object('teamId',t.id,'teamName',t.team_name,'logoUrl',t.logo_url);
end $$;
create or replace function public.hokm_league_start(p_season uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare ids uuid[];n integer;i integer;j integer;r integer;a uuid;b uuid;tmp uuid;leg_no integer;home uuid;away uuid;
begin
 select array_agg(id order by created_at,id) into ids from hokm_league_teams where season_id=p_season;n:=coalesce(array_length(ids,1),0);
 if n<>20 then raise exception 'LEAGUE_NEEDS_20_TEAMS';end if;
 update hokm_league_seasons set status='active',started_at=now() where id=p_season and status='registration';if not found then raise exception 'LEAGUE_NOT_REGISTRABLE';end if;
 for leg_no in 1..2 loop
  for r in 1..19 loop
   for i in 1..10 loop
    a:=ids[i];b:=ids[21-i];if leg_no=1 then home:=a;away:=b;else home:=b;away:=a;end if;
    insert into hokm_league_fixtures(season_id,round_no,leg,home_team,away_team) values(p_season,(leg_no-1)*19+r,leg_no,home,away);
   end loop;
   tmp:=ids[20];for j in reverse 20..3 loop ids[j]:=ids[j-1];end loop;ids[2]:=tmp;
  end loop;
  if leg_no=1 then select array_agg(id order by created_at,id) into ids from hokm_league_teams where season_id=p_season;end if;
 end loop;
 return jsonb_build_object('seasonId',p_season,'rounds',38,'fixtures',380);
end $$;
revoke all on function public.hokm_league_register_team(text,text,text,text) from public,anon,authenticated;
revoke all on function public.hokm_league_update_team(text,uuid,text,text) from public,anon,authenticated;
revoke all on function public.hokm_league_start(uuid) from public,anon,authenticated;
grant execute on function public.hokm_league_register_team(text,text,text,text) to service_role;
grant execute on function public.hokm_league_update_team(text,uuid,text,text) to service_role;
grant execute on function public.hokm_league_start(uuid) to service_role;
