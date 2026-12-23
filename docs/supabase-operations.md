# Supabase operations

Production project: `fitcore-us-east` (`wlmpxgyrfoijyvasckdy`), region `us-east-1`. Updated December 21, 2026.

## Project move (2026-12-21)

Production moved to `fitcore-us-east` on 2026-12-21, and the owner tested the app there. It replaces `fitcore-db` (`olrgdjojldeuihkebmvc`, region `ap-northeast`).

- **Rollback:** the old project is kept until at least 2026-12-28, with its legacy API keys disabled. Do not re-enable them casually: data written since the move exists only in the new project, so pointing the app back at the old one would hide that data and split new writes between two databases.
- **Older entries below:** checks and "applied to production" notes dated before 2026-12-21 were made on the old project. Repeat a check on the new project before relying on it there.

## API keys and Auth tokens

The app uses Supabase's new API keys. The environment variable names did not change:

| Variable | Holds |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Publishable key (`sb_publishable_...`), safe in the browser |
| `SUPABASE_SERVICE_ROLE_KEY` (web and RAG) | Secret key (`sb_secret_...`), server-side only; it bypasses RLS |

The new keys are not JWTs. A direct REST call must send them in the `apikey` header, not as a Bearer token; `supabaseKeyHeaders` in `web/proxy.ts` does this and still accepts legacy JWT keys. The database roles are still named `anon`, `authenticated` and `service_role`.

Auth signs user access tokens with ES256. The app needs no signing secret: it checks users by calling Supabase Auth (`auth.getUser()`).

## Access model

- Browser clients use Supabase Auth; business operations use authenticated Server Actions and the server-only client that uses the secret key (the `service_role` database role).
- Personal tables (`daily_stats`, `chat_messages`, `user_settings`, `food_logs`, `workout_logs`) have owner-only policies for `authenticated`, and from `20261223150300_revoke_client_writes.sql` on that role can only read them: nothing in the app writes with a user's own login. Their `user_id` types differ: the first three use `text`, the last two use `uuid`. Anonymous access and client `TRUNCATE` privileges are revoked.
- Training plans, set details, knowledge tables, chat telemetry and Quick Log request storage are backend-only. Explicit `service_role` policies document that boundary; no user-facing policy is added to silence advisor notices.
- `exec_sql(text)` is not used by application code. Its execution permission is revoked from all API roles, including `service_role`.
- Knowledge RPCs are executable only by the backend. Their fixed search paths include `extensions`, where pgvector now lives. The extension was relocated without dropping vectors, tables or indexes.

## Applied migrations

The six October 15 migration versions in `web/supabase/migrations` are recorded in the new project's ledger (`supabase_migrations.schema_migrations`): `20261015134416` through `20261015142008`. They restrict the arbitrary-SQL RPC, install atomic Quick Log, harden table access, pin function paths, move pgvector, cover five foreign keys and remove one verified duplicate index. The constraint-backed `daily_stats_user_id_date_key` remains.

