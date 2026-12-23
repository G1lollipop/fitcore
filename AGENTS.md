# AGENTS.md

Agent guide for the FitCore monorepo. For the full development docs, see [`DEVELOPMENT.md`](./DEVELOPMENT.md).

## Product positioning & principles (read first)

FitCore is a **mobile-first, AI-logging-first fitness app**. Every product/UX/architecture decision should serve this north star. When a change conflicts with the principles below, prefer the principle (or flag the tension) instead of silently diverging.

### 1. Primary: AI-powered logging replaces manual entry (the protagonist)

The product's core job is to make tracking food/workouts/water effortless by **letting AI turn a photo or a single natural-language sentence into structured logs** — manual, field-by-field entry is the fallback, never the default.

- The fastest path from "I want to log this" to "it's logged" must always win. Target: a meal/workout captured in **a few seconds, without leaving the home screen**.
- Logging entry points are first-class and prominent: the home Quick Log bar (`components/dashboard/home-log-bar.tsx`), one-sentence quick log (`actions/quickLog.ts`), and meal photo (`actions/parseFoodFromPhoto.ts`). The coach is read-only and does not write logs.
- AI parsing should be optimistic and forgiving: show instant feedback, patch the dashboard cache immediately (`lib/queries/dashboard.ts`), let users correct results afterwards rather than blocking on a perfect parse.
- When adding features, ask "does this reduce logging friction?" first. Don't bury logging behind menus, modals, or extra taps.

### 2. Secondary: the AI coach (RAG-grounded Q&A)

The AI coach is the **supporting** surface, not the protagonist. It answers questions and can use the user's personal stats as context:

- **Evidence-grounded Q&A**: complex fitness questions retrieve relevant chunks from the RAG knowledge base (`web/lib/ai/rag-client.ts` → the index in `web/research-index/`); answers cite sources. There is intentionally **no standalone Knowledge tab** — that capability is folded into the coach.
- Training plan creation and editing remain available from the Home plan section. The conversational coach does not create or edit plans.
- Keep the coach discoverable but secondary: it opens from the Coach tab (a side panel on wide screens) + the "Ask the coach" links beside Today on wide screens, and must never crowd out the logging surfaces.

### 3. Mobile-first UX: single-screen pages, expand for detail

This is a phone app. **Every main page must fit entirely inside one phone viewport without vertical scrolling.** Detailed or secondary content lives behind taps, not in the initial scroll.

