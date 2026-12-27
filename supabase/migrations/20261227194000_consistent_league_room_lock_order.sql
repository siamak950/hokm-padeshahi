-- Acquire league fixture locks before room locks to avoid deadlocks with fixture creation.
create or replace function public.hokm_room_join(p_room_code text,p_user_id text,p_member_type text default 'player',p_preferred_seat integer default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_room public.hokm_rooms%rowtype;v_seat integer;v_count integer;v_existing public.hokm_room_members%rowtype;v_fixture text;
begin
 if p_member_type not in ('player','spectator','host') then raise exception 'INVALID_MEMBER_TYPE';end if;
 if p_preferred_seat is not null and p_preferred_seat not between 0 and 3 then raise exception 'INVALID_SEAT';end if;
 select * into v_room from public.hokm_rooms where code=p_room_code;if not found or not v_room.is_open then raise exception 'ROOM_UNAVAILABLE';end if;
 v_fixture:=coalesce(v_room.rules->>'leagueFixtureId','');
 if p_member_type='player' and v_fixture<>'' then return public.hokm_league_room_join(p_room_code,p_user_id);end if;
 if p_member_type='spectator' and v_fixture<>'' and not exists(select 1 from public.hokm_league_fixtures f join public.hokm_league_teams t on t.id in (f.team0_id,f.team1_id) where f.id::text=v_fixture and (t.captain_id=p_user_id or t.partner_id=p_user_id)) then raise exception 'LEAGUE_PLAYER_MISMATCH';end if;
 select * into v_room from public.hokm_rooms where code=p_room_code for update;if not found or not v_room.is_open then raise exception 'ROOM_UNAVAILABLE';end if;
 select * into v_existing from public.hokm_room_members where room_code=p_room_code and user_id=p_user_id;
 if found then
  if p_member_type='player' and v_existing.member_type='spectator' then
   select count(*) into v_count from public.hokm_room_members where room_code=p_room_code and member_type='player';if v_count>=4 then raise exception 'ROOM_FULL';end if;
   if p_preferred_seat is not null then if exists(select 1 from public.hokm_room_members m where m.room_code=p_room_code and m.seat=p_preferred_seat and m.user_id<>p_user_id) then raise exception 'ROOM_SEAT_UNAVAILABLE';end if;v_seat:=p_preferred_seat;
   else select s into v_seat from generate_series(0,3) s where not exists(select 1 from public.hokm_room_members m where m.room_code=p_room_code and m.seat=s) order by s limit 1;end if;
   update public.hokm_room_members set member_type='player',seat=v_seat where room_code=p_room_code and user_id=p_user_id;return jsonb_build_object('ok',true,'seat',v_seat,'memberType','player','upgraded',true);
  end if;return jsonb_build_object('ok',true,'seat',v_existing.seat,'memberType',v_existing.member_type);
 end if;
 select count(*) into v_count from public.hokm_room_members where room_code=p_room_code;if v_count>=20 then raise exception 'ROOM_CHAT_FULL';end if;
 if p_member_type='player' then
  select count(*) into v_count from public.hokm_room_members where room_code=p_room_code and member_type='player';if v_count>=4 then raise exception 'ROOM_FULL';end if;
  if p_preferred_seat is not null then if exists(select 1 from public.hokm_room_members m where m.room_code=p_room_code and m.seat=p_preferred_seat) then raise exception 'ROOM_SEAT_UNAVAILABLE';end if;v_seat:=p_preferred_seat;
  else select s into v_seat from generate_series(0,3) s where not exists(select 1 from public.hokm_room_members m where m.room_code=p_room_code and m.seat=s) order by s limit 1;end if;
 else v_seat:=null;end if;
 insert into public.hokm_room_members(room_code,user_id,seat,member_type) values(p_room_code,p_user_id,v_seat,p_member_type);return jsonb_build_object('ok',true,'seat',v_seat,'memberType',p_member_type);
end $$;
revoke all on function public.hokm_room_join(text,text,text,integer) from public,anon,authenticated;
grant execute on function public.hokm_room_join(text,text,text,integer) to service_role;
