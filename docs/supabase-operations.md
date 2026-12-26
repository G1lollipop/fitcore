# Supabase operations

Production project: `fitcore-us-east` (`wlmpxgyrfoijyvasckdy`), region `us-east-1`. Last change recorded here: December 23, 2026.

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

### Finish Training

`20261113090000_finish_training_session_atomic.sql` is applied to production; the save works there as of 2026-12-02. It adds:

- **`finish_training_session`:** the function that the "Finish Training" action calls. It stores the summary and the sets together.
- **Two columns on `workout_logs`,** `session_revision` and `session_snapshot_hash`. With them the function replaces a stored session only with a strictly newer revision, and tells an identical retry from a different snapshot at the same revision.
- **The table `training_session_closures`** (service role only) and two triggers on `workout_logs`, `close_training_session_on_edit` and `close_training_session_on_delete`. They record that a workout saved from a session was later edited or deleted. The function then refuses any further save for that session. Rows stay after the workout is gone, because they block a late retry; they hold no user data. The triggers call a `security definer` function that writes only the row's ID.
- **Column-level write grants** for `authenticated` on `workout_logs`, without the two session columns. `20261223150300_revoke_client_writes.sql` later took all these client writes away ([below](#client-write-rights)).

Good to know:

- **Do not replay it, or `20261015140641_harden_data_access.sql`,** after `20261223150300_revoke_client_writes.sql`: either would bring client writes back.
- **An earlier draft:** a database that got one should apply this file again before the client write rights are removed. It replaces the draft's function, which let an equal revision overwrite and let a retry create a deleted workout again.
- **Without it** the action fails closed and the device keeps the session.
- **Checked on production** on 2026-12-23, as part of [`production_hardening.sql`](#database-verification).
- **It assumes** that `workout_set_logs.id` and `logged_at` have defaults, as the generated types indicate. That table was created by hand and has no migration here.

### Guest accounts ("Try the demo")

Applied to production on 2026-12-02, with anonymous sign-ins on.

- **`20261202120000_guest_demo_accounts.sql`** adds the table `guest_ai_usage` (service role only) and two backend functions:
  - `consume_guest_ai_credit(user, guest_limit, daily_limit)` records one AI action, but only while the guest is under their own limit and all guests together are under a rolling 24-hour limit. One lock puts guest charges in a row, so calls at the same time cannot go over it.
  - `delete_expired_guest_accounts(older_than, batch)` deletes anonymous `auth.users` rows older than the cut-off (at least one hour; the schedule uses three days). It also deletes their rows in the tables without a foreign key to `auth.users` (`user_settings`, `daily_stats`, `chat_messages`, `chat_trace`, `chat_message_feedback`) and the plans they created. Food and workout logs, sets, Quick Log requests and AI usage cascade. Other accounts are never selected.
- **`20261202120100_schedule_guest_cleanup.sql`** turns on `pg_cron` and runs that deletion daily at 09:17 UTC (`17 9 * * *`) as `delete-expired-guests`. The job was created again on the new project during the move.
- **Limits:** 5 actions for a guest and 25 for all guests in 24 hours, unless `GUEST_AI_LIMIT` and `GUEST_AI_DAILY_LIMIT` say otherwise. Production sets the daily limit to 100 since 2026-12-23. Supabase also limits anonymous sign-ins per IP address (Authentication → Rate Limits).
- **In another project:** apply both files, then turn on **Authentication → Sign In / Providers → Allow anonymous sign-ins**. Until both are done, the button says that the demo is unavailable, and a guest's AI actions are refused.

### Foods of a photographed meal

`20261223200000_food_logs_meal.sql` was applied to production on 2026-12-23 at 23:49 UTC, with the schema reload and the ledger row. It adds the nullable column `food_logs.meal` with a check on its shape and size (at most 12 foods and 16 kB). It keeps the foods of a photographed meal. The row count and calorie sum were the same afterwards, the check is validated, row level security and grants did not change, and `production_hardening.sql` passed. Another database needs it, and then `notify pgrst, 'reload schema';`, before the app version that reads the column: without it that version cannot read any day's food.

To undo it: first deploy the app version before it, then run this in the SQL editor. After a lock timeout nothing has changed: run `rollback;` and try again.

```sql
begin;
set local lock_timeout = '5s';
alter table public.food_logs drop column if exists meal;
delete from supabase_migrations.schema_migrations where version = '20261223200000';
notify pgrst, 'reload schema';
commit;
```

This loses the foods of meals logged in between. Their entries and all totals stay.

### What the page shows with a coach answer

`20261225190000_chat_messages_answer_info.sql` was applied to production on 2026-12-25, with its ledger row. The column, the check, the rights and row level security were checked, and `client_write_rights.sql` returned no rows. It adds the nullable column `chat_messages.answer_info` (label, works, failed search, emergency) with a check that it is an object of at most 16,384 bytes. Existing rows stay null and look as before. The app works with and without the column; answers written before it keep only their text for good.

These were the steps, for another database too. All use the SQL editor of the project, as `postgres`.

1. **Look first** (read-only), and keep the result:

   ```sql
   select (select count(*) from public.chat_messages) as messages,
     (select count(*) from information_schema.columns where table_schema = 'public'
       and table_name = 'chat_messages' and column_name = 'answer_info') as has_column,
     (select relrowsecurity from pg_class where oid = 'public.chat_messages'::regclass) as rls,
     (select string_agg(policyname || ' ' || cmd || ' ' || roles::text, '; ') from pg_policies
       where schemaname = 'public' and tablename = 'chat_messages') as policies,
     (select string_agg(grantee || ' ' || privilege_type, ', ' order by grantee, privilege_type)
       from information_schema.role_table_grants
       where table_schema = 'public' and table_name = 'chat_messages') as grants;
   ```

   Expect `has_column` 0, `rls` true, one policy (`own chat_messages`), for `authenticated` only `SELECT`, and nothing for `anon`. Otherwise stop.
2. **Apply:** run the whole migration file as one query. After a lock timeout (`55P03`) run `rollback;` and look whether `has_column` is still 0. If so, nothing has changed: run the file again. If it is 1, only the last part is missing: run `begin; set local lock_timeout = '5s'; alter table public.chat_messages validate constraint chat_messages_answer_info_check; commit;`.
3. **Add the ledger row:**

   ```sql
   insert into supabase_migrations.schema_migrations (version, name)
   values ('20261225190000', 'chat_messages_answer_info');
   ```
4. **Check:**
   - The query of step 1 again: `has_column` 1, everything else the same (`messages` may have grown).
   - This returns one row, `jsonb`, `YES`, `true`, `0`. The last number is 0 only until the new app version has saved an answer:

     ```sql
     select c.data_type, c.is_nullable,
       (select convalidated from pg_constraint where conname = 'chat_messages_answer_info_check') as validated,
       (select count(answer_info) from public.chat_messages) as filled
     from information_schema.columns as c
     where c.table_schema = 'public' and c.table_name = 'chat_messages' and c.column_name = 'answer_info';
     ```
   - `web/supabase/tests/client_write_rights.sql` returns no rows, and `web/supabase/tests/production_hardening.sql` ends in "refused client writes passed".
   - With the new app version, as a demo guest: ask the coach a research question, reload, and see "Related research" again; then clear the conversation.

To undo it, at any time and with either app version. Only the works, labels and notes under stored answers are lost, their text stays:

```sql
begin;
set local lock_timeout = '5s';
alter table public.chat_messages drop column if exists answer_info;
delete from supabase_migrations.schema_migrations where version = '20261225190000';
notify pgrst, 'reload schema';
commit;
```

### The ledger

The earlier schema was maintained manually and its five June migration versions were not recorded in the old project's ledger. In the new project's ledger, only the six October versions and `20261223200000` have been confirmed. **Do not run a blanket `db push` or replay those historical scripts.** In particular, the old plan migration deletes plan rows. Baseline reconciliation requires a separate schema review; an empty/missing historical ledger is not permission to rerun destructive SQL.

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
- anonymous table access and arbitrary SQL execution are denied;
- a training session's summary and sets commit together, a repeated request ID rewrites the same workout (sets replaced, original day kept, totals not double counted), a save older than the stored revision changes nothing and is reported as `stale`, resending the stored snapshot is confirmed as `unchanged` without rewriting or duplicating anything, a different snapshot at the stored revision (or a save aimed at a workout that is not a training session) changes nothing and is reported as `conflict`, an identical retry of an untouched session is still confirmed, a retry (identical or newer) after the workout was edited in Record is a `conflict` and leaves the edit in place, a retry after the workout was deleted in Record is a `conflict` and does not re-create it, a malformed set leaves nothing behind, and another user's ID cannot rewrite the log.
- signed-in users, guests included, can read their own rows in the five personal tables, and every direct insert, update and delete there is refused (`insufficient_privilege`); no client role can write any table in `public`; the service role can read and write all five.

All synthetic writes are rolled back. This verifies the database layer; it does not measure live Gemini quality, latency, or the mobile interface.

The knowledge retrieval RPCs were also executed successfully as `service_role` after moving pgvector. Follow any change with fresh security/performance advisors and explicit privilege checks.

## Advisor interpretation

Unused indexes are informational and depend on the observed workload. Keep them until query evidence justifies removal; adding a useful foreign-key index can initially add an unused-index notice.

## Auth settings

Anonymous sign-ins are enabled because "Try the demo" depends on them (`web/app/actions/demo.ts`). Do not turn them off while the demo is offered.

The other settings were recorded on the old project; confirm them in the new project's dashboard. The organization was on Free. Leaked-password protection is available on Pro and above and was disabled; no paid upgrade was made. The minimum password length had been increased from 6 to 8 through the Email provider settings. Email confirmation and secure email change were enabled. Settings requiring additional application integration, such as CAPTCHA, were not enabled.
