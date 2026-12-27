create or replace function public.hokm_reject_orphan_room_action(p_owner_token text,p_room_code text,p_action_row_id bigint,p_reason text default 'room_state_not_found')
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_count integer;
begin
 if p_owner_token is null or p_owner_token !~ '^[a-f0-9]{64}$'
 or p_room_code is null or p_room_code !~ '^[A-Z0-9]{4,16}$'
 or p_action_row_id is null or p_action_row_id<1
 or p_reason not in ('room_state_not_found','player_not_in_restored_room') then
  raise exception 'INVALID_ORPHAN_ACTION_REJECTION';
 end if;
 if not exists(select 1 from public.hokm_runtime_store where singleton=true and owner_token=p_owner_token and lease_until>now()) then
  return jsonb_build_object('rejected',false,'reason','RUNTIME_LEASE_LOST');
 end if;
 update public.hokm_room_actions set processed_at=now(),result=jsonb_build_object('status','rejected','reason',p_reason)
 where id=p_action_row_id and room_code=p_room_code and processed_at is null;
 get diagnostics v_count=row_count;
 return jsonb_build_object('rejected',v_count=1,'duplicate',v_count=0);
end; $$;
revoke all on function public.hokm_reject_orphan_room_action(text,text,bigint,text) from public,anon,authenticated;
grant execute on function public.hokm_reject_orphan_room_action(text,text,bigint,text) to service_role;
