-- Phase 5 · addendum — partial-work note slot on tickets.
-- When a runner exhausts its continue-nudges (max 3) it releases the lease and
-- requeues the ticket with a note for the next donor/runner.
alter table public.tickets add column if not exists runner_note text;
