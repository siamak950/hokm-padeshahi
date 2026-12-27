-- League fixtures remain scheduled until all four assigned players are seated and ready.
create or replace function public.hokm_league_room_join(p_room_code text,p_user_id text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare f public.hokm_league_fixtures%rowtype;t0 public.hokm_league_teams%rowtype;t1 public.hokm_league_teams%rowtype;v_seat integer;v_existing public.hokm_room_members%rowtype;
begin
 select * into f from public.hokm_league_fixtures where room_code=p_room_code for update;
 if not found or f.status not in ('scheduled','playing') then raise exception 'LEAGUE_FIXTURE_UNAVAILABLE';end if;
 select * into t0 from public.hokm_league_teams where id=f.team0_id;select * into t1 from public.hokm_league_teams where id=f.team1_id;
 if p_user_id=t0.captain_id then v_seat:=0;elsif p_user_id=t0.partner_id then v_seat:=2;elsif p_user_id=t1.captain_id then v_seat:=1;elsif p_user_id=t1.partner_id then v_seat:=3;else raise exception 'LEAGUE_PLAYER_MISMATCH';end if;
 perform 1 from public.hokm_rooms where code=p_room_code and is_open=true for update;if not found then raise exception 'ROOM_UNAVAILABLE';end if;
 select * into v_existing from public.hokm_room_members where room_code=p_room_code and user_id=p_user_id;
 if found then if v_existing.seat<>v_seat or v_existing.member_type<>'player' then raise exception 'LEAGUE_SEAT_CONFLICT';end if;return jsonb_build_object('ok',true,'seat',v_seat,'memberType','player');end if;
 if (select count(*) from public.hokm_room_members where room_code=p_room_code)>=20 then raise exception 'ROOM_CHAT_FULL';end if;
 insert into public.hokm_room_members(room_code,user_id,seat,member_type) values(p_room_code,p_user_id,v_seat,'player');
 return jsonb_build_object('ok',true,'seat',v_seat,'memberType','player');
end $$;
create or replace function public.hokm_league_fixture_mark_started(p_room_code text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare f public.hokm_league_fixtures%rowtype;n integer;
begin
 select * into f from public.hokm_league_fixtures where room_code=p_room_code for update;if not found then raise exception 'LEAGUE_FIXTURE_NOT_FOUND';end if;
 if f.status='playing' then return jsonb_build_object('ok',true,'duplicate',true,'fixtureId',f.id);end if;
 if f.status<>'scheduled' then raise exception 'LEAGUE_FIXTURE_NOT_STARTABLE';end if;
 select count(*) into n from public.hokm_room_members where room_code=p_room_code and member_type='player';if n<>4 then raise exception 'LEAGUE_NEEDS_FOUR_PLAYERS';end if;
 update public.hokm_league_fixtures set status='playing',started_at=now() where id=f.id;
 return jsonb_build_object('ok',true,'fixtureId',f.id,'startedAt',now());
end $$;
create or replace function public.hokm_league_start_due()
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare s record;started integer:=0;completed integer:=0;result jsonb;
begin
 for s in select id from public.hokm_league_seasons where status='active' and ends_at is not null and ends_at<=now() order by ends_at for update skip locked loop
  update public.hokm_league_fixtures set status='postponed' where season_id=s.id and status='scheduled';
  update public.hokm_rooms r set is_open=false,updated_at=now() from public.hokm_league_fixtures f where f.season_id=s.id and f.status='postponed' and f.room_code=r.code;
  if not exists(select 1 from public.hokm_league_fixtures where season_id=s.id and status='playing') then update public.hokm_league_seasons set status='completed',completed_at=now() where id=s.id;perform public.hokm_league_payout_champion(s.id);completed:=completed+1;end if;
 end loop;
 for s in select x.id from public.hokm_league_seasons x where x.status='registration' and x.auto_start=true and
  ((x.registration_deadline is not null and x.registration_deadline<=now()) or (select count(*) from public.hokm_league_teams t where t.season_id=x.id and t.ready=true)>=x.max_teams)
  and (select count(*) from public.hokm_league_teams t where t.season_id=x.id and t.ready=true)>=x.min_teams order by x.created_at for update skip locked loop
  begin result:=public.hokm_league_start(s.id);started:=started+1;exception when others then raise warning 'league_auto_start_failed % %',s.id,sqlerrm;end;
 end loop;return jsonb_build_object('started',started,'completed',completed);
end $$;
revoke all on function public.hokm_league_room_join(text,text) from public,anon,authenticated;
grant execute on function public.hokm_league_room_join(text,text) to service_role;
revoke all on function public.hokm_league_fixture_mark_started(text) from public,anon,authenticated;
grant execute on function public.hokm_league_fixture_mark_started(text) to service_role;
revoke all on function public.hokm_league_start_due() from public,anon,authenticated;
grant execute on function public.hokm_league_start_due() to service_role;