- **Keep pages short.** The home tab in particular should read as a single screen — avoid layouts that force the user to scroll down to reach important content. Put primary actions in the thumb zone.
- Prefer compact, glanceable cards over long stacked lists. Desktop-only secondary content (e.g. weekly trend) is gated with `hidden md:block`; don't add long content to the mobile flow.
- **Card content rule:** a card on a main page shows only the highest-priority summary. If a card naturally contains a long list (e.g. a training day's exercises, a meal timeline, a chart), the card itself can be **internally scrollable** (`max-h-* overflow-y-auto`), or — preferably — the card is tappable and opens a **full-screen sheet/detail** with the full content. Don't push long card bodies into the main page scroll.
- **Navigation stays compact:** keep the bottom tab bar to the essential tabs (Today / Record / Coach; Coach opens the coach panel over the current view). Don't add routes/tabs casually — new capability usually belongs inside an existing tab, a card, the coach, or a full-screen detail sheet, not a new top-level destination.
- Before adding a new section/card to a screen, check it won't push the screen past one viewport on mobile; if it would, make it collapsible, scrollable inside the card, desktop-only, or move it into a detail sheet.

## Repo structure

- `web/` — Frontend: Next.js 16 (App Router) + React 19 + TypeScript (package manager: npm)
- `rag/` — Python 3.11 + FastAPI + LangChain RAG service: corpus, ingestion and evaluation. Production does not call it unless `RESEARCH_BACKEND=service` is set.
- `nutrition/` — Nutrition v2, USDA data, evaluation, Modal training and vLLM serving. See `nutrition/README.md` and `nutrition/serve/README.md`. Not used at runtime: Quick Log runs entirely on Gemini. The fine-tuned v1 model is in a Hugging Face repository that is not publicly visible (`nutrition/MODEL_CARD.md`).

The subprojects are independent; commands must be run inside the corresponding subdirectory.

## Frontend `web/`

```bash
cd web
npm install # install dependencies
npm run dev # local dev (http://localhost:3000)
npm run build # production build
npm run lint # ESLint
npm run typecheck # tsc --noEmit (always run after changing TS)
npm run format # Prettier
```

See `web/.env.local.example` for environment variables (Supabase / `GOOGLE_AI_STUDIO_API_KEY`; a single Gemini key covers all AI). Auth uses Supabase Auth (Google OAuth + email/password).

## Backend `rag/`

Dependencies are installed in the `rag/.venv` virtualenv; use that environment's interpreter, or activate it first:

```bash
cd rag
# Use the venv interpreter directly:
./.venv/bin/python -m pytest # run tests
./.venv/bin/ruff check . # lint
./.venv/bin/uvicorn backend_api:app --host 0.0.0.0 --port 8000 # start the service
./.venv/bin/python scripts/ingest_seed_kb.py # ingest the seed knowledge base
```

See `rag/.env.example` for environment variables (at minimum `GOOGLE_AI_STUDIO_API_KEY`; `VECTOR_BACKEND` defaults to `chroma`, and the cloud setup using `supabase` requires `SUPABASE_*`).

## Code map (must-read for newcomers / agents)

A few "counterintuitive" spots that trip people up on first read:

- **The home page is a single route + client-side view switching**: `web/app/page.tsx` is a server component (server-side auth + fetching dashboard data); the interactive shell is `web/components/dashboard/dashboard-client.tsx`. The two "pages" are switched via `activeNav` state under the same route (`components/layout/nav-items.ts`), they are **not** separate routes. Nav `id`s are `dashboard`/`nutrition` but the user-facing tabs are **Today / Record**: `dashboard`→Today (`dashboard-client`), `nutrition`→Record (`components/history/history-center.tsx`, combined diet + training per day, with 7-day trend charts). Today's workout is surfaced on Today via `components/dashboard/today-plan-card.tsx`; the plan detail sheet (`components/plans/plan-detail-sheet.tsx`) is opened from the home plan card. The old standalone Knowledge tab was retired and its evidence Q&A folded into the AI coach (only `components/knowledge/starters.ts` survives, feeding coach starter prompts).
- **The middleware file is `web/proxy.ts`, not `middleware.ts`**: Supabase session refresh + route protection + onboarding redirects live here. Identity resolution goes through `lib/auth/require-user.ts` (`requireUserId()` returns the Supabase user id); the cookie client used for auth is in `lib/supabase/{server,client}.ts`, kept separate from the service-role client `lib/supabaseClient.ts` used for data access.
- **The first step on Today**: `lib/queries/earlier-logs.ts` tells whether the user is new from the weeks Record already loads: with no plan and nothing logged, the log bar offers one example that only fills it, and creating a plan is a link until the first log. A week that could not be read never counts as empty. For everyone else, frequent foods put what is eaten near this hour first.
- **Pressed states and motion**: `app/globals.css` fades every pressed control; one with its own `active:` fill opts out with `active:opacity-100`. A new entry settles into its row once (`settle` on `EntryRow`) and Today's `DayLine` moves to its new value (`moves`), waiting while the Quick Log result hides it on phones. Text shows the new values at once, and reduced motion turns both off.
- **All data access goes through server actions**: `web/app/actions/*`. Frontend components never connect to Supabase directly; `web/lib/supabaseClient.ts` is `server-only` + service-role and importing it into a client component will break the build. Auth resolution uses `authedUserId()` / `getUserIdOrNull()` from `web/lib/auth/require-user.ts`; actions read `userId` internally and callers don't pass it.
- **Page data after a save**: Next.js runs a tab's server actions one at a time, so every extra read delays the next log. Nothing is read on mount that the dashboard payload already carries (today's rows, the active plan), the coach's history and the user settings load when first opened, and actions don't call `revalidatePath('/')` (React Query keeps its cache, so the re-rendered page would be ignored). Surfaces patch the caches (`lib/queries/{dashboard,history}.ts`), and `useLogChanges` (`lib/queries/log-changes.ts`) decides what still has to be read. A dashboard read also updates Record's copy of today.
- **A failed read is not an empty day**: `getDashboardData` names each part it could not read in `failed` (and returns `null` for `today` / `goals`); the history actions answer `null` or `{}`. The caches keep what an earlier read found (`lib/queries/{dashboard,history-reads}.ts`), and the page shows `LoadFailed` with Try again. Never fall back to empty lists, the default targets or "create a plan" when a read failed.
- **Earlier workouts ("last time", "Best yet", a workout's sets)**: `app/actions/training-history.ts`, read only when training or a workout in Record is opened. `workout_set_logs` has no `user_id` and the client bypasses row level security, so always start from the user's `workout_logs` rows. Old rows hold names such as "Bench Press 4 sets 6-8 reps 70kg": compare names with `exerciseKey` (`lib/metrics/training-history.ts`), never as they are stored.
- **An unfinished workout outlives its plan**: it is kept in the browser under user, plan and day. Look it up with `findTrainingDraft` (`lib/utils/training-draft-day.ts`), never only under the active plan's id: the plan can be deleted or replaced while the workout is minimized, and it can still be saved then (`finish_training_session` drops the plan link).
- **Finishing a workout**: with every planned set logged it is one tap. With sets left Training asks first and says how many; a failed save that is tried again with the same sets does not ask twice. The summary afterwards is the message on Today (`t.training.mode.summary`), so nothing has to be closed. Its time comes from the server, which leaves it out when an earlier call already stored the workout.
- **Error texts**: an action returns an `ActionError` code and logs the technical cause. `tError` shows an unknown code as it is, so never return a provider's or the database's own message.
- **Trends in Record**: `components/history/trends-sheet.tsx`. The charts use the week Record already holds; choosing 30 days reads only the 23 days before it (`recordOlderDays`). Last week's sentence and the strength lines come from one read, `getProgress`, each time the sheet opens. The sentence is rule-based (`lib/metrics/weekly-recap.ts`, Monday to Sunday), never an AI call, and never names a drop. A read that failed or waits for a connection counts as unread (`lib/queries/read-state.ts`) and shows `LoadFailed`.
- **Frequent foods on Today**: `components/dashboard/frequent-foods.tsx` logs one of the user's own foods again with one tap, without AI (`saveDietLog`). The list comes from the week Record already loads (`lib/queries/frequent-foods.ts` only watches that query), ranked in `lib/metrics/frequent-foods.ts`. A failed save is retried with the same entry id, which `saveDietLog` confirms instead of storing twice.
- **Logging to an earlier day, and an entry's day and time**: in Record an earlier day has its own log bar (`components/history/day-log-bar.tsx`, state in `hooks/use-day-log.ts`, above the list because that unmounts while a day loads). It is the same `quickLog` action with `when` (`{ date, time }`), and the day on screen wins over a day named in the sentence. A failed request is remembered with its day (`lib/utils/quick-log-request-id.ts`), and the server's request hash holds the day too, so one id never answers for two days. Both editors send a day and time only when the user changed them (`components/log-form/when-fields.tsx`), so any other edit leaves `logged_at` as stored. Once saving a changed one failed, they always send what is shown. `lib/utils/log-when.ts` turns the choice into `date` + `logged_at` for the page and the server, and refuses the future instead of falling back to today. A move adds up both days again; report it with `movedTo` through `useLogChanges`. Sets follow their workout, because they are found by its id.
- **"Last night" typed on Today**: Quick Log always stores under today. `pastDayHint` (`lib/utils/past-day.ts`, word rules, no AI) reads the typed line, and the result panel then offers Move to yesterday, or one button per entry when the line is about both days. Nothing moves without a tap. `useMoveEntries` (`hooks/use-move-entries.tsx`) uses the editors' own update actions and offers Undo. The day is the one before the entries' own day in the app time zone, so just after midnight "last night" is the evening that just ended.
- **Deleting an entry**: every list and editor goes through `useDeleteEntry` (`hooks/use-delete-entry.tsx`): the row is deleted at once and Undo stores it again under the same id (`restoreDietLog` / `restoreWorkoutLog`, safe to repeat). Never hold a delete back until Undo runs out. A workout trained in the app cannot be restored (its sets go with the row, and the database closes the session), so `deleteWorkoutLog` refuses it with `WORKOUT_HAS_SETS` until the user confirms, and it gets no Undo.
- **AI chat path**: browser → `web/app/api/ai/chat/route.ts` (SSE) → (personal data `lib/ai/user-context.ts` + research `lib/ai/rag-client.ts`). The search runs inside the app over `web/research-index/` (`lib/ai/research-index.ts`, vectors + BM25, same ranking as `rag/`); only the search query leaves, to Gemini's embedding model, never the profile or log. The index is built from the knowledge base by `web/scripts/build-research-index.mjs`, never edited by hand, and ships only works whose licence allows it. `RESEARCH_BACKEND=service` uses the `rag/` service instead. See `docs/research-index.md`. The model gets whole passages (`content`) up to `RESEARCH_MAX_CHARS` (`lib/ai/coach-limits.ts`); the user is shown the short `snippet`. The "From research" label needs at least one passage, and a failed personal-data read is named in `failed` and described to the model as unknown. The safety sections of the coach, plan and onboarding prompts are in `lib/ai/safety-prompt.ts`; the coach may name only the helplines listed there, each checked on the organization's own page; after changing them, try `docs/coach-safety-checks.md` by hand.
- **What the coach knows about the user**: worded for the model only in `lib/ai/coach-context.ts`. Every request carries `formatUserBrief` inside the system prompt: date and time, units, profile, goal and targets, so it must never hold text a user typed. Today's log, the six days before and the plan come with `get_user_stats`; earlier weights and reps with `get_training_history` (`lib/ai/training-history.ts`), which is read only when the model asks. There, every typed name goes through `quoted`, and the prompt calls such text data. Every list in those answers has a limit and says what it left out; a new one needs that too, because a user can store any number of exercises. A tool never takes a user id: the route binds the signed-in one. The active plan is checked for its owner, because the service-role client would read anyone's.
- **A coach turn ends in time**: `startCoachTurn` (`lib/ai/coach-turn.ts`) is the one clock of a turn: 30 s to the first word, 60 s in all, with shorter limits for planning and for a search inside it (`lib/ai/coach-limits.ts`). The chat route sends a `status` event as each step starts; never show a step the server did not report. When a search failed and no source was found, `researchUnavailable` makes the page say so, whatever the model writes. A turn that was stopped or ran out of time is not saved; a guest gets the AI action back when it was our fault (no model could answer or write a word, out of time), not when they stopped. Stop reaches the server only because `web/vercel.json` turns on `supportsCancellation` for that route.
- **Gemini model order**: every Google text and vision call tries `gemini-3.5-flash-lite` (default: 500 free requests/day, against 20 for each of the others) → `gemini-4-hydrogen` → `gemini-3.8-flash` → `gemini-3.6-flash`, moving on only when a model is out of quota (HTTP 429 / `RESOURCE_EXHAUSTED`), unavailable (HTTP 503 / `UNAVAILABLE`) or too slow (per-attempt time limit), stopping on invalid requests, auth errors and user cancellation, within a bounded total time, and never once a streamed reply has started showing text. The coach's answer step (`lib/ai/agent.ts`) also runs one more round of tools when a model answers with only a tool call, and when the first model of the order ends its reply with no visible text (`hasVisibleText`) it is asked once more in place of that round, then the next model; a backup model is never asked twice for this. An empty answer is never shown or saved. A made-up tool name gets data only when it is one of the exact names in `TOOL_ALIASES`; any other is told that nothing was looked up, logged or changed. Never guess from parts of a name: "no workout was ever logged" is a wrong answer to `get_food_history`. Don't call `openai.chat.completions.create` or the Gemini SDK with a single model: use `createChatCompletion` / `streamChatCompletion` (`web/lib/ai/chat-completion.ts`), `generateVisionJson` (`web/lib/ai/gemini-client.ts`) and, in `rag/`, `build_chat_model` (`rag/app/infra/llm_routing.py`). The order and the rules live in `web/lib/ai/model.ts` and `llm_routing.py`; keep the two in step. RAG embeddings are separate and have no fallback.
- **Nutrition parsing path** — Quick Log runs 100% on Gemini and never calls Modal: one request splits the input and estimates each food's calories and macros (`splitQuickLog`), then `addNutrition` validates the estimates without another model call. A food without a usable estimate fails the whole entry. New foods record `nutritionSource: gemini`; `qwen` and `gemma-v2` appear only on older saved results. The old `NUTRITION_*` and `QUICK_LOG_QWEN_BUDGET_MS` variables are ignored. Input that logs nothing (a question, reminder, plan, skipped meal) is a valid outcome, not an error: Gemini returns an explicitly empty list (`splitQuickLog` → `nothingToLog`), the action writes nothing (no rows, no request record, totals unchanged) and returns `nothingToLog: true`, and the log bars show a neutral "Nothing to log"; a malformed reply still returns `AI_PARSE_EMPTY`. For mixed input only the logged part is saved. The parser lives in `lib/ai/quick-log-parser.ts` (not in the `'use server'` action, so the eval can run it); its evaluation and baseline are in `docs/quick-log-eval.md`. Quick Log commits all segments through `commit_quick_log`; its migration must be applied before deployment. Finishing an in-app training session likewise goes through one transactional RPC, `finish_training_session` (summary + sets, idempotent on the session's `requestId`; only a strictly newer `revision` replaces a stored session, an identical retry is confirmed, and an older or different same-revision snapshot is refused as `SAVE_CONFLICT` — as is any save for a session whose workout was since edited or deleted in Record, which database triggers on `workout_logs` track); its migration must also be applied before deployment. The device clears its local session only when the server confirms the exact snapshot it submitted and that snapshot is still what it holds.
- **Meal photo path**: `components/log-form/meal-photo-upload.tsx` (starts as soon as a photo is picked; text typed in the Quick Log bar as the camera is tapped goes along as its note and is cleared once the photo is saved; "Not about this meal?" and Undo put it back) → `app/actions/parseFoodFromPhoto.ts` (one vision call) → `saveDietLog`. A confident photo is saved as one entry and opens the same result panel as a typed line, marked until checked; the parts Gemini saw live only in that panel (`components/dashboard/photo-parts.tsx`, `lib/metrics/meal-parts.ts`) and correct the entry's total. Low confidence, or numbers that fail the shared range check (`lib/validation/nutrition-check.ts`), open the review dialog and nothing is saved before the user confirms.
- **Guest ("Try the demo") accounts**: the sign-in page's demo button calls `app/actions/demo.ts`, which signs the visitor in with Supabase anonymous auth and seeds three weeks of sample data (`lib/demo/guest-demo-data.ts` builds it: every workout three times with rising weights, and meals that fit the goal's targets; `lib/demo/seed-guest.ts` writes it in four steps, because the visitor waits for it). Guests are ordinary signed-in users everywhere except AI: every action that calls a model (Quick Log, meal photo, coach, plan generation, the onboarding tip) first calls `chargeGuestAiCredit` (`lib/auth/guest-ai-credit.ts`), which is a no-op for signed-up users. `authedUserId()` and `getUserOrNull()` carry `isGuest` for this. A new AI entry point must charge too. Guests are deleted after three days by a database job (`docs/supabase-operations.md`).
- **"Today's workout" single source of truth**: `web/lib/plans/today-workout.ts` is a pure function; actions fetch data and then call it with the weekday of the app's calendar day (`weekdayIndex(getTodayDate())`) — don't reimplement it elsewhere.
- **One calendar day everywhere**: server code derives "today", week ranges and weekdays from `web/lib/utils/date.ts` (`getTodayDate` / `addDays` / `weekdayIndex`), never from `new Date().toISOString()` or `getDay()` — those follow the server's clock (UTC in production) and drift a day from the `date` column logs are written to. The same holds in the browser: meal grouping reads the hour with `minutesOfDay()` (app time zone, `APP_TIME_ZONE`), not `getHours()`. The app time zone is **America/Chicago** for every user, whatever their browser or the server is set to. Timestamps are stored in UTC and only read in that zone; it observes daylight saving time, so never hard-code an offset. In components, keep a selected day as a `YYYY-MM-DD` string and step it with `addDays` (not a `Date` with `setDate`), label it with `formatCalendarDate`, and show clock times with `formatClock` or `timeZone: APP_TIME_ZONE`.
- **Today's totals come from its entries**: `getDashboardData` adds up the day's `food_logs` / `workout_logs` rows, also for today's bar in the week chart. `daily_stats` is a cache that can be out of date after a failed refresh; never show it as today's total.
- **A new day while the app stays open**: `useAppDay` (`hooks/use-app-day.ts`) is the day the pages show. It turns at midnight in the app time zone or when the page is shown again, but not under an open form. `useDashboardData` then reads the new day, carries an unfinished workout over to it (`lib/utils/training-draft-day.ts`), and never shows yesterday as today when that read fails. Record moves along only if it was showing today. A full reload forgets the day the page was left on, so the first load also takes over yesterday's unfinished workouts, and only yesterday's. Where today already has a workout of the same plan, the older one is kept beside it under its own `requestId` (`moveTrainingDrafts`); neither may replace the other.
- **Goal and suggested targets**: `lib/metrics/daily-targets.ts` holds every rule and rounding step (deficit, surplus, floors, who gets no deficit, protein) and is pure: the pages show its result at once, and the server works it out again and refuses other numbers (`refuseTargets` in `lib/settings/goal-store.ts`). The goal and the mark for targets typed by hand (`customTargets`) are in `user_settings.preferences`; change them only through `preferencesColumn`, which keeps the other keys, inside `writeSettings`, in the same write as the targets. It writes only while the preferences are still the ones it read, so two saves at once cannot lose a key. No goal means "not set", never "maintain". Sex and activity level are never assumed either. `calculateDailyTargets` answers `null` for a result below 800 kcal: then there is no suggestion, and the user can only type targets. New details only offer new targets in Settings; nothing replaces the stored ones until the user accepts. A typed target below the floor needs a second tap. The coach is told the goal; Quick Log and plan generation are not. The onboarding tip is asked for only when the user taps it.
- **Pounds and feet**: everything stored, calculated or compared is in kg and cm; so is what the AI gets, except for the coach, which reads the user's own units. `lib/units.ts` is the only place that converts; components read the gym unit with `useGymUnit()`. The choice is in `user_settings.preferences` (`bodyUnits`, and `gymUnit` once it is set apart from the body), written by `updateUnits` through `writeSettings`, and comes with the dashboard payload so that the first paint has it. A field for a weight or height keeps a `Measure`: the stored value plus what was typed and in which unit, so an unedited value is sent back exactly as stored and switching units changes nothing. A planned weight is shown as one that can be loaded (`plannedIn`), a lifted one to the nearest 0.5 lb (`liftedIn`); compare stored kilos, never these, and ask `isHeavier` whether one is a gain: 60 kg typed in again as the 132.5 lb it reads is 60.1 kg. Only a new user gets lb from the device, by its time zone (`deviceBodyUnits`), never by its language. Text the model wrote (coach answers, the onboarding tip, plan and workout names) is shown as it is and can say kg.
- **What Quick Log refuses**: besides a food without a usable estimate, a workout with missing or impossible numbers (`aiWorkoutSchema`) fails the whole entry, and text over `QUICK_LOG_MAX_CHARS` is refused, never cut.
- **Calories of a finished in-app workout**: `lib/metrics/workout-calories.ts` (MET x body weight x time, with the time limited by the logged sets). Never derive them from the weight lifted.

