-- Daily removal of guest ("Try the demo") accounts older than three days.
-- Needs pg_cron (available on Supabase Free: Database → Extensions → pg_cron,
-- or the statement below). Apply after 20261202120000_guest_demo_accounts.sql.
--
-- cron.schedule with an existing job name replaces that job, so this file can
-- be re-run safely. To stop the job: select cron.unschedule('delete-expired-guests');

create extension if not exists pg_cron with schema pg_catalog;

select cron.schedule(
  'delete-expired-guests',
  '17 9 * * *', -- 09:17 UTC daily
  $$select public.delete_expired_guest_accounts(interval '3 days', 500)$$
);
