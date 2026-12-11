# R6.3: realistic mentions, selector-v4 (December 10)

**Why.** R5 found the LoRA selector falls to 55% alone on mentions phrased unlike its training data.
R3's mentions are FDC's own words: "chickpeas from dried", "sprouted wheat toasted bread",
"drummettes of chicken "wings" with hot sauce from other sources". selector-v4 is selector-v2 (the
data R5's selector trained on) with each mention rewritten the way people type it. No model chose a
food or a portion: every label is kept from v2.

```bash
python -m data.rewrite_selector   # uses data/rewrites-r6.3.jsonl; calls Modal only for new mentions
```

## How

1. **Rewrite.** Qwen3.5-9B (untuned, pinned in `serve/bakeoff_modal.py`, L40S), greedy, one batch
   of the 2,381 distinct mentions in v2 train and val. The prompt (`REWRITE_SYSTEM`, 8 hand-written
   examples) asks to keep the food and every detail that changes its nutrition, drop database
   wording, and return an already natural mention unchanged. The replies are committed in
   `data/rewrites-r6.3.jsonl`, so the build is reproducible without Modal.
2. **Guard** (`faithful`). A rewrite is not used, and the example keeps its original mention, if it:
   - drops or adds a word that changes the food: sweetened, meatless, nonfat, decaf, lean, whole
     grain, skin, raw, fried, breaded, salted, drink;
   - drops or adds a size word the label's portion depends on: miniature, mini, single-serving,
     individual, snack or fun size, jumbo (the owner's decision on the spot check's crackers row);
   - keeps no word of the original whole ("chop" → "chopped" fails);
   - or is listed in `REVIEWED_UNFAITHFUL` (one, from the spot check: "… white pizza with
     vegetables" → "… pizza bagels").

   An unguarded first build showed why: "pre-sweetened iced tea" → "unsweetened iced black tea",
   "queso anejo" → "aged cheddar cheese", "meatless … pasta" → "… pasta", "baked potato … with meat"
   → "…, no meat".
3. **Rebuild each example as the R6.0 pipeline asks:** canonical mention, quantity 1, candidates
   retrieved again (`candidates_for`). The gold food replaces the last candidate if retrieval misses
   it (131 train examples), unless the rewrite shares no word with the original (1 dropped). The
   gold portion's letter is re-found among the new prompt's portions (every v2 prompt reproduced
   exactly, so every old letter could be traced).
4. **"none" examples** are rebuilt with v3's strict rule (no candidate shares a word with the
   mention or its alias). 427 couldn't fill 8 candidates and were dropped.
5. **Consistency rule:** one gold food per canonical mention. 67 train mentions had conflicting
   golds; the most common one is kept and 92 examples are dropped.
6. **Leakage:** any rewrite within Jaccard 0.8 of a mention or phrase in phrases-v1 dev or test
   (the R6 dev set) or phrases-v2 is dropped: 329 train, 50 val. This is stricter than R3's check,
   which compared whole phrases including their numbers.

## Result

| | selector-v2 | selector-v4 |
| --- | --- | --- |
| train | 4,091 | 3,242 |
| val | 282 | 220 |
| train mentions in new wording | 0 | 1,229 (38%) |
| "none" share (train) | 15.8% | 5.5% |
| gold at rank 1 (train) | 35% | 42.6% |
| quantity shown | as logged | 1 (R6.0) |

Of the 2,381 distinct mentions: 1,208 came back unchanged (mostly already plain: "basil",
"chickpeas", "venison"), 1,040 changed and passed the guard, 131 changed and were rejected, 2 were
unusable.

Rank 1 rose because retrieval on the canonical mention finds the gold food first more often.

**Cost:** one L40S batch, estimated about $0.15 (load plus generation; the batch timing wasn't
recorded). R6 so far: about $0.6.

## Spot check (50 random train examples, `eval/drafts/r6-3-rewrites-review.csv`)

Sampled by selector-v2's ids, so a rebuild keeps the same rows and their decisions. First pass by
Claude; the owner decided the open row.
- **First sample:** one rewrite left to the owner, "miniature size of reduced fat wheat crackers" →
  "reduced fat wheat crackers", whose label is still the miniature portion. The owner chose to keep
  the original mention; the guard now applies that to every size word (33 more mentions).
- **Second sample** (after that rule changed which examples are built, the sample was re-keyed to
  stable ids and drawn again): it found two more gaps, now in the guard ("chop" → "chopped";
  "fruit juice drink" → "fruit juice") and one rewrite naming another food, now in
  `REVIEWED_UNFAITHFUL`. In the final sample, all 50 are `ok`; 12 are in new wording.
- **Inherited labels:** the sample shows labels from R3's policy that were already wrong or
  debatable: "cheese spread" → Ham and cheese spread, "chicken skin" → chicken, skin not eaten
  (wrong); "pudding" → chocolate (debatable). R3's own spot check found about 6 of 40 generic
  overrides wrong. v4 doesn't fix them; this step only changes wording.

## Limits

- 62% of training mentions keep their wording, because most were already plain; v4 changes the
  phrasing of the long, database-style mentions, not of short ones.
- The rewriter is one untuned model with one prompt; it doesn't add typos, brand shorthand or
  multiple phrasings per food.
- Whether this helps is R6.4's question: the fine-tune must beat untuned Gemma 4 E4B (75.4% alone)
  on the R6 dev set.
