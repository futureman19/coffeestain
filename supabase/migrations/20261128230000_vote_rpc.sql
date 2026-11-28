-- Phase 1 · migration 2 — vote RPC + stale-claim recovery
-- increment_votes: the only write anon may trigger (single-effect, security definer).
-- claimed_at: lets GET /api/batch reopen batches abandoned by donors.

alter table public.tickets add column if not exists claimed_at timestamptz;

create or replace function public.increment_votes(p_app uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v integer;
begin
  update public.apps set votes = votes + 1 where id = p_app returning votes into v;
  return v;
end;
$$;

revoke execute on function public.increment_votes(uuid) from public;
grant execute on function public.increment_votes(uuid) to anon, authenticated, service_role;
