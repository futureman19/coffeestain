-- Projects as first-class pages (the GoFundMe model). A proposal carries its
-- pitch, who proposed it and an optional link. Eligibility (votes >= threshold)
-- is COMPUTED by the API, never stored, so the threshold stays a knob.
alter table public.apps
  add column if not exists pitch       text not null default '',
  add column if not exists link        text not null default '',
  add column if not exists proposed_by uuid references public.profiles (id) on delete set null;