**Applied to production (the "Finish Training" save works there as of 2026-12-02):** `20261113090000_finish_training_session_atomic.sql` adds the `finish_training_session` RPC that the "Finish Training" action now calls, and two nullable `workout_logs` columns, `session_revision` and `session_snapshot_hash`, that the RPC uses to replace a stored session only with a strictly newer revision and to tell an identical retry from a different snapshot at the same revision. (A database that applied an earlier draft of this file should apply it again: it drops the first draft's function, which had no revision check, and replaces the later ones, which let an equal revision overwrite and let a retry re-create a workout deleted in Record.) It also adds the service-role-only table `training_session_closures` and two `workout_logs` triggers (`close_training_session_on_edit`, `close_training_session_on_delete`) that record when a workout saved from a training session is later edited or deleted; the RPC refuses any further save for such a session. The triggers call a `security definer` function, because signed-in users could then change their own `workout_logs` rows but have no access to that table; it writes only the row's ID. Closure rows are kept after the workout is gone (that is what blocks a late retry) and hold no user data. Finally, it narrows what signed-in users may write on `workout_logs`: table-wide `INSERT`/`UPDATE` for `authenticated` is replaced by column-level grants on every normal workout field, so clients can no longer set `session_revision` or `session_snapshot_hash` (`SELECT`, `DELETE` and the service role are unchanged). Column grants do not extend themselves: a column added to `workout_logs` later must be added to that grant list if clients should write it, and the verification script fails until it is. Replaying `20261015140641_harden_data_access.sql` would restore the table-wide grants. (`20261223150300_revoke_client_writes.sql`, below, takes all of these client writes away; replaying either older file after it would bring them back.) Without it the action fails closed and the device keeps the session. The verification script below covers it; its training assertions have not yet been run against production. The function assumes `workout_set_logs.id` and `logged_at` have defaults, as the generated types indicate — that table was created manually and has no migration here.

**Applied to production on 2026-12-02 (anonymous sign-ins enabled):** guest ("Try the demo") accounts. `20261202120000_guest_demo_accounts.sql` adds the service-role-only table `guest_ai_usage` and two backend-only functions: `consume_guest_ai_credit(user, guest_limit, daily_limit)` records one AI action for a guest only while that guest is under their own limit and all guests together are under a rolling 24-hour limit (one advisory lock serializes guest charges, so concurrent calls cannot overshoot), and `delete_expired_guest_accounts(older_than, batch)` deletes anonymous `auth.users` rows older than the cut-off (at least one hour; the schedule uses three days) together with their rows in the tables that have no foreign key to `auth.users` (`user_settings`, `daily_stats`, `chat_messages`, `chat_trace`, `chat_message_feedback`), then the plans they created; food/workout logs, sets, Quick Log requests and AI usage cascade. Non-anonymous accounts are never selected. `20261202120100_schedule_guest_cleanup.sql` enables `pg_cron` and schedules that function daily at 09:17 UTC (`17 9 * * *`) as `delete-expired-guests`; the job was recreated on the new project during the move. To turn the feature on in another project: apply both files, then enable **Authentication → Sign In / Providers → Allow anonymous sign-ins** in the dashboard. Until both are done the "Try the demo" button reports that the demo is unavailable, and a guest's AI actions are refused (the allowance check fails closed). The limits default to 5 actions per guest and 25 for all guests per 24 hours; override them with the `GUEST_AI_LIMIT` / `GUEST_AI_DAILY_LIMIT` environment variables. Supabase rate-limits anonymous sign-ins per IP address (Authentication → Rate Limits).

**Not applied yet:** `20261223200000_food_logs_meal.sql` adds the nullable column `food_logs.meal` with a check on its shape and size (at most 12 foods and 16 kB). It keeps the foods of a photographed meal. Existing rows, row level security and grants do not change. **Apply it before deploying the app version that reads the column:** without it that version cannot read any day's food. The version before it works with and without the column.

1. Check that the column is not there: `select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'food_logs' and column_name = 'meal';` gives 0. Note `select count(*), sum(calories) from public.food_logs;`.
2. Run the whole file once in the SQL editor of `fitcore-us-east`. It is one transaction. If another query holds the table for more than five seconds it stops with a lock timeout and changes nothing. Run `rollback;` first, then the file again: on the same connection it otherwise answers "current transaction is aborted".
3. Check, in this order:
   - the first query of step 1 gives 1;
   - the count and sum are the ones noted, apart from what was logged meanwhile;
   - `select count(*) from public.food_logs where meal is not null;` gives 0;
   - `select convalidated from pg_constraint where conname = 'food_logs_meal_check';` gives `true`;
   - `select relrowsecurity from pg_class where oid = 'public.food_logs'::regclass;` gives `true`.
4. Always run `notify pgrst, 'reload schema';`, before the merge. With an API that does not know the column yet, Today still looks right, but a photo is not saved and "Try the demo" fails.
5. Record it in the ledger: `insert into supabase_migrations.schema_migrations (version, name) values ('20261223200000', 'food_logs_meal');`.
6. Merge, which deploys the app, and wait for the deployment.
7. Try the demo. Then log a meal photo, reload, open it in Record, leave a food out and put it back. `select food_name, calories, meal from public.food_logs where meal is not null order by created_at desc limit 5;` shows it.

To undo it: first deploy the app version before it, then run `alter table public.food_logs drop column if exists meal;` and `delete from supabase_migrations.schema_migrations where version = '20261223200000';`. This loses the foods of meals logged in between. Their entries and all totals stay.

The earlier schema was maintained manually and its five June migration versions were not recorded in the old project's ledger. In the new project's ledger, only the six October versions above have been confirmed. **Do not run a blanket `db push` or replay those historical scripts.** In particular, the old plan migration deletes plan rows. Baseline reconciliation requires a separate schema review; an empty/missing historical ledger is not permission to rerun destructive SQL.

`rag/supabase/migrations` is a separate historical bootstrap directory. Its initial RAG script predates this hardening and must not be reapplied over the hardened database.

## Client write rights

**Applied to production on 2026-12-23:** `20261223150300_revoke_client_writes.sql` removes insert, update and delete of `authenticated` on `chat_messages`, `food_logs`, `daily_stats`, `user_settings` and `workout_logs`. Before it, every signed-in user, demo guests included, could write any number of rows of any size to their own account through the public Supabase API, past the app and its limits. Both check files in step 3 passed afterwards, and saving, editing, deleting and Undo worked on the live site as a demo guest. It was run by hand and is not in the ledger. Reading, the policies and the `service_role` rights do not change. It needs no app deployment, works before or after one, and does not depend on the order of other migrations: the right is removed for the whole table, so a new column is covered too.

All three steps use the SQL editor of the production project, as `postgres`. Paste whole files.

1. **Look first.** Run `web/supabase/tests/client_write_rights.sql` (read-only). Expect exactly five rows: `table`, one for each table above, `authenticated`, `insert, update, delete`. If there is any other row, or one is missing, keep the result and stop: production then differs from the migrations.
2. **Apply.** Run `web/supabase/migrations/20261223150300_revoke_client_writes.sql` as one query. It ends in "Success", or in an error with nothing changed. It takes effect at once, and changes no data.
3. **Check.**
   - Run `client_write_rights.sql` again: no rows.
   - Run `web/supabase/tests/production_hardening.sql`: it ends in one line that says "refused client writes passed". It rolls back everything it writes. Before step 2 it fails, because it expects the new rights.
   - In the app, as a signed-up user: log a food in Quick Log, edit it, delete it and tap Undo; finish a workout with one set; change a target in Settings and change it back; ask the coach something, reload and see the answer again; delete that conversation. Then "Try the demo" in a private window: the sample data is there and one Quick Log works. Every save must still be there after a reload.

**Undo at once:** run `web/supabase/undo/20261223150300_revoke_client_writes.sql` as one query. It restores exactly the rights from before, and step 1 shows the five rows again. A sign that it is needed is `permission denied for table ...` (code `42501`) in the Vercel or Supabase API logs, on a request of the app, after step 2.

`npm run test:db` runs the migration, the undo, both check files and the paths of the app on a throwaway PostgreSQL.

## Database verification

Run `web/supabase/tests/production_hardening.sql` with a database-owner connection. It selects an existing Auth user internally, switches to the actual service role, and verifies:

- food/workout writes commit together and recompute daily totals;
- repeated request IDs recover the original result without duplicate records;
- a reused ID with different input is rejected;
- malformed workout data leaves neither partial food data nor a request row;
- authenticated users can read their own rows and cannot read another user's rows;
- anonymous table access and arbitrary SQL execution are denied.

- a training session's summary and sets commit together, a repeated request ID rewrites the same workout (sets replaced, original day kept, totals not double counted), a save older than the stored revision changes nothing and is reported as `stale`, resending the stored snapshot is confirmed as `unchanged` without rewriting or duplicating anything, a different snapshot at the stored revision (or a save aimed at a workout that is not a training session) changes nothing and is reported as `conflict`, an identical retry of an untouched session is still confirmed, a retry (identical or newer) after the workout was edited in Record is a `conflict` and leaves the edit in place, a retry after the workout was deleted in Record is a `conflict` and does not re-create it, a malformed set leaves nothing behind, and another user's ID cannot rewrite the log.
- signed-in users, guests included, can read their own rows in the five personal tables, and every direct insert, update and delete there is refused (`insufficient_privilege`); no client role can write any table in `public`; the service role can read and write all five.

All synthetic writes are rolled back. This verifies the database layer; it does not measure live Gemini quality, latency, or the mobile interface.

The knowledge retrieval RPCs were also executed successfully as `service_role` after moving pgvector. Follow any change with fresh security/performance advisors and explicit privilege checks.

## Advisor interpretation

Unused indexes are informational and depend on the observed workload. Keep them until query evidence justifies removal; adding a useful foreign-key index can initially add an unused-index notice.

## Auth settings

Anonymous sign-ins are enabled because "Try the demo" depends on them (`web/app/actions/demo.ts`). Do not turn them off while the demo is offered.

The other settings were recorded on the old project; confirm them in the new project's dashboard. The organization was on Free. Leaked-password protection is available on Pro and above and was disabled; no paid upgrade was made. The minimum password length had been increased from 6 to 8 through the Email provider settings. Email confirmation and secure email change were enabled. Settings requiring additional application integration, such as CAPTCHA, were not enabled.
