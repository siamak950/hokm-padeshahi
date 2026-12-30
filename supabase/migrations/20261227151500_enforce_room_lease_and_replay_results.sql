create or replace function public.hokm_runtime_commit_room_action(
 p_owner_token text,p_room_code text,p_action_row_id bigint,p_runtime_snapshot jsonb,p_room_state jsonb,p_result jsonb default '{}'::jsonb
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_revision bigint;v_version bigint;v_action public.hokm_room_actions%rowtype;
begin
 if p_owner_token is null or p_owner_token !~ '^[a-f0-9]{64}$'
 or p_room_code is null or p_room_code !~ '^[A-Z0-9]{4,16}$'
 or p_action_row_id is null or p_action_row_id<1
 or jsonb_typeof(p_runtime_snapshot)<>'object' or pg_column_size(p_runtime_snapshot)>8388608
 or jsonb_typeof(p_room_state)<>'object' or pg_column_size(p_room_state)>262144
 or jsonb_typeof(coalesce(p_result,'{}'::jsonb))<>'object' or pg_column_size(coalesce(p_result,'{}'::jsonb))>8192
 then raise exception 'INVALID_RUNTIME_ACTION_COMMIT'; end if;
 select * into v_action from public.hokm_room_actions
 where id=p_action_row_id and room_code=p_room_code for update;
 if not found then raise exception 'ROOM_ACTION_NOT_FOUND'; end if;
 if v_action.processed_at is not null then
  return jsonb_build_object('committed',true,'duplicate',true,'version',v_action.state_version);
 end if;
 update public.hokm_runtime_store
 set runtime_data=jsonb_set(runtime_data,'{hub_snapshot}',p_runtime_snapshot,true),
 revision=revision+1,updated_at=now()
 where singleton=true and owner_token=p_owner_token and lease_until>now()
 returning revision into v_revision;
 if not found then return jsonb_build_object('committed',false,'reason','RUNTIME_LEASE_LOST'); end if;
 update public.hokm_rooms set state=p_room_state,state_version=state_version+1,updated_at=now()
 where code=p_room_code and engine_owner=p_owner_token and engine_lease_until>now()
 returning state_version into v_version;
 if not found then raise exception 'ROOM_ENGINE_LEASE_LOST'; end if;
 update public.hokm_room_actions set processed_at=now(),state_version=v_version,result=coalesce(p_result,'{}'::jsonb)
 where id=p_action_row_id and room_code=p_room_code and processed_at is null;
 return jsonb_build_object('committed',true,'duplicate',false,'version',v_version,'revision',v_revision);
end; $$;
revoke all on function public.hokm_runtime_commit_room_action(text,text,bigint,jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.hokm_runtime_commit_room_action(text,text,bigint,jsonb,jsonb,jsonb) to service_role;
