-- Phase 3 · Identity, Glory, Voting
-- Adds: handle registration (unique + typosquat guard), auto-profile on signup,
-- public wall reads (no email leak), and per-identity voting (ghost weight 0).
--
-- Design notes:
--   * profiles.id == auth.uid() (classic Supabase pattern) so RLS/claim map cleanly.
--   * handle stored lowercase; unique via lower() functional index.
--   * Typosquat: levenshtein distance <=1 against any existing handle is rejected
--     (fuzzystrmatch). Short handles are the risk; we guard ALL handles uniformly.
--   * Wall reads go through views that expose public fields only — never email.
--   * Voting is one row per (app, identity). A signed-in profile vote weighs 1;
--     a ghost vote weighs 0 until the ghost claims a handle (then it is upgraded).

-- ---------- extensions ----------
create extension if not exists fuzzystrmatch;

-- ---------- profiles: identity ----------
-- handle may be NULL until the user registers it (profile row is auto-created on
-- signup so the claim flow has something to attach stains to).
alter table public.profiles alter column handle drop not null;
create unique index if not exists profiles_handle_lower_uniq on public.profiles (lower(handle));

-- auto-create a profile row when an auth user is created (id = auth.uid()).
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, avatar_seed)
  values (new.id, new.email, encode(sha256(new.id::text::bytea), 'hex'))
  on conflict (id) do update set email = excluded.email;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- register_handle: the ONLY way to set/change a handle; enforces format,
-- case-insensitive uniqueness and the typosquat guard. Requires auth.uid().
create or replace function public.register_handle(p_handle text)
returns public.profiles
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  h text := lower(btrim(coalesce(p_handle, '')));
  clash text;
  prof public.profiles;
begin
  if uid is null then
    raise exception 'auth required';
  end if;
  if h !~ '^[a-z0-9_]{3,24}$' then
    raise exception 'handle must be 3-24 chars: lowercase letters, digits, underscore';
  end if;
  -- exact (case-insensitive) clash, ignoring our own row
  select p.handle into clash from public.profiles p
    where lower(p.handle) = h and p.id <> uid limit 1;
  if clash is not null then
    raise exception 'handle already taken';
  end if;
  -- typosquat: within edit distance 1 of any OTHER registered handle
  select p.handle into clash from public.profiles p
    where p.id <> uid and p.handle is not null
      and levenshtein(p.handle, h) <= 1
    limit 1;
  if clash is not null then
    raise exception 'handle too similar to an existing one (possible typosquat)';
  end if;

  insert into public.profiles (id, handle)
  values (uid, h)
  on conflict (id) do update set handle = excluded.handle
  returning * into prof;
  return prof;
end;
$$;

revoke execute on function public.register_handle(text) from public;
grant execute on function public.register_handle(text) to authenticated;

-- ---------- public read views (no email ever) ----------
create or replace view public.profiles_public as
  select id, handle, avatar_seed, created_at
  from public.profiles
  where handle is not null;

create or replace view public.wall_entries as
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
         a.name          as app_name,
         s.created_at    as created_at
  from public.stains s
  join public.profiles p on p.id = s.profile_id
  join public.apps a     on a.id = s.app_id
  where p.handle is not null;

revoke all on public.profiles_public, public.wall_entries from public;
grant select on public.profiles_public, public.wall_entries to anon, authenticated;

-- ---------- voting: one per identity, ghost weight 0 ----------
create table public.votes (
  id          uuid primary key default gen_random_uuid(),
  app_id      uuid not null references public.apps (id) on delete cascade,
  profile_id  uuid references public.profiles (id) on delete cascade,
  guest_key   text,                       -- opaque per-guest key (cookie/ls) when anonymous
  weight      integer not null default 0 check (weight in (0, 1)),
  created_at  timestamptz not null default now()
);
alter table public.votes enable row level security;
-- no anon policies; votes are written only via the security-definer RPC and
-- counted publicly through apps.votes.
create unique index votes_one_per_profile on public.votes (app_id, profile_id) where profile_id is not null;
create unique index votes_one_per_guest   on public.votes (app_id, guest_key)   where profile_id is null and guest_key is not null;

-- cast_vote: idempotent per identity. Signed-in => weight 1 (and upgrades any
-- prior ghost vote for the same person if they pass their guest_key).
create or replace function public.cast_vote(p_app uuid, p_guest_key text default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  total integer;
begin
  if p_app is null then
    raise exception 'app required';
  end if;

  if uid is not null then
    -- fold any previous ghost vote by this key into the profile vote
    if p_guest_key is not null then
      delete from public.votes
        where app_id = p_app and profile_id is null and guest_key = p_guest_key;
    end if;
    insert into public.votes (app_id, profile_id, weight)
      values (p_app, uid, 1)
      on conflict (app_id, profile_id) where profile_id is not null
      do update set weight = 1;
  else
    if p_guest_key is null or btrim(p_guest_key) = '' then
      raise exception 'guest_key required for anonymous vote';
    end if;
    insert into public.votes (app_id, guest_key, weight)
      values (p_app, p_guest_key, 0)
      on conflict (app_id, guest_key) where profile_id is null and guest_key is not null
      do nothing;
  end if;

  -- recount the public tally (only weight-1 votes count)
  select coalesce(sum(weight), 0)::integer into total
    from public.votes where app_id = p_app;
  update public.apps set votes = total where id = p_app;
  return total;
end;
$$;

revoke execute on function public.cast_vote(uuid, text) from public;
grant execute on function public.cast_vote(uuid, text) to anon, authenticated;

-- recount existing apps.votes from the new table (all zero at migration time).
update public.apps a set votes = coalesce((select sum(weight) from public.votes v where v.app_id = a.id), 0)::integer;
