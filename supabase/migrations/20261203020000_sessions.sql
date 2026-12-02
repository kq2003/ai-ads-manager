-- Sessions (Kai, 12-02): one chat each, like a ChatGPT conversation. A brand has any number; each
-- holds its chat messages and any number of campaigns. The brand kit and products stay on the brand,
-- shared by all its sessions. Deleting a session removes its chat and campaigns (and their ads).
create table public.sessions (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id) on delete cascade,
  title text,
  title_set_by text check (title_set_by in ('model', 'user')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index sessions_brand_id_idx on public.sessions (brand_id);
create index sessions_updated_at_idx on public.sessions (updated_at desc);
create trigger sessions_set_updated_at before update on public.sessions
  for each row execute function public.set_updated_at();
alter table public.sessions enable row level security;

alter table public.chat_messages add column session_id uuid references public.sessions (id) on delete cascade;
alter table public.campaigns add column session_id uuid; -- foreign key below, together with brand_id

-- Existing data: one session per brand that already has a chat or campaigns, holding all of them.
insert into public.sessions (brand_id, title, created_at)
select b.id, coalesce(b.name, b.store_url), b.created_at
  from public.brands b
 where exists (select 1 from public.chat_messages m where m.brand_id = b.id)
    or exists (select 1 from public.campaigns c where c.brand_id = b.id);

update public.chat_messages m set session_id = s.id from public.sessions s where s.brand_id = m.brand_id;
update public.campaigns c set session_id = s.id from public.sessions s where s.brand_id = c.brand_id;

alter table public.chat_messages alter column session_id set not null;
alter table public.campaigns alter column session_id set not null;

-- A message's brand is its session's brand (Technical Design section 2).
drop index public.chat_messages_brand_id_created_at_idx;
alter table public.chat_messages drop column brand_id;
create index chat_messages_session_id_created_at_idx on public.chat_messages (session_id, created_at);
create index campaigns_session_id_brand_id_idx on public.campaigns (session_id, brand_id);

-- A campaign's store is its session's store: the database refuses one that disagrees, so the two
-- delete cascades (store → campaigns, session → campaigns) always act on the same rows.
alter table public.sessions add constraint sessions_id_brand_id_unique unique (id, brand_id);
alter table public.campaigns add constraint campaigns_session_brand_fkey
  foreign key (session_id, brand_id) references public.sessions (id, brand_id) on delete cascade;
