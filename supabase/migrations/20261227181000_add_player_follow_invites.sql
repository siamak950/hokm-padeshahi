-- Persistent, expiring player-to-player game invitations.
create table if not exists public.hokm_player_invites(
 id uuid primary key default gen_random_uuid(),
 sender_id text not null references public.hokm_users(id) on delete cascade,
 recipient_id text not null references public.hokm_users(id) on delete cascade,
 room_code text,
 status text not null default 'pending' check(status in ('pending','accepted','declined','expired')),
 created_at timestamptz not null default now(),responded_at timestamptz,
 expires_at timestamptz not null default (now()+interval '24 hours'),
 check(sender_id<>recipient_id)
);
create unique index if not exists hokm_player_invites_pending_unique
 on public.hokm_player_invites(sender_id,recipient_id,coalesce(room_code,'')) where status='pending';
create index if not exists hokm_player_invites_recipient_idx
 on public.hokm_player_invites(recipient_id,status,created_at desc);
alter table public.hokm_player_invites enable row level security;
revoke all on public.hokm_player_invites from public,anon,authenticated;
grant all on public.hokm_player_invites to service_role;
