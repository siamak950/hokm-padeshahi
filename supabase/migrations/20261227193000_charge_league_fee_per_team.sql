-- A league entry fee is paid once per team by its captain, not twice per player.
alter table public.hokm_league_seasons rename column entry_fee_per_player to entry_fee_per_team;
create or replace function public.hokm_league_register_team(p_captain text,p_partner text,p_name text,p_logo text default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare s public.hokm_league_seasons%rowtype;t public.hokm_league_teams%rowtype;n integer;fee bigint;
begin
 select * into s from public.hokm_league_seasons where status='registration' order by created_at desc limit 1 for update;if not found then raise exception 'LEAGUE_CLOSED';end if;
 if p_captain is null or p_partner is null or p_captain=p_partner then raise exception 'INVALID_TEAM';end if;
 if not exists(select 1 from public.hokm_user_follows where follower_id=p_partner and following_id=p_captain) then raise exception 'PARTNER_MUST_FOLLOW_CAPTAIN';end if;
 if length(trim(coalesce(p_name,''))) not between 2 and 32 then raise exception 'INVALID_TEAM_NAME';end if;
 if p_logo is not null and (length(p_logo)>200000 or p_logo !~* '^(https://|data:image/(png|jpeg|webp);base64,)') then raise exception 'INVALID_TEAM_LOGO';end if;
 if exists(select 1 from public.hokm_league_teams where season_id=s.id and (captain_id in (p_captain,p_partner) or partner_id in (p_captain,p_partner))) then raise exception 'PLAYER_ALREADY_REGISTERED';end if;
 select count(*) into n from public.hokm_league_teams where season_id=s.id;if n>=s.max_teams then raise exception 'LEAGUE_FULL';end if;
 fee:=s.entry_fee_per_team;if fee>0 then perform public.hokm_apply_coin_delta(p_captain,-fee,'league_entry','هزینه ورود تیم به لیگ حکم',p_captain);end if;
 insert into public.hokm_league_teams(season_id,captain_id,partner_id,team_name,logo_url,ready,entry_paid) values(s.id,p_captain,p_partner,trim(p_name),p_logo,true,true) returning * into t;
 update public.hokm_league_seasons set prize_pool=prize_pool+fee where id=s.id;
 return jsonb_build_object('teamId',t.id,'seasonId',s.id,'teamName',t.team_name,'teamsRegistered',n+1,'teamsRequired',s.max_teams,'entryFeePerTeam',fee,'teamEntryFee',fee,'prizePool',s.prize_pool+fee);
end $$;
revoke all on function public.hokm_league_register_team(text,text,text,text) from public,anon,authenticated;
grant execute on function public.hokm_league_register_team(text,text,text,text) to service_role;
