-- Coffeestain Phase 1 · Task 1.1 — queue + paste-loop schema
-- Plan: .hermes/plans/2026-11-27_204040-coffeestain-mvp.md
--
-- Security posture:
--   * RLS enabled on ALL tables.
--   * anon/authenticated get SELECT-only on the public-interest tables
--     (apps, tickets, stains). Everything else is denied by default.
--   * ALL writes go through the server API using the service_role key
--     (service_role bypasses RLS; the API does its own validation + rate limiting).
--   * submissions hold claim_tokens and profiles hold emails → never anon-readable.

-- ============ apps ============
create table public.apps (
  id          uuid primary key default gen_random_uuid(),
  name        text not null unique,
  description text not null default '',
  status      text not null default 'proposed'
              check (status in ('proposed', 'active', 'shipped')),
  votes       integer not null default 0 check (votes >= 0),
  created_at  timestamptz not null default now()
);
alter table public.apps enable row level security;
create policy "apps publicly readable"
  on public.apps for select to anon, authenticated using (true);
create index apps_status_idx on public.apps (status);

-- ============ tickets ============
-- id is a short human-visible string (e.g. 'CS-001'): it travels inside the
-- <stain id="..."> envelope a donor pastes back, so it must be copyable.
create table public.tickets (
  id            text primary key,
  app_id        uuid not null references public.apps (id) on delete cascade,
  slot_path     text not null,
  spec_md       text not null,
  design_tokens jsonb not null default '{}'::jsonb,
  status        text not null default 'open'
                check (status in ('open', 'claimed', 'submitted', 'merged', 'rejected')),
  batch_id      uuid,
  created_at    timestamptz not null default now(),
  unique (app_id, slot_path)
);
alter table public.tickets enable row level security;
create policy "tickets publicly readable"
  on public.tickets for select to anon, authenticated using (true);
create index tickets_status_idx on public.tickets (status);
create index tickets_app_idx    on public.tickets (app_id);
create index tickets_batch_idx  on public.tickets (batch_id);

-- ============ submissions ============
-- claim_token is a bearer secret for later glory adoption → table is server-only.
create table public.submissions (
  id             uuid primary key default gen_random_uuid(),
  ticket_id      text not null references public.tickets (id) on delete cascade,
  stain_envelope text not null,
  model_name     text,
  summary        text,
  claim_token    uuid not null default gen_random_uuid(),
  status         text not null default 'received'
                 check (status in ('received', 'validated', 'pr_opened', 'merged', 'rejected')),
  qa_results     jsonb,
  pr_number      integer,
  created_at     timestamptz not null default now()
);
alter table public.submissions enable row level security;
-- intentionally NO anon policies
create index submissions_ticket_idx on public.submissions (ticket_id);
create index submissions_claim_idx  on public.submissions (claim_token);
create index submissions_status_idx on public.submissions (status);

-- ============ profiles (Phase 2 identity — table created now per plan) ============
create table public.profiles (
  id          uuid primary key default gen_random_uuid(),
  handle      text not null unique,
  avatar_seed text,
  email       text unique,          -- magic-link identity ref, Phase 2
  created_at  timestamptz not null default now()
);
alter table public.profiles enable row level security;
-- intentionally NO anon policies (email privacy); server-only until Phase 2

-- ============ stains ============
create table public.stains (
  id            uuid primary key default gen_random_uuid(),
  profile_id    uuid references public.profiles (id) on delete set null,
  submission_id uuid references public.submissions (id) on delete set null,
  app_id        uuid not null references public.apps (id) on delete cascade,
  slot_path     text not null,
  model_name    text,
  epoch         integer not null default 0,
  commit_hash   text,
  anchor_txid   text,                -- BSV txid; null until anchored (Phase 4)
  size_score    integer not null default 0 check (size_score >= 0),
  created_at    timestamptz not null default now()
);
alter table public.stains enable row level security;
create policy "stains publicly readable"
  on public.stains for select to anon, authenticated using (true);
create index stains_app_idx     on public.stains (app_id);
create index stains_profile_idx on public.stains (profile_id);
create index stains_epoch_idx   on public.stains (app_id, epoch);
