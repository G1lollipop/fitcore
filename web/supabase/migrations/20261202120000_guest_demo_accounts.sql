-- Guest ("Try the demo") accounts.
--
-- Visitors can enter the app without signing up: the sign-in page signs them in
-- with Supabase anonymous auth (`auth.users.is_anonymous = true`) and the app
-- seeds a week of sample data for them. This migration adds the two pieces the
-- database owns:
--
-- 1. An AI allowance for guests. Every AI action a guest starts (Quick Log,
--    meal photo, coach question, plan generation) first calls
--    `consume_guest_ai_credit`, which records one use only if the guest is
--    under their own limit and all guests together are under a rolling 24-hour
--    limit. This keeps demo traffic from using up the shared Gemini quota.
-- 2. `delete_expired_guest_accounts`, which removes guest accounts (and the
--    rows keyed to them) once they are older than a given age. It is scheduled
--    separately (20261202120100_schedule_guest_cleanup.sql) because pg_cron is
--    not available in every database this file is tested against.
--
-- Both functions are backend-only: execute is granted to service_role alone.

create table if not exists public.guest_ai_usage (
  id      bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  used_at timestamptz not null default now()
);

create index if not exists guest_ai_usage_user_id_idx on public.guest_ai_usage (user_id);
create index if not exists guest_ai_usage_used_at_idx on public.guest_ai_usage (used_at);

alter table public.guest_ai_usage enable row level security;
revoke all on table public.guest_ai_usage from public, anon, authenticated;
grant select, insert, delete on table public.guest_ai_usage to service_role;
create policy backend_only on public.guest_ai_usage
  for all to service_role using (true) with check (true);

-- Returns 'ok' (one use recorded), 'guest_limit' (this guest has used their
-- allowance) or 'daily_limit' (all guests together reached the 24-hour cap).
-- Nothing is recorded unless the result is 'ok'.
create or replace function public.consume_guest_ai_credit(
  p_user_id uuid,
  p_guest_limit integer,
  p_daily_limit integer
)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_used_by_guest integer;
  v_used_today integer;
begin
  if p_user_id is null or p_guest_limit is null or p_daily_limit is null
     or p_guest_limit < 0 or p_daily_limit < 0 then
    raise exception 'invalid guest credit request' using errcode = '22023';
  end if;

  -- One lock for every guest charge: the daily cap is shared, so two guests
  -- charging at once must not both see the last free slot. Guest AI traffic is
  -- a handful of calls a day, so serializing it costs nothing.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('fitcore:guest_ai_usage', 0)
  );

  select count(*) into v_used_by_guest
    from public.guest_ai_usage
   where user_id = p_user_id;
  if v_used_by_guest >= p_guest_limit then
    return 'guest_limit';
  end if;

  select count(*) into v_used_today
    from public.guest_ai_usage
   where used_at > pg_catalog.now() - interval '24 hours';
  if v_used_today >= p_daily_limit then
    return 'daily_limit';
  end if;

  insert into public.guest_ai_usage (user_id) values (p_user_id);
  return 'ok';
end;
$$;

revoke all on function public.consume_guest_ai_credit(uuid, integer, integer)
  from public, anon, authenticated;
grant execute on function public.consume_guest_ai_credit(uuid, integer, integer) to service_role;

-- Deletes guest accounts created more than `p_older_than` ago, at most
-- `p_batch` per call, and returns how many were deleted. Tables whose user
-- column has no foreign key to auth.users are cleared explicitly (compared as
-- text, because some of those columns are text and some uuid); the rest
-- (food/workout logs and their sets, Quick Log requests, guest AI usage)
-- cascade from auth.users. Plans the guests created go last, once nothing
-- points at them. Real (non-anonymous) accounts are never touched.
create or replace function public.delete_expired_guest_accounts(
  p_older_than interval default interval '3 days',
  p_batch integer default 500
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids uuid[];
  v_text_ids text[];
begin
  if p_older_than is null or p_older_than < interval '1 hour'
     or p_batch is null or p_batch < 1 then
    raise exception 'invalid guest cleanup request' using errcode = '22023';
  end if;

  select pg_catalog.array_agg(u.id) into v_ids
    from (
      select id
        from auth.users
       where is_anonymous
         and created_at < pg_catalog.now() - p_older_than
       order by created_at
       limit p_batch
    ) as u;

  if v_ids is null then
    return 0;
  end if;

  v_text_ids := v_ids::text[];

  delete from public.user_settings where user_id::text = any (v_text_ids);
  delete from public.daily_stats where user_id::text = any (v_text_ids);
  delete from public.chat_message_feedback where user_id::text = any (v_text_ids);
  delete from public.chat_trace where user_id::text = any (v_text_ids);
  delete from public.chat_messages where user_id::text = any (v_text_ids);

  -- Cascades to food_logs, workout_logs (and their sets), quick_log_requests
  -- and guest_ai_usage.
  delete from auth.users where id = any (v_ids) and is_anonymous;

  delete from public.workout_plans as p
   where p.creator_id::text = any (v_text_ids)
     and not exists (
       select 1 from public.user_settings as s where s.current_plan_id = p.id
     )
     and not exists (
       select 1 from public.workout_logs as w where w.plan_id = p.id
     );

  return pg_catalog.array_length(v_ids, 1);
end;
$$;

revoke all on function public.delete_expired_guest_accounts(interval, integer)
  from public, anon, authenticated;
grant execute on function public.delete_expired_guest_accounts(interval, integer) to service_role;
