-- Signed-in users, demo guests included, may read their own rows through the
-- public Supabase API but no longer write them there.
--
-- 20261015140641_harden_data_access.sql gave `authenticated` insert, update and
-- delete on five tables (20261113090000 narrowed workout_logs to named columns).
-- Row level security kept those writes to the user's own rows, but nothing
-- limited their number or size, and they went past every check of the app. The
-- app needs none of them: a user's login is only ever used for Supabase Auth,
-- and all data goes through the server's `service_role` client.
--
-- Reading stays as it is. To take this back: ../undo/20261223150300_revoke_client_writes.sql
set local lock_timeout = '5s';

-- Revoking a right on the table also revokes it on each of its columns, and a
-- column added later is not writable either.
revoke insert, update, delete on table
  public.chat_messages,
  public.food_logs,
  public.daily_stats,
  public.user_settings,
  public.workout_logs
from authenticated;

-- A revoke only takes back what the same role granted, and says nothing about
-- the rest. Stop here, with nothing changed, if a right is left.
do $$
declare
  v_left text;
begin
  select string_agg(t.name, ', ') into v_left
    from unnest(array['chat_messages', 'food_logs', 'daily_stats', 'user_settings', 'workout_logs'])
      as t(name)
   where has_any_column_privilege('authenticated', 'public.' || t.name, 'insert, update')
      or has_table_privilege('authenticated', 'public.' || t.name, 'delete');
  if v_left is not null then
    raise exception 'authenticated can still write: %', v_left;
  end if;
end
$$;
