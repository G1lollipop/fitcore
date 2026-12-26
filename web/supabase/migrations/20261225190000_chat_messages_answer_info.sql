-- What the coach page shows with an answer besides its text, so that it is still there
-- after a reload. Null for questions, and for all rows from before.
--
--   { "mode": "knowledge",             which label the answer gets
--     "citations": [ { "title", "source", "snippet" } ],   the works under the answer
--     "researchUnavailable"?: true,    a search failed and the answer has no sources
--     "logAdded"?: true,               the app added the user's log unasked: no label
--     "emergency"?: true }             begins with the emergency sentence: nothing below it
--
-- The app checks the keys when it reads them (web/lib/ai/answer-info.ts) and shows only the
-- text when they are not right. The database keeps out what is no object or far too large.
--
-- The app version that uses the column also works without it, and the version before it
-- works with it, so either can go first. To undo:
-- alter table public.chat_messages drop column if exists answer_info;
--
-- The first part takes the table only for a moment: without a default no row is rewritten,
-- and "not valid" reads none. The lock is given up after five seconds of waiting, and then
-- nothing has changed. The second part reads the rows once and blocks neither reads nor writes.
-- Row level security, policies and grants are not touched: the rights of the table cover
-- the column. It goes with its row, when a chat is cleared or a guest is deleted.
begin;
set local lock_timeout = '5s';

alter table public.chat_messages
  add column answer_info jsonb,
  add constraint chat_messages_answer_info_check check (
    answer_info is null
    or (jsonb_typeof(answer_info) = 'object' and octet_length(answer_info::text) <= 16384)
  ) not valid;

comment on column public.chat_messages.answer_info is
  'What the page shows with a coach answer: label, works and whether the search failed. Never sent to the model.';

notify pgrst, 'reload schema';
commit;

begin;
set local lock_timeout = '5s';
alter table public.chat_messages validate constraint chat_messages_answer_info_check;
commit;
