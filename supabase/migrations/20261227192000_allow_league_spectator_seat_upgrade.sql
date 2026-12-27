-- Registered league members may upgrade their spectator/chat membership to their fixed player seat.
create or replace function public.hokm_league_room_join(p_room_code text,p_user_id text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare f public.hokm_league_fixtures%rowtype;t0 public.hokm_league_teams%rowtype;t1 public.hokm_league_teams%rowtype;v_seat integer;v_existing public.hokm_room_members%rowtype;
begin
 select * into f from public.hokm_league_fixtures where room_code=p_room_code for update;if not found or f.status not in ('scheduled','playing') then raise exception 'LEAGUE_FIXTURE_UNAVAILABLE';end if;
 select * into t0 from public.hokm_league_teams where id=f.team0_id;select * into t1 from public.hokm_league_teams where id=f.team1_id;
 if p_user_id=t0.captain_id then v_seat:=0;elsif p_user_id=t0.partner_id then v_seat:=2;elsif p_user_id=t1.captain_id then v_seat:=1;elsif p_user_id=t1.partner_id then v_seat:=3;else raise exception 'LEAGUE_PLAYER_MISMATCH';end if;
 perform 1 from public.hokm_rooms where code=p_room_code and is_open=true for update;if not found then raise exception 'ROOM_UNAVAILABLE';end if;
 select * into v_existing from public.hokm_room_members where room_code=p_room_code and user_id=p_user_id;
 if found then
  if v_existing.member_type='player' and v_existing.seat=v_seat then return jsonb_build_object('ok',true,'seat',v_seat,'memberType','player');end if;
  if v_existing.member_type='spectator' then
   if exists(select 1 from public.hokm_room_members m where m.room_code=p_room_code and m.seat=v_seat and m.user_id<>p_user_id) then raise exception 'LEAGUE_SEAT_CONFLICT';end if;
   update public.hokm_room_members set member_type='player',seat=v_seat where room_code=p_room_code and user_id=p_user_id;
   return jsonb_build_object('ok',true,'seat',v_seat,'memberType','player','upgraded',true);
  end if;raise exception 'LEAGUE_SEAT_CONFLICT';
 end if;
 if (select count(*) from public.hokm_room_members where room_code=p_room_code)>=20 then raise exception 'ROOM_CHAT_FULL';end if;
 insert into public.hokm_room_members(room_code,user_id,seat,member_type) values(p_room_code,p_user_id,v_seat,'player');
 return jsonb_build_object('ok',true,'seat',v_seat,'memberType','player');
end $$;
revoke all on function public.hokm_league_room_join(text,text) from public,anon,authenticated;
grant execute on function public.hokm_league_room_join(text,text) to service_role;
