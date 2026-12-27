-- Keep admin configuration compatible with the team-level entry fee column.
create or replace function public.hokm_league_admin_config(p_season uuid,p_name text,p_min_teams integer,p_max_teams integer,p_hands smallint,p_deadline timestamptz,p_duration_hours integer,p_match_interval integer,p_entry_fee bigint,p_format text,p_auto_start boolean)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare s public.hokm_league_seasons%rowtype;n integer;
begin
 select * into s from public.hokm_league_seasons where id=p_season and status='registration' for update;if not found then raise exception 'LEAGUE_NOT_CONFIGURABLE';end if;
 select count(*) into n from public.hokm_league_teams where season_id=p_season;
 if p_min_teams not between 2 and 64 or p_max_teams not between p_min_teams and 64 or p_max_teams<n or p_hands not between 1 and 9 or p_duration_hours not between 1 and 720 or p_match_interval not between 1 and 1440 or p_entry_fee not between 0 and 10000000 or p_format not in ('single_round_robin','double_round_robin') then raise exception 'INVALID_LEAGUE_CONFIG';end if;
 update public.hokm_league_seasons set name=coalesce(nullif(trim(p_name),''),name),min_teams=p_min_teams,max_teams=p_max_teams,hands_per_match=p_hands,registration_deadline=p_deadline,duration_hours=p_duration_hours,match_interval_minutes=p_match_interval,entry_fee_per_team=p_entry_fee,format=p_format,auto_start=coalesce(p_auto_start,true) where id=p_season returning * into s;
 return jsonb_build_object('id',s.id,'name',s.name,'status',s.status,'minTeams',s.min_teams,'maxTeams',s.max_teams,'handsPerMatch',s.hands_per_match,'registrationDeadline',s.registration_deadline,'durationHours',s.duration_hours,'matchIntervalMinutes',s.match_interval_minutes,'entryFeePerTeam',s.entry_fee_per_team,'prizePool',s.prize_pool,'format',s.format,'autoStart',s.auto_start);
end $$;
revoke all on function public.hokm_league_admin_config(uuid,text,integer,integer,smallint,timestamptz,integer,integer,bigint,text,boolean) from public,anon,authenticated;
grant execute on function public.hokm_league_admin_config(uuid,text,integer,integer,smallint,timestamptz,integer,integer,bigint,text,boolean) to service_role;
