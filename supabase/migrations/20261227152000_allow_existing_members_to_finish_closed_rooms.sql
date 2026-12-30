create or replace function public.hokm_claim_room_engine(p_room_code text,p_worker_id text,p_lease_seconds integer default 20)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v public.hokm_rooms%rowtype;
begin
 if p_room_code is null or p_room_code !~ '^[A-Z0-9]{4,16}$'
 or p_worker_id is null or p_worker_id !~ '^[A-Za-z0-9_-]{16,100}$'
 or p_lease_seconds is null or p_lease_seconds not between 5 and 60 then
  raise exception 'INVALID_ENGINE_LEASE';
 end if;
 select * into v from public.hokm_rooms where code=p_room_code for update;
 if not found then raise exception 'ROOM_UNAVAILABLE'; end if;
 if v.engine_lease_until is not null and v.engine_lease_until>now() and v.engine_owner<>p_worker_id then
  return jsonb_build_object('claimed',false,'leaseUntil',v.engine_lease_until,'version',v.state_version);
 end if;
 update public.hokm_rooms set engine_owner=p_worker_id,engine_lease_until=now()+make_interval(secs=>p_lease_seconds)
 where code=p_room_code returning * into v;
 return jsonb_build_object('claimed',true,'state',v.state,'version',v.state_version,'leaseUntil',v.engine_lease_until);
end; $$;

create or replace function public.hokm_submit_room_action(
 p_room_code text,p_user_id text,p_action_id text,p_action_type text,p_payload jsonb default '{}'::jsonb
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_id bigint;v_inserted integer;v_existing_type text;v_existing_payload jsonb;
begin
 if p_room_code is null or p_room_code !~ '^[A-Z0-9]{4,16}$'
 or p_user_id is null or length(p_user_id)>64
 or p_action_id is null or p_action_id !~ '^[A-Za-z0-9_-]{12,80}$'
 or p_action_type not in ('ready','start','vote','chat','pm','coinreq','report','trump','play')
 or jsonb_typeof(coalesce(p_payload,'{}'::jsonb))<>'object'
 or pg_column_size(coalesce(p_payload,'{}'::jsonb))>16384 then
  raise exception 'INVALID_ROOM_ACTION';
 end if;
 perform 1 from public.hokm_rooms where code=p_room_code for update;
 if not found then raise exception 'ROOM_UNAVAILABLE'; end if;
 if not exists(select 1 from public.hokm_room_members where room_code=p_room_code and user_id=p_user_id and member_type in ('player','host')) then
  raise exception 'ROOM_MEMBERSHIP_REQUIRED';
 end if;
 insert into public.hokm_room_actions(room_code,user_id,action_id,action_type,payload)
 values(p_room_code,p_user_id,p_action_id,p_action_type,coalesce(p_payload,'{}'::jsonb))
 on conflict(room_code,user_id,action_id) do nothing;
 get diagnostics v_inserted=row_count;
 select id,action_type,payload into v_id,v_existing_type,v_existing_payload
 from public.hokm_room_actions where room_code=p_room_code and user_id=p_user_id and action_id=p_action_id;
 if v_inserted=0 and (v_existing_type<>p_action_type or v_existing_payload<>coalesce(p_payload,'{}'::jsonb)) then
  raise exception 'ROOM_ACTION_ID_CONFLICT';
 end if;
 return jsonb_build_object('ok',true,'actionId',p_action_id,'sequence',v_id,'duplicate',v_inserted=0);
end; $$;
revoke all on function public.hokm_claim_room_engine(text,text,integer) from public,anon,authenticated;
grant execute on function public.hokm_claim_room_engine(text,text,integer) to service_role;
revoke all on function public.hokm_submit_room_action(text,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.hokm_submit_room_action(text,text,text,text,jsonb) to service_role;
