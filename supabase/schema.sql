-- Godzilla Cinegraph — Supabase schema
-- Run this in the Supabase SQL editor (or `supabase db push`).
-- Every statement is idempotent (if not exists / create or replace / drop
-- policy first), so the whole file can be re-run on a live database.

-- ============ ext ============
create extension if not exists "pgcrypto";

-- ============ timestamps ============
-- updated_at follows every change made through the admin panel or the REST API.
create or replace function set_updated_at() returns trigger as $$
  begin
    new.updated_at = now();
    return new;
  end;
$$ language plpgsql;

-- ============ tables ============

-- key/value site configuration, editable from the admin panel.
-- 'site' is the singleton row general settings (currency, phone, email, toggles…)
create table if not exists site_config (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);

-- store products (catalog seeded from the original site; editable from admin).
create table if not exists products (
  id          text primary key,                 -- e.g. 'artwork'
  category    text not null check (category in ('graphic','logo','web')),
  name        text not null,
  tagline     text not null default '',
  note        text,
  icon        text not null default 'Package',
  active      boolean not null default true,
  sort        integer not null default 0,
  pricing    jsonb not null default '{}'::jsonb,   -- {kind: flat|unit|tiered|bundle, standard, ...}
  created_at timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
-- A bundle product's pricing holds {kind:'bundle', standard, items:[ids]}.
-- The check keeps the four pricing kinds the shared pricing engine knows.
alter table products drop constraint if exists products_pricing_kind_check;
alter table products add constraint products_pricing_kind_check
  check ((pricing->>'kind') is null or (pricing->>'kind') in ('flat','unit','tiered','bundle'));

-- customer orders: one row per submitted package/contact enquiry.
create table if not exists orders (
  id           uuid primary key default gen_random_uuid(),
  kind         text not null default 'package', -- 'package' | 'contact'
  customer_name  text not null,
  email        text not null,
  phone        text,
  message      text,
  items        jsonb not null default '[]',     -- [{productId, name, qty, unitPrice, total}]
  total        numeric(12,2) not null default 0,
  currency     text not null default 'LKR',    -- totals are always stored in LKR
  display_currency text not null default 'LKR', -- currency the customer was viewing
  status       text not null default 'new' check (status in ('new','contacted','won','archived')),
  created_at   timestamptz not null default now()
);
-- A database created by an earlier version of this file does not have the
-- column above yet, and `create table if not exists` leaves an existing table
-- untouched — so add it here. Without it no new order could be saved.
alter table orders add column if not exists display_currency text not null default 'LKR';

-- simple, privacy-friendly page-view events (no cookies, no PII).
create table if not exists page_views (
  id         bigint generated always as identity primary key,
  page       text not null,
  referrer   text,
  visitor_id text not null,                     -- random per-browser id, not PII
  session_id text,
  created_at timestamptz not null default now()
);

-- ============ portfolio ============
-- showcase projects on the portfolio page (admin-managed).
create table if not exists portfolio_projects (
  id          text primary key,                 -- slug, e.g. 'sunrise-tea-brand'
  title       text not null,
  client      text not null default '',
  category    text not null default 'graphic',  -- graphic | logo | web | social | content | branding | video | marketing | other
  summary     text not null default '',         -- one-line description
  description text not null default '',         -- fuller case-study paragraph
  image_url   text,                             -- e.g. 'images/cover-art.webp'
  link        text,                             -- external case-study/live URL
  tags        jsonb not null default '[]',     -- ["Logo", "Branding"]
  active      boolean not null default true,
  sort        integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- client logo wall on the portfolio page (admin-managed).
create table if not exists client_logos (
  id          bigint generated always as identity primary key,
  name        text not null,                    -- client name, used as alt text
  image_url   text,                             -- optional logo image
  link        text,                             -- optional client website
  active      boolean not null default true,
  sort        integer not null default 0,
  created_at  timestamptz not null default now()
);

-- testimonials on the portfolio page (admin-managed).
create table if not exists testimonials (
  id          bigint generated always as identity primary key,
  quote       text not null,
  author      text not null,
  role        text not null default '',         -- e.g. 'Founder, Sunrise Tea'
  rating      integer not null default 5 check (rating between 1 and 5),
  active      boolean not null default true,
  sort        integer not null default 0,
  created_at  timestamptz not null default now()
);

-- failed admin-login attempts, used by /api/admin-login for rate limiting:
-- 3 failed passwords block the IP for 12 hours. Only the serverless API
-- touches this table with the service_role key; there is deliberately NO
-- public policy.
create table if not exists login_attempts (
  id          bigint generated always as identity primary key,
  ip          text not null,
  created_at  timestamptz not null default now()
);

-- purge stale attempts (call occasionally, or use pg_cron if available).
-- Anything older than 12 hours is outside the block window.
create or replace function purge_login_attempts() returns void as $$
  delete from login_attempts where created_at < now() - interval '12 hours';
$$ language sql;

-- ============ updated_at triggers ============
drop trigger if exists site_config_updated_at on site_config;
create trigger site_config_updated_at before update on site_config
  for each row execute function set_updated_at();
drop trigger if exists products_updated_at on products;
create trigger products_updated_at before update on products
  for each row execute function set_updated_at();
drop trigger if exists portfolio_projects_updated_at on portfolio_projects;
create trigger portfolio_projects_updated_at before update on portfolio_projects
  for each row execute function set_updated_at();
drop trigger if exists services_updated_at on services;
create trigger services_updated_at before update on services
  for each row execute function set_updated_at();

-- ============ indexes ============
create index if not exists orders_created_at_idx on orders (created_at desc);
create index if not exists orders_status_idx   on orders (status);
create index if not exists products_category_idx on products (category);
create index if not exists portfolio_active_idx on portfolio_projects (active, sort);
create index if not exists logos_active_idx on client_logos (active, sort);
create index if not exists testimonials_active_idx on testimonials (active, sort);
create index if not exists login_attempts_ip_idx on login_attempts (ip, created_at desc);
create index if not exists page_views_created_at_idx on page_views (created_at desc);
create index if not exists page_views_page_idx on page_views (page);

-- ============ RLS ============
-- The public website only needs: read active products, read site config,
-- insert orders, insert page views. Everything else goes through the
-- serverless API which uses the service_role key (bypasses RLS).
-- Every statement below can be re-run on an existing database.
alter table site_config         enable row level security;
alter table products            enable row level security;
alter table orders              enable row level security;
alter table page_views          enable row level security;
alter table portfolio_projects  enable row level security;
alter table client_logos        enable row level security;
alter table testimonials        enable row level security;

drop policy if exists "public read config"     on site_config;
drop policy if exists "public read active"     on products;
drop policy if exists "public read portfolio"  on portfolio_projects;
drop policy if exists "public read logos"      on client_logos;
drop policy if exists "public read testimonials" on testimonials;
drop policy if exists "public insert order"    on orders;
drop policy if exists "public insert views"    on page_views;

create policy "public read config"     on site_config        for select using (true);
create policy "public read active"     on products           for select using (active);
create policy "public read portfolio"  on portfolio_projects  for select using (active);
create policy "public read logos"      on client_logos       for select using (active);
create policy "public read testimonials" on testimonials     for select using (active);
create policy "public insert order"    on orders             for insert with check (true);
create policy "public insert views"    on page_views         for insert with check (true);

-- ============ views for statistics ============
create or replace view v_orders_daily as
select date_trunc('day', created_at) as day,
       count(*) as orders,
       coalesce(sum(total) filter (where status <> 'archived'), 0) as revenue
from orders
group by 1
order by 1 desc;

create or replace view v_views_daily as
select date_trunc('day', created_at) as day,
       count(*) as views,
       count(distinct visitor_id) as visitors
from page_views
group by 1
order by 1 desc;

create or replace view v_top_pages as
select page, count(*) as views, count(distinct visitor_id) as visitors
from page_views
group by 1
order by 2 desc;

create or replace view v_top_products as
select item->>'name' as product,
       count(*) as times_ordered,
       coalesce(sum((item->>'total')::numeric), 0) as revenue
from orders, jsonb_array_elements(items) as item
group by 1
order by 3 desc;

-- ============ services page ============
-- the six service cards on /services (admin-managed, seeded from the
-- original static page). features is a jsonb array of small chips.
create table if not exists services (
  id          text primary key,                 -- slug, e.g. 'social-media-strategy'
  icon        text not null default 'compass',  -- lucide icon name
  title       text not null,
  description text not null default '',
  features    jsonb not null default '[]',      -- ["Strategy","Planning"]
  link        text,                             -- optional per-card CTA override
  active      boolean not null default true,
  sort        integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists services_active_idx on services (active, sort);

alter table services enable row level security;

drop policy if exists "public read services" on services;
create policy "public read services" on services for select using (active);
