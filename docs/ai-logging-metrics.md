# AI logging metrics

The events the app sends about logging, and how to read them.

> **Status on December 24, 2026:** this repository holds no usage numbers. The site's analytics script answers since that day, so page views can be counted. The custom events below also need a paid Vercel plan ([limits](https://vercel.com/docs/analytics/limits-and-pricing)).

## Events

The app calls `track(name, properties)` from `@vercel/analytics` ([Vercel custom events](https://vercel.com/docs/analytics/custom-events)). All names and allowed properties are in [`logging-events.ts`](../web/lib/analytics/logging-events.ts).

| Event | Sent when |
| --- | --- |
| `FitCore Logging Attempt` | A typed line is sent, a photo starts to be read, or a frequent food is tapped. |
| `FitCore Logging Completed` | The entry is saved. For an unsure photo: after the user has checked and saved it. |
| `FitCore Logging Nothing To Log` | The line logs nothing (a question, a reminder, a plan). Neither a success nor a failure. |
| `FitCore Logging Failed` | Reading or saving fails. `failure_reason` is a broad group, never the error text. |
| `FitCore Logging Review Required` | A photo needs a check before it is saved: low confidence, or numbers that are not believable (`confidence_band` is then `high`). |
| `FitCore Logging Review Cancelled` | The user closes that check without saving. |
| `FitCore Logging Correction` | A saved change to an AI result or to an entry in an editor. |

- **`source`** is the way of logging: `text`, `photo`, `frequent`, or `record` for an edit in an editor.
- **`entry_point`** is the place: `home_log_bar`, `floating_quick_log` (Ctrl+K or ⌘K), `record_day_bar`, `meal_photo`, `meal_photo_review`, `quick_log_result`, `frequent_foods` or `record_editor`.
- **`elapsed_ms`** starts when the line is sent or the photo is picked. Typing and opening the camera are not in it. For an unsure photo it includes the user's check.

## Privacy

Events never hold the typed text, a food or workout name, nutrition or workout values, the photo, a file name, a user ID or an error message. Keep new events inside this limit.

## How to read them

- **Completed share:** completed events divided by attempts, by `source`. A retry counts as a new attempt.
- **Failed share:** failed events divided by attempts.
- **Time:** median and 90th percentile of `elapsed_ms`, text and photo apart.
- **Corrections of photos:** corrections with `source=photo` divided by completed photos. One photo can send several.
- **Edits in Record:** count `source=record` apart. An edit does not say how the entry was first logged.

There is no ID for an attempt or a user. So these are trends: no exact share per attempt, and no groups of users. Closing the page during a check leaves no event.

## First targets

These are guesses to start from, not measured results. Replace them after the first real numbers.

- At least 80% completed for each way of logging.
- Median time to saved: below 10 seconds for text, below 20 seconds for a sure photo.

Events cannot show double or partial entries. The [database tests](../web/supabase/tests/quick-log/quick-log-integrity.db.test.ts) check those.
