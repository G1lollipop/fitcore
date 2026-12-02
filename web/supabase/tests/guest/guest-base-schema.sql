-- Stand-ins for the remaining production tables the guest-account functions
-- touch (see 20261202120000_guest_demo_accounts.sql), added on top of
-- ../quick-log/base-schema.sql. Column types follow production and
-- `lib/database.types.ts`: user_settings, daily_stats and chat_messages key
-- users by text; chat_trace, chat_message_feedback and plans by uuid. None of
-- them has a foreign key to auth.users, which is why the cleanup function
-- clears them explicitly.

alter table auth.users add column if not exists is_anonymous boolean not null default false;

alter table public.workout_plans add column if not exists creator_id uuid;
alter table public.workout_plans add column if not exists name text;

create table if not exists public.user_settings (
  user_id         text primary key,
  current_plan_id uuid references public.workout_plans (id),
  target_calories integer
);

create table if not exists public.chat_messages (
  id      uuid primary key default gen_random_uuid(),
  user_id text not null,
  content text
);

create table if not exists public.chat_trace (
  id      uuid primary key default gen_random_uuid(),
  user_id uuid not null
);

create table if not exists public.chat_message_feedback (
  id      uuid primary key default gen_random_uuid(),
  user_id uuid not null
);

grant select, insert, update, delete on table
  public.user_settings, public.chat_messages, public.chat_trace,
  public.chat_message_feedback, public.workout_plans
  to service_role;
