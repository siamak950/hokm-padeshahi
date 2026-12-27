create table if not exists public.hokm_room_channels (
  room_code text primary key references public.hokm_rooms(code) on delete cascade,
  channel_key text not null check (channel_key ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default now()
);
alter table public.hokm_room_channels enable row level security;
revoke all on public.hokm_room_channels from public, anon, authenticated;
grant select,insert,update,delete on public.hokm_room_channels to service_role;

create or replace function public.hokm_ensure_room_channel(p_room_code text,p_user_id text,p_channel_key text)
returns text language plpgsql security definer set search_path=public,pg_temp as $$
declare v_key text;
begin
  if p_room_code is null or p_room_code !~ '^[A-Z0-9]{4,16}$' or p_user_id is null or p_channel_key is null or p_channel_key !~ '^[a-f0-9]{64}$' then raise exception 'INVALID_ROOM_CHANNEL'; end if;
  if not exists(select 1 from public.hokm_room_members where room_code=p_room_code and user_id=p_user_id) then raise exception 'ROOM_MEMBERSHIP_REQUIRED'; end if;
  insert into public.hokm_room_channels(room_code,channel_key) values(p_room_code,p_channel_key) on conflict(room_code) do nothing;
  select channel_key into v_key from public.hokm_room_channels where room_code=p_room_code;
  return v_key;
end; $$;
revoke all on function public.hokm_ensure_room_channel(text,text,text) from public,anon,authenticated;
grant execute on function public.hokm_ensure_room_channel(text,text,text) to service_role;

create or replace function public.hokm_broadcast_room_action()
returns trigger language plpgsql security definer set search_path=public,realtime,pg_temp as $$
declare v_key text;
begin
  select channel_key into v_key from public.hokm_room_channels where room_code=new.room_code;
  if v_key is not null then
    begin
      perform realtime.send(jsonb_build_object('sequence',new.id,'actionId',new.action_id,'actionType',new.action_type,'userId',new.user_id,'createdAt',new.created_at),'room_action','hokm-room:'||new.room_code||':'||v_key,false);
    exception when others then raise warning 'room broadcast failed for room %',new.room_code; end;
  end if;
  return new;
end; $$;
revoke all on function public.hokm_broadcast_room_action() from public,anon,authenticated;
drop trigger if exists hokm_room_action_broadcast on public.hokm_room_actions;
create trigger hokm_room_action_broadcast after insert on public.hokm_room_actions for each row execute function public.hokm_broadcast_room_action();
