-- Minimal stand-in for the parts of the production schema that the Quick Log
-- save path touches, for the isolated integrity tests in this folder.
--
-- The production base tables were created by hand before the migration
-- history began (see docs/supabase-operations.md), so they are reproduced
-- here from `20260622120000_normalize_logs.sql`, `lib/database.types.ts` and
-- the October 15 hardening migrations: same columns, types, defaults, keys
-- and API-role privileges. The Quick Log migration itself is then applied
-- verbatim from `supabase/migrations/20261015140111_quick_log_atomic_idempotency.sql`.

create extension if not exists pgcrypto;

-- Supabase API roles. PostgREST switches to `service_role` for the app's
-- server-side client; it bypasses row-level security.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin bypassrls;
  end if;
end
$$;

grant usage on schema public to anon, authenticated, service_role;

create schema if not exists auth;
grant usage on schema auth to service_role;
create table if not exists auth.users (
  id         uuid primary key,
  created_at timestamptz not null default now()
);
grant select on auth.users to service_role;

-- Referenced by workout_logs' plan/day foreign keys.
create table if not exists public.workout_plans (id uuid primary key default gen_random_uuid());
create table if not exists public.workout_days (id uuid primary key default gen_random_uuid());

create table if not exists public.food_logs (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  date       date not null,
  food_name  text not null,
  calories   integer not null default 0,
  protein    integer not null default 0,
  carbs      integer not null default 0,
  fat        integer not null default 0,
  logged_at  timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists food_logs_user_date_idx on public.food_logs (user_id, date);

create table if not exists public.workout_logs (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references auth.users (id) on delete cascade,
  date             date not null,
  workout_name     text not null,
  sets             integer,
  duration_minutes integer not null default 0,
  calories_burned  integer not null default 0,
  plan_id          uuid references public.workout_plans (id) on delete set null,
  day_id           uuid references public.workout_days (id) on delete set null,
  logged_at        timestamptz not null default now(),
  created_at       timestamptz not null default now()
);
create index if not exists workout_logs_user_date_idx on public.workout_logs (user_id, date);

-- daily_stats.user_id is text in production (food/workout logs use uuid).
create table if not exists public.daily_stats (
  id               uuid primary key default gen_random_uuid(),
  user_id          text not null,
  date             date not null,
  water_intake     integer default 0,
  total_calories   integer default 0,
  total_protein    integer default 0,
  total_carbs      integer default 0,
  total_fat        integer default 0,
  calories_burned  integer default 0,
  workout_duration integer default 0,
  constraint daily_stats_user_id_date_key unique (user_id, date)
);

alter table public.food_logs enable row level security;
alter table public.workout_logs enable row level security;
alter table public.daily_stats enable row level security;

revoke all on table public.food_logs, public.workout_logs, public.daily_stats from public, anon, authenticated;
grant select, insert, update, delete on table public.food_logs, public.workout_logs, public.daily_stats
  to authenticated, service_role;
