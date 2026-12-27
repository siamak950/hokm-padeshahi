alter table public.hokm_rooms
  add column if not exists state_version bigint not null default 0,
  add column if not exists engine_owner text,
  add column if not exists engine_lease_until timestamptz;
alter table public.hokm_room_actions
  add column if not exists processed_at timestamptz,
  add column if not exists result jsonb,
  add column if not exists state_version bigint;
create index if not exists hokm_room_actions_pending_idx
  on public.hokm_room_actions(room_code,id) where processed_at is null;

create or replace function public.hokm_claim_room_engine(p_room_code text,p_worker_id text,p_lease_seconds integer default 20)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v public.hokm_rooms%rowtype;
begin
  if p_room_code is null or p_room_code !~ '^[A-Z0-9]{4,16}$' or p_worker_id is null or p_worker_id !~ '^[A-Za-z0-9_-]{16,100}$' or p_lease_seconds is null or p_lease_seconds not between 5 and 60 then raise exception 'INVALID_ENGINE_LEASE'; end if;
  select * into v from public.hokm_rooms where code=p_room_code for update;
  if not found or not v.is_open then raise exception 'ROOM_UNAVAILABLE'; end if;
  if v.engine_lease_until is not null and v.engine_lease_until>now() and v.engine_owner<>p_worker_id then
    return jsonb_build_object('claimed',false,'leaseUntil',v.engine_lease_until,'version',v.state_version);
  end if;
  update public.hokm_rooms set engine_owner=p_worker_id,engine_lease_until=now()+make_interval(secs=>p_lease_seconds) where code=p_room_code returning * into v;
  return jsonb_build_object('claimed',true,'state',v.state,'version',v.state_version,'leaseUntil',v.engine_lease_until);
end; $$;

create or replace function public.hokm_commit_room_state(p_room_code text,p_worker_id text,p_expected_version bigint,p_new_state jsonb,p_processed_action_ids bigint[] default '{}'::bigint[])
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_version bigint;v_count integer:=0;
begin
  if p_room_code is null or p_room_code !~ '^[A-Z0-9]{4,16}$' or p_worker_id is null or p_worker_id !~ '^[A-Za-z0-9_-]{16,100}$' or p_expected_version is null or p_expected_version<0 or jsonb_typeof(p_new_state)<>'object' or pg_column_size(p_new_state)>262144 or coalesce(array_length(p_processed_action_ids,1),0)>100 then raise exception 'INVALID_ENGINE_COMMIT'; end if;
  update public.hokm_rooms set state=p_new_state,state_version=state_version+1,updated_at=now()
    where code=p_room_code and engine_owner=p_worker_id and engine_lease_until>now() and state_version=p_expected_version returning state_version into v_version;
  if not found then return jsonb_build_object('committed',false,'reason','LEASE_OR_VERSION_CONFLICT'); end if;
  if coalesce(array_length(p_processed_action_ids,1),0)>0 then
    update public.hokm_room_actions set processed_at=now(),state_version=v_version
      where room_code=p_room_code and id=any(p_processed_action_ids) and processed_at is null;
    get diagnostics v_count=row_count;
  end if;
  return jsonb_build_object('committed',true,'version',v_version,'processed',v_count);
end; $$;
revoke all on function public.hokm_claim_room_engine(text,text,integer) from public,anon,authenticated;
revoke all on function public.hokm_commit_room_state(text,text,bigint,jsonb,bigint[]) from public,anon,authenticated;
grant execute on function public.hokm_claim_room_engine(text,text,integer) to service_role;
grant execute on function public.hokm_commit_room_state(text,text,bigint,jsonb,bigint[]) to service_role;
