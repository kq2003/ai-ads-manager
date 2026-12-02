-- Initial schema for AI Ads Manager (Technical Design, section 2).
-- Nine tables, their constraints and indexes, updated_at triggers, row-level security, table
-- privileges for the server's key, the approve_variant function, and the two Storage buckets.

-- updated_at, kept current by a trigger on every table
create or replace function public.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- brands: one researched store; the brand kit lives on this row
create table public.brands (
  id uuid primary key default gen_random_uuid(),
  store_url text not null unique,
  name text,
  colors jsonb not null default '[]'::jsonb,
  fonts jsonb not null default '{}'::jsonb,
  voice text,
  value_prop text,
  audience text,
  logo_asset_id uuid,
  research_status text not null default 'researching'
    check (research_status in ('researching', 'needs_confirmation', 'ready', 'failed')),
  branding_raw jsonb,
  homepage_text text,          -- trimmed homepage text saved by research; read by Suggest with AI
  currency text,               -- ISO code of the store's prices, when the store publishes it
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- assets: stored files that aren't ads (logo, font, copied product photo, guide image)
create table public.assets (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id) on delete cascade,
  kind text not null check (kind in ('logo', 'font', 'product_photo', 'guide_image')),
  storage_path text not null,
  source_url text,
  mime_type text,
  file_name text,              -- the uploaded file's original name
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.brands
  add constraint brands_logo_asset_id_fkey
  foreign key (logo_asset_id) references public.assets (id) on delete set null;

-- products: the whole catalog (products with a photo)
create table public.products (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id) on delete cascade,
  source text not null check (source in ('shopify', 'page')),
  external_id text not null,
  title text not null,
  description text,
  url text,
  price numeric(12, 2),
  compare_at_price numeric(12, 2),
  currency text,
  available boolean not null default true,
  image_urls jsonb not null default '[]'::jsonb,
  synced_at timestamptz not null default now(),
  archived_at timestamptz,     -- set by Research again when the product left the store; ads keep it
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (brand_id, source, external_id)
);