## Conventions

- After changing the frontend, run `npm run typecheck`; after changing the backend, run `pytest` + `ruff check .`.
- The API contract files `rag/app/schemas/*.py` are marked LOCKED; changes require front/back coordination.
- Never commit any `.env` / `.env.local` (secrets).

## Local development setup

Copy the example environment files and add the required Supabase and Gemini credentials:

```bash
cp -n rag/.env.example rag/.env
cp -n web/.env.local.example web/.env.local
```

Start the services in this order:

The coach searches the index in `web/`, so only the frontend is needed. Steps 1 and 2 are for work on `rag/` itself, or for `RESEARCH_BACKEND=service`.

1. **RAG** (`:8000`): `cd rag && ./.venv/bin/uvicorn backend_api:app --host 0.0.0.0 --port 8000`
2. **First run only**, ingest the seed knowledge base: `cd rag && ./.venv/bin/python scripts/ingest_seed_kb.py` (requires `GOOGLE_AI_STUDIO_API_KEY` for Gemini embeddings).
3. **Frontend** (`:3000`): `cd web && npm run dev`

Check the RAG service at `http://127.0.0.1:8000/v1/health`; it should return `{"status":"healthy"}`. The backend commands above use the `rag/.venv` environment; on Windows, use its `Scripts` executables.

Common verification commands:

| Subproject | Command |
|--------|------|
| Backend tests and lint | `cd rag && ./.venv/bin/python -m pytest` and `./.venv/bin/ruff check .` |
| Frontend lint and types | `cd web && npm run lint && npm run typecheck` |
| Quick Log save integrity | `cd web && npm run test:db` |
| Quick Log replay evaluation | `cd web && npm run eval:quicklog -- --subset` |
| Frontend build | `cd web && npm run build` |

See [`DEVELOPMENT.md`](./DEVELOPMENT.md) for platform-specific setup and troubleshooting.
