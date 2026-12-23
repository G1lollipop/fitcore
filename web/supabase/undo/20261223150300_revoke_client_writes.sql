-- Takes back migrations/20261223150300_revoke_client_writes.sql: gives
-- `authenticated` exactly the write rights it had before. Changes no data and
-- can be run more than once.
set local lock_timeout = '5s';

grant insert, update, delete on table
  public.chat_messages,
  public.food_logs,
  public.daily_stats,
  public.user_settings
to authenticated;

-- Never the whole table: session_revision and session_snapshot_hash belong to
-- finish_training_session (20261113090000).
grant
  insert (id, user_id, date, workout_name, sets, duration_minutes,
          calories_burned, plan_id, day_id, logged_at, created_at),
  update (id, user_id, date, workout_name, sets, duration_minutes,
          calories_burned, plan_id, day_id, logged_at, created_at),
  delete
  on table public.workout_logs to authenticated;
