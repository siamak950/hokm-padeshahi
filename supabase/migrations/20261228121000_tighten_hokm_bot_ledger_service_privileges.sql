revoke all on table public.hokm_bot_seats, public.hokm_bot_ledger from service_role;
grant select,insert,update on public.hokm_bot_seats to service_role;
grant select,insert on public.hokm_bot_ledger to service_role;
revoke all on function public.hokm_apply_bot_ledger_batch(jsonb) from public,anon,authenticated;
grant execute on function public.hokm_apply_bot_ledger_batch(jsonb) to service_role;
