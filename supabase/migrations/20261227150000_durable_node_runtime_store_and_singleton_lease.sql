create table if not exists public.hokm_runtime_store (
  singleton boolean primary key default true check (singleton),
  runtime_data jsonb not null default '{}'::jsonb,
  owner_token text,
  lease_until timestamptz,
  revision bigint not null default 0,
  updated_at timestamptz not null default now()
);
insert into public.hokm_runtime_store(singleton) values(true) on conflict(singleton) do nothing;
alter table public.hokm_runtime_store enable row level security;
revoke all on public.hokm_runtime_store from public,anon,authenticated;
grant select,insert,update,delete on public.hokm_runtime_store to service_role;

create or replace function public.hokm_runtime_claim(p_owner_token text,p_lease_seconds integer default 30)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v public.hokm_runtime_store%rowtype;
begin
  if p_owner_token is null or p_owner_token !~ '^[a-f0-9]{64}$' or p_lease_seconds not between 10 and 60 then raise exception 'INVALID_RUNTIME_LEASE'; end if;
  select * into v from public.hokm_runtime_store where singleton=true for update;
  if v.lease_until is not null and v.lease_until>now() and v.owner_token<>p_owner_token then
    return jsonb_build_object('claimed',false,'leaseUntil',v.lease_until,'revision',v.revision);
  end if;
  update public.hokm_runtime_store set owner_token=p_owner_token,lease_until=now()+make_interval(secs=>p_lease_seconds),updated_at=now()
    where singleton=true returning * into v;
  return jsonb_build_object('claimed',true,'runtimeData',v.runtime_data,'revision',v.revision,'leaseUntil',v.lease_until);
end; $$;

create or replace function public.hokm_runtime_renew(p_owner_token text,p_lease_seconds integer default 30)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if p_owner_token is null or p_owner_token !~ '^[a-f0-9]{64}$' or p_lease_seconds not between 10 and 60 then raise exception 'INVALID_RUNTIME_LEASE'; end if;
  update public.hokm_runtime_store set lease_until=now()+make_interval(secs=>p_lease_seconds),updated_at=now()
    where singleton=true and owner_token=p_owner_token and lease_until>now();
  return found;
end; $$;

create or replace function public.hokm_runtime_store_put(p_owner_token text,p_key text,p_value jsonb)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_revision bigint;
begin
  if p_owner_token is null or p_owner_token !~ '^[a-f0-9]{64}$' or p_key not in ('hub_snapshot','reports')
     or p_value is null or pg_column_size(p_value)>8388608 then raise exception 'INVALID_RUNTIME_WRITE'; end if;
  update public.hokm_runtime_store
    set runtime_data=jsonb_set(runtime_data,array[p_key],p_value,true),revision=revision+1,updated_at=now()
    where singleton=true and owner_token=p_owner_token and lease_until>now()
    returning revision into v_revision;
  if not found then return jsonb_build_object('saved',false,'reason','RUNTIME_LEASE_LOST'); end if;
  return jsonb_build_object('saved',true,'revision',v_revision);
end; $$;

create or replace function public.hokm_runtime_release(p_owner_token text)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
begin
  update public.hokm_runtime_store set owner_token=null,lease_until=null,updated_at=now()
    where singleton=true and owner_token=p_owner_token;
  return found;
end; $$;

revoke all on function public.hokm_runtime_claim(text,integer) from public,anon,authenticated;
revoke all on function public.hokm_runtime_renew(text,integer) from public,anon,authenticated;
revoke all on function public.hokm_runtime_store_put(text,text,jsonb) from public,anon,authenticated;
revoke all on function public.hokm_runtime_release(text) from public,anon,authenticated;
grant execute on function public.hokm_runtime_claim(text,integer) to service_role;
grant execute on function public.hokm_runtime_renew(text,integer) to service_role;
grant execute on function public.hokm_runtime_store_put(text,text,jsonb) to service_role;
grant execute on function public.hokm_runtime_release(text) to service_role;