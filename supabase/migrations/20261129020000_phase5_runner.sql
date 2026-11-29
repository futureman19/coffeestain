-- Phase 5 · The Runner (Stable tier): runner identity, ticket leases,
-- heartbeat liveness, and the device-code enrollment handshake.
--
-- Auth model: a runner holds a long-lived bearer token (random 32 bytes hex);
-- the DB stores only its SHA-256 hash. Enrollment is device-code style:
--   CLI POST /api/runner/enroll -> {code}; user visits /#runner/<code>,
--   signs in, approves -> server creates the runners row bound to the profile
--   and stashes the plaintext token once; CLI polls /api/runner/poll to fetch it.
-- Leases: one active lease per ticket (unique), TTL-bounded; the reaper
-- (called opportunistically + from the ratelimit Worker's cron) expires them,
-- reopens tickets, marks runners dead after 3 missed heartbeats, and sends
-- the revive email once per death.

create table public.runners (
  id             uuid primary key default gen_random_uuid(),
  profile_id     uuid not null references public.profiles (id) on delete cascade,
  name           text not null default 'brewer',
  token_hash     text not null unique,      -- sha256 hex of the runner token; plaintext never stored
  status         text not null default 'alive' check (status in ('alive', 'dead')),
  revive_sent_at timestamptz,               -- one revive email per death (guard)
  last_heartbeat timestamptz not null default now(),
  created_at     timestamptz not null default now()
);
alter table public.runners enable row level security;
-- server-only: no anon policies (runner tokens/hash are secrets).
create index runners_profile_idx on public.runners (profile_id);
create index runners_status_idx  on public.runners (status);

create table public.runner_enrollments (
  code         text primary key,            -- short URL-safe code shown to the user
  status       text not null default 'pending' check (status in ('pending', 'approved', 'expired')),
  runner_id    uuid references public.runners (id) on delete cascade,
  runner_token text,                        -- set at approve; nulled after the CLI polls it once
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null
);
alter table public.runner_enrollments enable row level security;

create table public.leases (
  id         uuid primary key default gen_random_uuid(),
  ticket_id  text not null unique references public.tickets (id) on delete cascade,
  runner_id  uuid not null references public.runners (id) on delete cascade,
  batch_id   uuid,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
alter table public.leases enable row level security;
create index leases_expires_idx on public.leases (expires_at);
create index leases_runner_idx  on public.leases (runner_id);

-- submissions learn which runner (if any) produced them; merge.mjs copies
-- this into stains.source ('runner' vs 'console') for the wall's provenance mark.
alter table public.submissions
  add column if not exists runner_id uuid references public.runners (id) on delete set null;