-- sessions: one chat (ChatGPT-style). A brand has any number; each holds any number of campaigns.
create table public.sessions (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id) on delete cascade,
  title text,
  title_set_by text check (title_set_by in ('model', 'user')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- campaigns: products + goal + offer + CTA + style template (+ optional guide image)
create table public.campaigns (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id) on delete cascade,
  session_id uuid not null references public.sessions (id) on delete cascade,
  name text not null,
  goal text,
  offer text,
  cta text not null default 'Shop now',
  style_template text not null default 'lifestyle',
  guide_asset_id uuid references public.assets (id) on delete set null,
  guide_strength text check (guide_strength in ('loose', 'balanced', 'close')),
  generating_since timestamptz, -- claim: set by one conditional update, so one run at a time
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- campaign_products: join table between campaigns and products
create table public.campaign_products (
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  product_id uuid not null references public.products (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (campaign_id, product_id)
);

-- ads: one idea (product + angle + headline + CTA)
create table public.ads (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  product_id uuid not null references public.products (id) on delete cascade,
  angle text not null,
  headline text not null,
  cta text not null,
  generating_since timestamptz, -- claim for regenerating this ad, like campaigns.generating_since
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ad_variants: one rendered image of an ad (v1, v2, ...)
create table public.ad_variants (
  id uuid primary key default gen_random_uuid(),
  ad_id uuid not null references public.ads (id) on delete cascade,
  parent_variant_id uuid references public.ad_variants (id) on delete set null,
  version integer not null check (version >= 1),
  headline text not null,
  cta text not null,
  text_mode text not null default 'code' check (text_mode in ('code', 'model')),
  prompt text,
  model text,
  scene_path text,
  image_path text,
  feedback text,
  status text not null default 'generating'
    check (status in ('generating', 'draft', 'approved', 'rejected', 'failed')),
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (ad_id, version)
);

-- At most one approved variant per ad, enforced by the database.
create unique index ad_variants_one_approved_per_ad
  on public.ad_variants (ad_id) where status = 'approved';

-- chat_messages: one row per AI SDK message; id is the SDK's message id, saved by upsert
create table public.chat_messages (
  id text primary key,
  session_id uuid not null references public.sessions (id) on delete cascade,
  message jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Indexes on every foreign key column (Supabase's Performance Advisor flags unindexed ones)
create index brands_logo_asset_id_idx on public.brands (logo_asset_id);
create index assets_brand_id_idx on public.assets (brand_id);
create index products_brand_id_idx on public.products (brand_id);
create index sessions_brand_id_idx on public.sessions (brand_id);
create index sessions_updated_at_idx on public.sessions (updated_at desc);
create index campaigns_brand_id_idx on public.campaigns (brand_id);
create index campaigns_session_id_idx on public.campaigns (session_id);
create index campaigns_guide_asset_id_idx on public.campaigns (guide_asset_id);
create index campaign_products_product_id_idx on public.campaign_products (product_id);
create index ads_campaign_id_idx on public.ads (campaign_id);
create index ads_product_id_idx on public.ads (product_id);
create index ad_variants_ad_id_idx on public.ad_variants (ad_id);
create index ad_variants_parent_variant_id_idx on public.ad_variants (parent_variant_id);
create index ad_variants_created_at_idx on public.ad_variants (created_at);
create index chat_messages_session_id_created_at_idx on public.chat_messages (session_id, created_at);

-- updated_at triggers
do $$
declare t text;
begin
  foreach t in array array['brands', 'assets', 'products', 'sessions', 'campaigns', 'campaign_products',
                           'ads', 'ad_variants', 'chat_messages'] loop
    execute format(
      'create trigger %I_set_updated_at before update on public.%I
       for each row execute function public.set_updated_at()', t, t);
  end loop;
end;
$$;

-- Row-level security on every table, with no policies: the publishable key gets no rows;
-- the server's secret key (service_role, which bypasses RLS) still works.
alter table public.brands enable row level security;
alter table public.assets enable row level security;
alter table public.products enable row level security;
alter table public.sessions enable row level security;
alter table public.campaigns enable row level security;
alter table public.campaign_products enable row level security;
alter table public.ads enable row level security;
alter table public.ad_variants enable row level security;
alter table public.chat_messages enable row level security;

-- Table privileges for the server's key. A local `supabase start` grants these by default, but a
-- hosted project may not: without them every query from the server fails with "permission denied"
-- (found 12-02 on the cloud project). Only service_role gets them; RLS keeps the other keys out.
grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to service_role;

-- approve_variant: approves one variant and un-approves the ad's previous winner in one call.
-- supabase-js has no transaction API, so the review service calls this with rpc().
-- Locking the ad row makes two concurrent approvals for the same ad run one after the other.
create or replace function public.approve_variant(p_variant_id uuid) returns void
language plpgsql
set search_path = public
as $$
declare
  v_ad_id uuid;
begin
  select ad_id into v_ad_id from public.ad_variants where id = p_variant_id;
  if v_ad_id is null then
    raise exception 'variant % not found', p_variant_id using errcode = 'P0002';
  end if;

  perform 1 from public.ads where id = v_ad_id for update;

  update public.ad_variants
     set status = 'draft'
   where ad_id = v_ad_id and status = 'approved' and id <> p_variant_id;

  update public.ad_variants
     set status = 'approved'
   where id = p_variant_id;
end;
$$;

revoke execute on function public.approve_variant(uuid) from public, anon, authenticated;
grant execute on function public.approve_variant(uuid) to service_role;

-- Storage buckets: ads (public: final PNGs and scenes), assets (private: logos, fonts, guide images).
insert into storage.buckets (id, name, public)
values ('ads', 'ads', true), ('assets', 'assets', false)
on conflict (id) do nothing;
