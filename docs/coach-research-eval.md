# Does research help the coach?

A paired test: the same coach answers the same 19 questions with its research and without it. It uses the [coach evaluation suite](./coach-eval-suite.md). **Status: ready, not run.** It was to wait for the comparison of the old and the new coach. That one [ended on 2026-12-24](./coach-eval-suite.md#stopped-after-round-1), so nothing holds this test back any more.

## What differs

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
