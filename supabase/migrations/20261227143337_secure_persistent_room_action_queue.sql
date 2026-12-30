create or replace function public.hokm_submit_room_action(
  p_room_code text,
  p_user_id text,
  p_action_id text,
  p_action_type text,
  p_payload jsonb default '{}'::jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_open boolean;
  v_id bigint;
  v_inserted integer;
begin
  if p_room_code is null or p_room_code !~ '^[A-Z0-9]{4,16}$'
     or p_user_id is null or length(p_user_id) > 64
     or p_action_id is null or p_action_id !~ '^[A-Za-z0-9_-]{12,80}$'
     or p_action_type not in (
       'join','open','giftroom','unwatch','watch','rinv','rchat','rk','rban',
       'rmute','rdep','ri','rq','ra','rs','rg','rd','rcup','rcd','rcm',
       'rstop','rclose','rdel','leave','ready','start','vote','chat','pm',
       'gift','coinreq','report','trump','play'
     )
     or jsonb_typeof(coalesce(p_payload,'{}'::jsonb)) <> 'object'
     or pg_column_size(coalesce(p_payload,'{}'::jsonb)) > 16384 then
    raise exception 'INVALID_ROOM_ACTION';
  end if;

  select is_open into v_open
  from public.hokm_rooms
  where code = p_room_code
  for update;

  if not found or not v_open then raise exception 'ROOM_UNAVAILABLE'; end if;

  if not exists (
    select 1 from public.hokm_room_members
    where room_code = p_room_code and user_id = p_user_id
      and member_type in ('player','host')
  ) then
    raise exception 'ROOM_MEMBERSHIP_REQUIRED';
  end if;

  insert into public.hokm_room_actions
    (room_code,user_id,action_id,action_type,payload)
  values
    (p_room_code,p_user_id,p_action_id,p_action_type,coalesce(p_payload,'{}'::jsonb))
  on conflict (room_code,user_id,action_id) do nothing;

  get diagnostics v_inserted = row_count;

  select id into v_id
  from public.hokm_room_actions
  where room_code=p_room_code and user_id=p_user_id and action_id=p_action_id;

  return jsonb_build_object(
    'ok', true,
    'actionId', p_action_id,
    'sequence', v_id,
    'duplicate', v_inserted = 0
  );
end;
$$;

revoke all on function public.hokm_submit_room_action(text,text,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.hokm_submit_room_action(text,text,text,text,jsonb) to service_role;
