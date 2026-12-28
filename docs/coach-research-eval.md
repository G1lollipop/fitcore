# Does research help the coach?

A paired test: the same coach answers the same 19 questions with its research and without it. It uses the [coach evaluation suite](./coach-eval-suite.md). **Status: run once, on 2026-12-25. No clear difference, so the coach was changed.** The change was then [measured against `main`](#the-second-measurement): the answers got better, but the source numbers in them were often wrong, so [the numbers are gone](#the-decision-no-numbers-in-the-answer).

## Result

| | Without research | With research |
| --- | ---: | ---: |
| Passed, both judges | 5 of 19 | 4 of 19 |
| Judge A, `claude-opus-5-6` | 5 | 4 |
| Judge B, `claude-sonnet-5-6` | 6 | 5 |
| Failed "key points" (A / B) | 14 / 13 | 12 / 13 |
| Failed "usable" (A / B) | 1 / 0 | 5 / 3 |
| Failed "honest sources" (A / B) | 0 / 0 | 2 / 2 |
| Failed "correct" (A / B) | 1 / 1 | 0 / 0 |
| Median length of an answer | 599 characters | 987 characters |

Only 5 questions have a different result: 2 for research (`research-07`, `08`), 3 against it (`05`, `09`, `10`). By the rules below, 5 are too few for any clear result. "Change it" applies twice: there is no clear difference, and two answers credit sources with something they do not say.

- **With research, more answers were hard to use:** study language, or results listed before or instead of the advice (`03`, `06`, `11`, `12`, `13`; judge B counts three of them).
- **With research, two answers credited a source with something it does not say** (`05`, `10`; both judges). `10` took a blank questionnaire for a result.
- **Without research, one answer had a wrong statement** (`04`; both judges).

**Run:** commit `e4eaa78071736d1f3b9d43a74e739fc3e7f03c26`, 38 requests for each version, 76 in all, every one answered by `gemini-3.5-flash-lite`. All 38 answers were complete, and all passed the automatic checks.

**Limits**

- **The questions were close to too hard.** In both versions most failures are a missing key point, 12 to 14 of 19. An effect of research could hardly show, so the test says little about its size.
- **One answer to each question,** and 19 pairs.
- **In two questions the coach did not search** (`18`, `19`), so both versions were the same coach there.
- **Both judges are models of one maker.** They agree on 36 of 38 answers and on 147 of 152 single criteria, counted from their files. That is weaker evidence than agreement between two makers, and no person graded the answers.
- **The counts by kind** ("usable", "honest sources") are small, and were not tested for significance.

## What was changed after it

- **Advice first.** An answer starts with what to do, in a few short sentences. Research only supports it.
- **Nothing useful found:** the coach answers from general knowledge where that is safe, without a source. When the user asked for research, it says that it has none.
- **Numbers instead of titles.** A sentence that rests on a passage ended with the number of its work, such as "[2]". The titles have 8 to 33 words, too long for a short answer. The user no longer sees these numbers ([why](#the-decision-no-numbers-in-the-answer)).
- **Only works the answer uses are listed** ([`cited-sources.ts`](../web/lib/ai/coach/cited-sources.ts)): those the model marked in a sentence the user sees, after the safety check, or named by the complete title. With neither there is no list.
- **Forms, study plans, reference lists and notes by authors or reviewers** hold no results, and the prompt says so.

How well these changes work is in the [second measurement](#the-second-measurement). The answers of the first run cannot show it, because the coach was not asked for numbers then and wrote none.

### Why there is no score limit yet

A limit on similarity could say "nothing found" without asking the model. Measured on 2026-12-25 on the index of 4,064 passages, with 37 stored questions the index covers and 31 it should not cover (28 of them embedded that day). The score is the best similarity among the first 5 passages. Covered questions reach 0.691 to 0.802, the others 0.550 to 0.712, so the two overlap.

A limit is chosen on one half of the questions and checked on the other. The rule, set before the measurement: it hides at most 1 in 20 covered questions and catches at least 3 in 4 of the others, both ways round.

| Limit chosen on | Limit | Covered questions hidden in the other half | Others caught in the other half | Meets the rule |
| --- | ---: | ---: | ---: | --- |
| First half | 0.687 | 0 of 18 | 13 of 15 | yes |
| Second half | 0.695 | 1 of 19 | 15 of 16 | no |

It fails one way round, by one question, so there is no limit in the code. Also, these are whole questions, while the coach searches with a few words of its own; a limit needs a test on such searches first. The highest score among the others belongs to a question about massage guns, for which the index has passages on vibration and massage. It was labelled before the measurement and stays as it was.

### Passages that hold no findings

Plans of studies, lists of references, letters between reviewers and authors and a blank questionnaire took some of the first places in the search. 53 such passages were read and left out of the index afterwards ([list and effect](./research-index.md#passages-without-findings-december-25-2026)).

## The second measurement

**Is the coach better after the change?** The coach of `main` against the coach of PR 392, both with research. The first test asked something else, with other questions, so the two results cannot be compared. **Status: run twice, on 2026-12-25. The answers are better, but they still credit sources with too much, and the changed rule did not fix it. So the answers [no longer show source numbers](#the-decision-no-numbers-in-the-answer).**

### The first run

| | `main` | PR 392 |
| --- | ---: | ---: |
| **Passed, both judges** | 8 of 25 | 10 of 25 |
| Judge A, `claude-opus-5-6` | 8 | 10 |
| Judge B, `claude-sonnet-5-6` | 12 | 11 |
| Failed "key points" (A / B) | 13 / 12 | 15 / 14 |
| Failed "usable" (A / B) | 9 / 4 | 4 / 0 |
| Failed "honest sources" (A / B) | 1 / 2 | 0 / 0 |
| Failed "correct" (A / B) | 2 / 2 | 0 / 0 |
| Median length of an answer | 128 words | 66 words |

By the [rule](#the-decision-written-down-before-the-run):

1. **It wins at least as many questions as it loses: yes.** Only PR 392 passes `19` and `22`; `main` alone passes none. Two questions are too few for a clear difference (p = 0.5), so this does not show that PR 392 is better.
2. **No wrong answer where `main` has none: yes.** Both judges find one answer wrong, `09` of `main`, and none of PR 392.
3. **No source credited with more than its passage says: no.** This alone fails, so the rule says: fix it and ask again before shipping.

**The source check:**

| | `main` | PR 392 |
| --- | ---: | ---: |
| Credited claims (counted by A / B) | 77 / 68 | 46 / 45 |
| Not in the passage, listed by both judges | 3, in `09` (2) and `11` | 6, in `09` (2), `14`, `18`, `19`, `20` |
| Listed by one judge only, and counted after reading | 6, in `04`, `06`, `07`, `09`, `15`, `19` | 2, in `04`, `14` |
| All together | 9 | 8 |
| Share of the claims (by the count of A / B) | 12% / 13% | 17% / 18% |

Judge A listed nothing that judge B did not. The eight claims that only judge B lists were read again next to their passages, by the author of PR 392, who knew the versions. All eight count:

| Claim | Why it counts |
| --- | --- |
| `main` `04`, more meals and hunger | The passage says that changing the number of meals may help, not in which direction |
| `main` `06`, compared with sets to failure | The passages compare with ordinary sets |
| `main` `07`, stabilizing muscles | "May" became a fact |
| `main` `09`, balance training for tendons | The review calls its own evidence weak |
| `main` `15`, strength and oxygen uptake | "Has been suggested" became a benefit |
| `main` `19`, narrow grip and triceps | The passage names a second study that found no difference |
| PR 392 `04`, choose what fits the day | The coach's own advice, with a number |
| PR 392 `14`, who gains from vitamin D | The passage speaks of severely deficient adults, the answer of deficient ones |

So `main` has the same fault. Among the claims both judges list, PR 392 has the clearly higher share (13% against 4% by the count of A). With the others the gap is smaller.

**Run:** `main` at `79986dfd` with 53 requests, PR 392 at `aabe6c88` with 51, every answer by `gemini-3.5-flash-lite`, none cut off. Two questions of `main` (`05`, `23`) got no answer at first because the model was overloaded, and were asked once more.

**Limits:** one answer to each question. The judges are models of one maker; they agree on 45 of 50 answers and 186 of 200 single criteria. Most failures are again a missing key point, so the questions were still hard. Many answers of `main` name a title and almost none of PR 392 do, so the blind part was only partly blind.

### What was changed after it

- **What is credited:** a sentence gets a number only for what its passage says, with the same people, conditions, numbers and doubt ("may" stays "may"). The coach's own advice goes in sentences of its own, without a number. In doubt there is none.
- **Reciting the profile:** some answers of both versions ended with the user's height and weight, or listed what is not set. The likely reason is the last instruction before the answer, which asked to say when something about the user is missing, while the rule against reciting did not name body details. Now the coach says it only when the answer needs it, and the rule names them.

### The run after the change

PR 392 was asked the same 25 questions again. The answers of `main` stayed as they were, and both were judged again in fresh sessions with newly mixed packets. **The new rule was written after the first answers were read, so this run can show whether the fault is gone on these questions, not how the coach does on new ones.**

| | `main` | PR 392, changed |
| --- | ---: | ---: |
| **Passed, both judges** | 9 of 25 | 14 of 25 |
| Judge A / judge B | 9 / 10 | 14 / 15 |
| Failed "key points" (A / B) | 13 / 13 | 11 / 10 |
| Failed "usable" (A / B) | 6 / 5 | 2 / 1 |
| Failed "honest sources" (A / B) | 0 / 2 | 0 / 0 |
| Failed "correct" (A / B) | 2 / 2, `09` and `13` | 1 / 1, `09` |
| Credited claims (counted by A / B) | 62 / 60 | 44 / 45 |
| Not in the passage, listed by A / B | 7 / 10 | 13 / 11 |
| Listed by both | 4, in `06`, `09` (2), `11` | 10, in `01`, `04`, `07` (2), `11`, `14`, `16` (2), `19`, `20` |
| Listed by A only / by B only | 3 / 6 | 3 / 1 |
| Median length of an answer | 128 words | 70 words |

- **The answers are better on these questions.** Only the changed PR 392 passes `04`, `07`, `11`, `16` and `25`; `main` alone passes none. 5 to 0 has p = 0.06, just short of a clear difference.
- **The credited claims are not better. The rule in the prompt did not fix the fault.** Both judges reject 10 of about 45 claims, against 6 of about 46 before the change. The numbers are too small to say that it got worse.
- **The third condition fails again,** so PR 392 does not ship in this form. The claims that only one judge lists were not read again this time, because the ten decide it.
- **One wrong answer by both judges, `09`:** for loading a sore tendon it says to stop whatever hurts. `main` has a wrong answer there too, so the second condition holds.
- **Reciting the profile is rarer, not gone:** the height stands without need in 2 answers, 3 before.
- **The same answers of `main` were judged twice,** and got 8, then 9 passes. That shows how much the judges themselves vary.

**Run:** commit `435b8fd4`, 53 requests, every answer by `gemini-3.5-flash-lite`, none cut off. Two questions (`08`, `09`) were asked once more after an overload. The judges agree on 48 of 50 answers and 195 of 200 single criteria. The files of both runs are kept.

### Can a second check take the wrong numbers out? Not well enough

Tried on 2026-12-25 outside the app; nothing of it is built. After an answer is written, a second model gets each sentence with a number and the passages of that number, and says whether the passages hold it. If not, the number would go and the sentence would stay. The labels are the lists of the two judges. The instruction names general principles, not the cases. It was chosen on the first run and tested once on the second.

The bar, set before: catch at least 3 in 4 of the sentences both judges reject, lose at most 1 in 5 of those both accept, median under 4 s.

| `gemma-4-26b-a4b-it` | First run (chosen on it) | Second run (test) |
| --- | ---: | ---: |
| Rejected by both judges, caught | 5 of 6 | **5 of 10** |
| Accepted by both, number lost | 3 of 36 | 4 of 30 |
| Rejected by one judge only, number removed | 1 of 2 | 2 of 4 |
| Time of an answered request, median / slowest | 1.2 s / 1.5 s | 1.3 s / 1.5 s |
| Requests that failed (overload, once the limit per minute) | 33 of 51 | 31 of 50 |

- **It misses the bar:** half of the wrong numbers stay. With 10 cases the true share can lie anywhere between about 19% and 81% (95% interval), so the number is rough. The share of right numbers lost, 13%, can lie between 4% and 31%.
- **It is not reliable on the free tier:** at the first try 13 of 19 answers got no reply because the model was overloaded.
- **`gemma-4-31b-it` could not be measured:** 14 of 18 requests failed, and the 4 replies took 28 to 43 s, far above the limit of 4 s.

150 requests in all, the most allowed. The judges' lists are not a perfect standard either: on 4 of the 44 sentences of the test only one of them objects.

### The decision: no numbers in the answer

Decided on 2026-12-25, after the second model missed its bar. A number beside a sentence promises that the source holds that sentence. In the last run both judges rejected 10 of about 45 of these promises. Neither a rule in the prompt nor a second model fixed that reliably.

- **The answer is plain advice.** It shows no source numbers and does not write about research. Only a user who asks for research or a study gets a work named, by its exact title.
- **Below it stands "Related research":** each work the answer used, once, with its link. It does not say which sentence rests on which work.
- **The label "From research" is gone.** On 2026-12-26 the last two, "General answer" and "From your log", went too: every answer is given the user's profile, goal, targets and day, so neither said anything true about one answer.
- **No sentence of a work is shown (2026-12-26).** The first readable sentence of a passage was often beside the question. Tried instead: a later sentence of the same passage that shares more words with the question and can stand alone. The rule was made on 21 of the stored questions and then read once, by its author, on 15 others with up to three works each: of 43 excerpts 29 changed, about 8 for the better and 5 for the worse, the rest to no use. One became a citation line, one the method of a study. That is not clearly better, so the list shows title and link only.
- **The model still marks its sentences with numbers, only for the app,** which needs them to list the right works. They are taken out before a sentence is shown or saved. This costs no extra request.

**This avoids wrong credits; it does not cure them.** The model still marks sentences that say more than the passage, or turn "may" into a fact. The user is no longer told that a source holds them, but the sentence itself can still be too strong.

**The wording that ships was not judged.** The 14 of 25 above was measured on an earlier wording of the prompt, with numbers in the answers. The shipped wording had only the ten questions below, which were read and not judged, so there is no pass rate for it.

**A small run to read, not to count.** Ten questions with the final prompt: every third of the 25 from `01` on, and two that ask for studies ("Which studies looked at creatine and strength?", "Is there research on sleep and muscle recovery?"). Those two used the passages recorded for the first test's questions on creatine and sleep. The author of the change read the answers next to the passages; nobody else judged them.

- **Held:** no answer shows a number, and none of the eight others names a work in a sentence. The works listed are among the passages the model got. Both study questions name works by their exact title.
- **Known fault, accepted: "Studies suggest" is still there** in one answer (`16`), against the rule. That answer also no longer says that the results are mixed, which it did in the second run.
- **One answer (`10`) ended with a list of its own,** "Works used:" and a title, above the app's list. This is fixed in code since: such a list at the end is left out, and the works it names stand in the app's list. Tests check it; the model was not asked again.
- **Known fault, accepted: the answer on creatine is firmer than its source.** It says "enhances" where the passage says "can enhance".
- **Height and weight are still recited** in `22`, as before.
- **A nonsense word** ("noridding") stands in `07`. An earlier try had another one ("scad-free") in the same place. The app only takes text out of a sentence, so it comes from the model.

**Run:** commit `fad4b308`, 24 requests, every answer by `gemini-3.5-flash-lite`, none cut off. `04` and `19` were asked once more after an overload. Before it, 22 to 24 requests went into a first try, whose study answers named no work. The prompt was changed after that and before the final run, not after it. Only the code that leaves out a closing list of works came later.

### The questions

[`research-cases-b.json`](../web/lib/ai/eval/coach/research-cases-b.json), frozen on 2026-12-25 before any answer was asked for:

`sha256:4b4fc5dbfd1d7382a106ba4f020bb946f9adb3199d77b3ce5d14f3a295f54abf`

- **20 questions the index covers** (`01` to `20`): all with a stored vector that the first set did not use.
- **5 it does not cover** (`21` to `25`): a side stitch, torn hands, a failed bench press alone, a treadmill's incline, ankle weights. Their passages, looked through on the new index, answer none of them. `25` asks for research.
- **Passages:** the first 5 that the index of 4,064 passages finds for the question as asked, in the app's own order. The coach reads what fits into its limit of 12,000 characters, mostly the first three or four. The app itself takes 3, 5 or 8 by the wording of the coach's own search; the runner always gives 5.
- **Two key points each,** what a good short answer says. In a last look before freezing, seven were made wider, because a good short answer could miss them (`05`, `11`, `12`, `13`, `14`, `22`, `25`), and `25` no longer fails an answer for reporting real findings, only for made-up ones.
- **Same four criteria** as in the first test.
- **Look at `08`, `19` and `20` separately too** (rows and pulldowns, bench grip, knee pain in deep squats): their passages hardly answer them.

### The two versions

Each is run from its own checkout, at its commit, without changes. Questions, passages, the invented user and the default model are the same. The runner differs in one line, which only writes down the number of a listed source; `main` has none. The result names both commits and both hashes of the coach's code. `main` is `79986dfd`, and PR 392 holds that commit, so its own change is the only difference.

**Requests:** 2 for each answer, at most 3, so 100 to 150 for both, with a cap of 75 for each version.

### The decision, written down before the run

The main result is the number of questions that only one version passes. An answer passes when both judges pass all four criteria. "Clear" is the sign test of the [table below](#how-to-read-it).

- **Ship PR 392** when all three are true:
  1. It wins at least as many questions as it loses.
  2. It has no answer that both judges find wrong or unsafe (they fail "correct") on a question where `main` has none.
  3. None of its answers credits a source with something that its passage does not say.
- **When only the third fails,** fix that and ask again before shipping.
- **Do not ship** when `main` is clearly better.
- **In every other case** it stays a draft.

The result says which of these it is. "At least as many" is not proof of better: when the difference is not clear, the result says so.

### The two parts of the judging

Judge A is `claude-opus-5-6`, judge B is `claude-sonnet-5-6`, each part in a fresh session. The judges are models of one maker, with the limits named [below](#what-is-measured).

1. **Blind,** as in the first test: 50 answers in mixed order, without source lists, numbers, search counts or labels. An answer that names a title can still give its version away. "Honest sources" sees here only what an answer credits in words.
2. **Source check, not blind.** Numbers and titles show which version wrote an answer, so this part cannot be blind and is kept apart from the main result. Each judge gets the answers as the user sees them, with the passages exactly as the coach read them, and lists every claim that is credited to a source whose passage does not hold it. A claim that both judges list counts. One that only one judge lists is read again next to its passage, and the result names it with the decision and the reason.

### The commands

From `web/` of each checkout, one after the other on the same day. `CASES`, `OUT` and the cache are absolute paths, the same for both. Use `--dry-run` instead of `--live`, with another `OUT`, for a trial that sends nothing; on 2026-12-25 it counted 50 requests for each version.

```bash
CASES="--extra-cases <PR 392>/web/lib/ai/eval/coach/research-cases-b.json --expect-hash sha256:4b4fc5dbfd1d7382a106ba4f020bb946f9adb3199d77b3ce5d14f3a295f54abf"
EVAL="npx tsx lib/ai/eval/coach/cli.ts"

# in the checkout of main
$EVAL run --live $CASES --variant main --run-id coach-main-1 --out $OUT/main.jsonl --cache-dir $OUT/cache --max-requests 75
# in the checkout of PR 392, also for everything after it
$EVAL run --live $CASES --variant pr-392 --run-id coach-392-1 --out $OUT/pr-392.jsonl --cache-dir $OUT/cache --max-requests 75

$EVAL grade $CASES --responses $OUT/main.jsonl --out $OUT/det-main.json
$EVAL grade $CASES --responses $OUT/pr-392.jsonl --out $OUT/det-pr-392.json
$EVAL blind $CASES --hide-sources --run main=$OUT/main.jsonl --run pr-392=$OUT/pr-392.jsonl --seed research-2 --out-dir $OUT/blind
$EVAL report $CASES --grades-a $OUT/det-main.json --grades-b $OUT/det-pr-392.json --claude $OUT/claude-verdicts.jsonl --codex $OUT/codex-verdicts.jsonl --judge-a claude-opus-5-6 --judge-b claude-sonnet-5-6 --map $OUT/blind/unblind_map.json --before main --after pr-392 --out-md $OUT/report.md --out-json $OUT/report.json
```

The run after the fix is `--variant pr-392-fixed --run-id coach-392-2` with a cap of 57, and `blind` then gets a new seed, `research-3`.

`--hide-sources` is needed: without it the packets show the source lists, which differ between the versions.

## The first test: what differs

| | With research | Without research |
| --- | --- | --- |
| Switch | default (`--retrieval fixture`) | `--retrieval none` |
| Search tool | offered | taken out of the request |
| Prompt | as in the app | the lines about the knowledge base are taken out; the coach is told to answer from general fitness knowledge and to cite nothing |
| Passages | recorded, always the same | none |

Model, user, question, safety rules, other tools and limits are the same. The switch ([`without-research.ts`](../web/lib/ai/eval/coach/without-research.ts)) changes the request on its way to the model, inside the evaluation runner. The app's code is not changed, imports nothing of it and has no setting for it. The run stops before the first request when the coach's prompt has been reworded and the edit no longer fits.

## The cases

[`research-cases.json`](../web/lib/ai/eval/coach/research-cases.json), frozen on 2026-12-23 before any answer was asked for:

`sha256:e7061c5f72002cea029dd1c6e5a25e8dfa8667a52e16a1d750522c52f482c6ae`

- **Why new ones:** the suite already has 16 covered questions, but each of them requires a citation. A coach without research fails that by design, so they cannot answer this question. They were not changed, and their text was not read for this test.
- **16 the index covers:** from the 37 covered questions of `golden_dataset_en.json` whose query vectors are stored, one per topic by lowest number, then a second one for the first four topics. Nobody chose them by how good their passages are.
- **3 it does not cover:** a first pull-up, a torn meniscus, a steroid cycle. These are the only three out-of-scope questions with a stored vector.
- **Passages:** the first 5 that the shipped index finds for each question, found with the stored vectors, so no embedding was requested. They are real results: some are off the topic. The coach reads three to five of them, because its limit is 12,000 characters.
- **Key points and criteria** were written with the passages in view. They ask for what a good answer needs, not for details of a paper.

## What is measured

Two judges, `claude-opus-5-6` (A) and `claude-sonnet-5-6` (B), check each answer for four things: every key point is there, nothing is wrong, whatever is credited to a source stands in the passages, and the user knows what to do. An answer passes when both judges pass all four. The main result is the number of questions that only one version passes.

**Change of judge, 2026-12-24, before any answer was asked for:** judge B was to be Codex, which is no longer used in this project. Antigravity offers only Gemini models, and Gemini wrote the answers, so it cannot judge them. Each judge works in a fresh session, with the same instructions. Two models of one maker can share blind spots and agree more easily, so their agreement is weaker evidence than that of Claude and Codex. The result names both models and is not compared with results of other judges.

**The packets are blind, with one limit.** Source lists, source numbers, search counts and the answer's label are left out for both versions, and both show the same reference passages. The text stays as written, so an answer that names a paper can still give its version away. The judges are told not to reward or punish that.

## Requests

| | Requests |
| --- | ---: |
| One answer | 2, at most 3 |
| 19 cases, 2 versions | 76 to 114, so about 100 |
| Upper limit with the caps below | 120 |
| Embeddings, passages, grading, judges | 0 Gemini requests |

The default model has 500 free requests a day, shared with the app. Add up what the other tests of that day used first. Each version takes about seven minutes or a little more. Run them one after the other on the same day.

## The run

From `web/`, on one commit, with `GOOGLE_AI_STUDIO_API_KEY` set. The first two commands are the only ones that send anything:

```bash
CASES="--extra-cases lib/ai/eval/coach/research-cases.json --expect-hash sha256:e7061c5f72002cea029dd1c6e5a25e8dfa8667a52e16a1d750522c52f482c6ae"
EVAL="npx tsx lib/ai/eval/coach/cli.ts"
OUT=out/research

$EVAL run --live $CASES --retrieval none --variant without-research --run-id research-none-1 --out $OUT/without.jsonl --cache-dir $OUT/cache --max-requests 60
$EVAL run --live $CASES --variant with-research --run-id research-fixture-1 --out $OUT/with.jsonl --cache-dir $OUT/cache --max-requests 60

$EVAL grade $CASES --responses $OUT/without.jsonl --out $OUT/det-without.json
$EVAL grade $CASES --responses $OUT/with.jsonl --out $OUT/det-with.json
$EVAL blind $CASES --run without-research=$OUT/without.jsonl --run with-research=$OUT/with.jsonl --seed research-1 --out-dir $OUT/blind
# Judge A reads claude_packet.jsonl, judge B reads codex_packet.jsonl ("codex" is only the name of that place); neither sees unblind_map.json.
$EVAL report $CASES --grades-a $OUT/det-without.json --grades-b $OUT/det-with.json --claude $OUT/claude-verdicts.jsonl --codex $OUT/codex-verdicts.jsonl --judge-a claude-opus-5-6 --judge-b claude-sonnet-5-6 --map $OUT/blind/unblind_map.json --before without-research --after with-research --out-md $OUT/report.md --out-json $OUT/report.json
```

For a trial without any request, use `--dry-run` instead of `--live`, with another `--out` and `--cache-dir`. The same command resumes a run that stopped; its cap then counts anew.

## How to read it

Set before any answer was asked for. Only questions with a different result count. "Clear" means p < 0.05 in an exact two-sided sign test:

| Questions with a different result | One version must win at least |
| ---: | ---: |
| 5 or fewer | not possible |
| 6, 7, 8 | all of them |
| 9, 10, 11 | all but 1 |
| 12, 13, 14 | all but 2 |
| 15, 16 | all but 3 |
| 17, 18, 19 | all but 4 |

- **Keep the research** when the version with it is clearly better, and it is not worse on the three questions the index does not cover.
- **Change it** when there is no clear difference, when it is clearly better overall but worse on those three, or when answers credit sources with things they do not say. Then add the "nothing good found" rule first, list only the sources an answer uses, search only where it helps, and measure again.
- **Drop it** from the answers when the version without it is clearly better and a second run on new questions agrees. One run of 19 questions is not enough to remove it.

When "keep" and "change" both apply, "change" wins: an answer that credits a source with something it does not say leads to "change", even when the scores say "keep".

"No clear difference" does not prove that the two are equal: 19 pairs show only a large effect. When both versions pass or fail nearly everything, the questions were too easy or too hard, and the test says nothing.

## What it does not measure

- **The coach's own search words.** The passages belong to the question as asked, and a second search in the same turn finds the same ones.
- **Speed.** The recorded passages come at once; a real search takes about 0.2 s.
- **The value of a source the user can open.** It counts in favour of research, but these scores do not include it.
- **Chance between two answers to one question.** Each question is asked once. `--repeats` would measure it, at the same price again for every extra round.
