-- Phase 3 · addendum — contribution source marker ("poured by hand" vs runner/agent)
-- stains.source defaults to 'console' (the paste loop). Phase 5's runner will
-- pass 'runner'; agent-tier receipts will use 'agent'. The wall shows the mark.

alter table public.stains
  add column if not exists source text not null default 'console'
  check (source in ('console', 'runner', 'agent'));

drop view if exists public.wall_entries;
create view public.wall_entries as
  select s.id            as stain_id,
         p.id            as profile_id,
         p.handle        as handle,
         p.avatar_seed   as avatar_seed,
         s.slot_path     as slot_path,
         s.model_name    as model_name,
         s.epoch         as epoch,
         s.commit_hash   as commit_hash,
         s.anchor_txid   as anchor_txid,
         s.size_score    as size_score,
         s.source        as source,
         a.name          as app_name,
         s.created_at    as created_at
  from public.stains s
  join public.profiles p on p.id = s.profile_id
  join public.apps a     on a.id = s.app_id
  where p.handle is not null;

revoke all on public.wall_entries from public;
grant select on public.wall_entries to anon, authenticated;
