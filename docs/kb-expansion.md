# A larger knowledge base: what to add, and what it costs

December 26, 2026. Preparation only: nothing here was stored in a database or added to the shipped index. Step 1 of the list is being prepared to ship since December 27: [what is left of it, and how to go on](#step-1-december-27-2026).

There are two collections, kept apart:

| | Works | Passages | For |
|---|---:|---:|---|
| Shipped today | 233 | 4,064 | the coach |
| **A. Experiment** | 2,730 | 35,204 | search experiments offline, never shipped as it is |
| **B. List to ship** | 583 more | 4,307 more | the coach, after the experiments; all of B is in A |
| B, step 1 | 326 more | 2,171 more | the smaller option: thin topics first |

Passages are counted with today's splitter (3,500 characters, 100 overlap). It gives 4,133 for today's works; 53 of them are [left out by hand](../rag/data/passages_exclude.json), and the other 16 (0.4%) are a difference between the files and the stored rows that was not looked into.

## Files

| File | What it holds |
|---|---|
| [`kb_expansion/part1.csv`](../rag/data/kb_expansion/part1.csv) | the 820 works on disk that are not shipped: keep or leave out, and why |
| [`kb_expansion/to_ship.csv`](../rag/data/kb_expansion/to_ship.csv) | list B: step, reason, type, topic, licence, passages, link |
| [`kb_expansion/credits.json`](../rag/data/kb_expansion/credits.json) | credits of list B, in the form of `rag/data/credits.json` |
| [`kb_expansion/guidance.json`](../rag/data/kb_expansion/guidance.json) | 406 practical pages and PDF chapters, and each publisher's terms |
| [`kb_expansion/topics.csv`](../rag/data/kb_expansion/topics.csv) | 83 topics: works and passages today, added, and in A |
| [`experiment/manifest.csv`](../rag/data/experiment/manifest.csv) | collection A: id, title, type, topic, licence and who states it, link, SHA-256 of the text |
| `rag/scripts/experiment_corpus.py`, `fetch_guidance.py` | fetch the texts again; every step goes on where it stopped |

The texts stay outside the repository.

## Part 1: the works already on disk

55 of 820 are worth shipping. Main reasons against the others: one competitive sport or elite athletes 267, a single small study where reviews exist 98, off topic 89, patients or clinical care 60, already covered 59, no results 44, licence (no changes allowed) 35.

Licences come from PubMed Central and Crossref, not from the text's own header: 773 are open for any use, 12 for non-commercial use only, and 35 forbid changes. Of the 12, one is worth shipping (how to split the dose of beta-alanine for strength training); the others are about elite athletes, a questionnaire, or are single small studies. One work is retracted (PMC12640820); it was never shipped. No shipped paper from Europe PMC is retracted.

**How they were judged:** titles for all 820, abstracts or conclusions for about 95. Full texts were not read.

## Part 2: gaps

A topic is thin when at most two of today's works are mainly about it, by title. That is 49 of 83 topics, 27 of them without any. Titles are a rough measure: "Sets a week" counts as empty although two shipped reviews on muscle growth cover it.

| Area | Works today → with B | Passages today → with B |
|---|---:|---:|
| Training | 38 → 108 | 615 → 1,345 |
| Exercise technique | 20 → 40 | 264 → 498 |
| Cardio | 16 → 35 | 269 → 538 |
| Nutrition | 28 → 227 | 512 → 1,763 |
| Weight | 11 → 53 | 234 → 528 |
| Supplements | 32 → 48 | 722 → 940 |
| Recovery and sleep | 17 → 55 | 309 → 508 |
| Pain and injuries | 22 → 66 | 300 → 569 |
| Women, older adults, teenagers and others | 43 → 125 | 761 → 1,282 |
| Health | 6 → 50 | 147 → 393 |
| Motivation and body image | 0 → 9 | 0 → 76 |

List B is made of 55 works from part 1, 154 new papers (nearly all reviews, meta-analyses and guidelines) and 374 pages. The new papers were chosen by title, type, year and citations, then by the abstract or its conclusion.

**Filled:** how to do an exercise step by step (13 chapters of a US Army manual), starting out (Physical Activity Guidelines for Americans), everyday food with 27 recipes, common injuries, sleep, older adults, menopause, pregnancy and after birth, PCOS, diabetes, mood.

**Still open:**

- Ready-made gym programmes that grow over weeks. There are examples of a week, no plan for months.
- Technique with evidence. The manual says how to do an exercise, not which cue works better, and it is written for soldiers.
- Thin even with B, 14 topics. One work: light or heavy weights, healthy diets such as the Mediterranean one, sugar and ultra-processed food, appetite, music and time of day. Two works: sets a week, sessions a week, trackers, counting calories, keeping the weight off, body recomposition and gaining, supplement safety, men's health, habits. A holds more on all of them.
- Disability: four works, two of them on one condition each.

### Sources and licences

Only public domain and four Creative Commons licences: CC BY, CC BY-SA, CC BY-NC and CC BY-NC-SA. No commercial site, blog, book or video.

**The texts under an NC licence are used non-commercially.** FitCore is a free portfolio project without ads or income, so the owner decided on December 26, 2026 to allow them. In B that is 38 works (37 textbook chapters and one paper), in A 47. If the app ever takes money or shows ads, they have to go: the column `licence` of the manifest and of list B finds them. NoDerivatives (ND) stays out, because the texts are cut into passages, and so does everything without an open licence.

**ShareAlike:** 38 works of B (the 37 chapters and one paper) and 45 of A may be changed only if the result is shared under the same licence. For us that means: passages cut from them stay under the licence of their work, with its name and link beside them. They do not come under the licence of the code. `credits.json` says so for each of these works in `conditions`, as it does for non-commercial use.

**The licence on the page itself decides, not the one on the front page of the site or book.** The front page of the University of Hawai‘i's *Human Nutrition* says CC BY 4.0 "except where otherwise noted", and 40 of the 42 chapters chosen from it say CC BY-NC-SA 4.0. Each is listed under its own licence. `fetch_guidance.py` compares: it refuses a page that names an ND licence, an NC licence it is not listed under, or that does not state the CC licence it is listed under. One of the two CC BY chapters argues one side of the debate on body weight; it is in A only.

The same was checked in the PubMed Central record of all papers of A and of the 204 shipped ones from there: the licence tag is the one in the manifest every time, with one exception. PMC12869332 has a CC BY tag beside the words "Attribution-NonCommercial 4.0" and is listed as CC BY-NC 4.0; `credit_from_pmc` now takes the words when they are stricter than the tag.

**The licence of 96 papers is stated only by their own record**: `pmc only` in the column `licence_from` of the manifest. For 95 Crossref names none, for PMC12869332 a looser one. A paper is left out when Crossref names a stricter one. Eight of the 95 are in B, and the review confirmed those eight elsewhere: PMC4453623, PMC8409150, PMC10369207, PMC10588579, PMC11672165, PMC12394919, PMC12422526, PMC13372946.

| Source | Works in B | Terms |
|---|---:|---|
| Papers (PubMed Central's official interfaces) | 209 | CC BY 4.0, one CC BY-SA 4.0, one CC BY-NC 4.0 |
| MedlinePlus, only its own summaries | 106 | [public domain](https://medlineplus.gov/about/using/usingcontent/) |
| NHLBI | 48 | [public domain](https://www.nhlbi.nih.gov/about/contact/trademark-branding-and-logo) ² |
| University of Hawai‘i, *Human Nutrition* | 37 | [CC BY-NC-SA 4.0](https://pressbooks.oer.hawaii.edu/humannutrition2/), on each chapter |
| NIH Office of Dietary Supplements | 34 | [public domain](https://ods.od.nih.gov/About/Site_Policies.aspx) ² |
| ODPHP, with the Physical Activity Guidelines | 32 | [public domain](https://odphp.health.gov/copyright-policy) |
| NCCIH | 28 | [public domain](https://www.nccih.nih.gov/tools/privacy) |
| NIDDK | 26 | [public domain](https://www.niddk.nih.gov/copyright) |
| Office on Women's Health | 24 | [public domain](https://womenshealth.gov/contact-us) |
| CDC, through its syndication interface | 14 | [policy](https://www.cdc.gov/other/agencymaterials.html) ¹ |
| US Army, ATP 7-22.02 | 13 | [work of the US government](https://www.copyright.gov/title17/92chap1.html#105), "distribution unlimited" |
| FDA | 12 | [public domain](https://www.fda.gov/about-fda/about-website/website-policies) |

¹ Read only as a search engine shows it, because the page refuses a plain client. It asks for credit, no hint of endorsement and a note that the material is free on CDC's site. Not enough to ship: [step 1](#step-1-december-27-2026).
² ODS: "provided the content has not been changed or modified". NHLBI: no restriction, but it asks that its publications are not changed. Our texts are cut into passages and lose menus and site notes. For ODS that is open, so its pages are not shipped. The request of NHLBI is no condition.

Not used: the National Institute on Aging and NIAMS (refuse automated clients), wger (closed by robots.txt). The UK's NHS pages would fit under the Open Government Licence, which is not on our list of licences. WHO publications were left out for their non-commercial licence (CC BY-NC-SA 3.0 IGO) and could be looked at again; nothing new was searched for after the decision above.

**Crawl4AI is not needed.** It is [Apache-2.0 with an added duty to name it](https://github.com/unclecode/crawl4ai/blob/main/LICENSE) and brings a browser. All chosen pages are plain HTML or PDF; `requests`, `trafilatura` and `pypdf`, which the project has already, read them.

## Collection A

Light selection: open licence at PubMed Central and no stricter one at Crossref, on topic by title and first lines, readable, not twice, not retracted. 10,818 papers were found for 83 topics; the best matches of each topic were taken, reviews before trials.

By type: 1,396 systematic reviews, 406 pages, 374 trials, 363 other studies, 133 reviews, 58 guidelines. The type comes from the title and PubMed's own mark and can be wrong for single works: some "guidelines" are studies about guidelines.

**Not clean:** in a sample of 100 titles, about one in ten is of little use to an app user. 159 of the 2,091 papers have the word "patient" or "patients" in the title. For an experiment that is realistic noise; it is the reason not to ship A.

### Nested sizes

Written down before any search result was seen:

1. The first size is today's 233 works.
2. All others follow in the order of `sha256("fitcore-size:" + id)`.
3. The sizes are the first 233, 500 and 1,000 works, and all.

So each size contains the smaller ones, and nothing about a work decides when it comes in: only the size differs, not the quality.

| Works | Passages |
|---:|---:|
| 233 | 4,133 |
| 500 | 7,527 |
| 1,000 | 13,677 |
| 2,730 | 35,204 |

`refetch` was tried on 35 papers: all had the same SHA-256. It saves only a text with the SHA-256 of the manifest, names every other one and then ends with an error. It covers papers only. Pages come from `fetch_guidance.py` and change when their publisher edits them, and the files of today's works have to be on disk.

### Embedding A on this computer

`bge-large-en-v1.5`, already in `rag/models`, on the RTX 5060 Laptop GPU: 640 passages in 10 s, **about 60 a second**, 1 GB of graphics memory. All of A would take about 10 minutes; it was not run.

**The model reads only the first 512 tokens, and 72% of the passages are longer** (median 595). An experiment with it judges passages by their beginning. Use a model with a longer window, or say so beside the results. Results of a local model also do not carry over to Gemini's without a check.

## Part 3: size, speed and cost

Measured with the real texts, made-up vectors and `web/lib/ai/research-index.ts`, on a development computer, three runs each. Not on Vercel.

| | Today | + step 1 | + all of B | All of A |
|---|---:|---:|---:|---:|
| Passages | 4,133 | 6,304 | 8,440 | 35,204 |
| `passages.json.gz` | 5.0 MB | 7.3 MB | 9.6 MB | 39.5 MB |
| `vectors.bin` | 6.3 MB | 9.7 MB | 13.0 MB | 54.1 MB |
| Git growth with each rebuild | 11 MB | 17 MB | 23 MB | 94 MB |
| Reading the index, once per server | 0.14 s | 0.21 s | 0.26 s | 0.96 s |
| Ranking, median | 10 ms | 14 ms | 19 ms | 75 ms |
| Memory of the process | 153 MB | 205 MB | 226 MB | 506–945 MB ³ |

³ Depends on when memory is freed.

- **Vercel:** a function may hold [250 MB, with 2 GB of memory on the free plan](https://vercel.com/docs/functions/limitations). B fits easily.
- **Supabase:** the free plan has [500 MB per project](https://supabase.com/docs/guides/platform/billing-on-supabase). The database holds 61 MB now, at about 10 KB a passage. B adds about 42 MB, A would add about 300 MB.
- **Embedding requests:** the free tier refused the second of two test requests with 60 texts each, naming a limit of 100 a minute: **every text of a batch counts as one request.** Google's [page on limits](https://ai.google.dev/gemini-api/docs/rate-limits) gives no number for this model; 1,000 a day comes from a [forum answer of 2025](https://discuss.ai.google.dev/t/gemini-embedding-free-tier-documentation/112553) and our own ingest script.

| | Requests | Free, whole quota | Free, half for the coach | Paid | Paid, Batch API |
|---|---:|---:|---:|---:|---:|
| Step 1 | 2,171 | 3 days | 5 days | $0.20 | $0.10 |
| All of B | 4,307 | 5 days | 9 days | $0.41 | $0.21 |
| New in A | 31,071 | 32 days | 63 days | $3.09 | $1.55 |

Prices: [$0.15 for a million tokens, $0.075 in a batch](https://ai.google.dev/gemini-api/docs/pricing), at four characters a token. The coach's own searches use the same daily quota, so the first free column can leave it without a search.

**Where the index lives:** with B it can stay in the repository, if it is rebuilt rarely. At A's size it should not: `vectors.bin` passes the 50 MiB at which [GitHub warns](https://docs.github.com/en/repositories/working-with-files/managing-large-files/about-large-files-on-github). The simplest other place is a file attached to a GitHub release, downloaded while Vercel builds and checked against a SHA-256 kept in the repository. The code that searches would not change.

## Recommendation

1. **Run the experiments on A first.** More works can make old answers worse: 12 new works already moved [the expected source within 5 passages from 0.811 to 0.757](./research-index.md), partly because a better new passage counts as a miss.
2. **Then ship step 1** (326 works, 2,171 passages): it goes to the thin topics and is over half the size of today's index again. Five days of the free quota while the coach keeps half.
3. **Add the rest of B only if step 1 does not hurt** the stored questions.
4. **Do not ship A.**

The smallest useful step is the 23 chapters of the Army manual and the Physical Activity Guidelines: they answer "how do I do this exercise" and "how do I start", which nothing does today.

### Needed before shipping, not done here

For step 1 see below. For the rest of B:

- Decide on ¹ and ²: 1 more page of CDC, 31 of ODS.
- Read the full text of single small studies.
- New questions for the new topics, written before any search.

## Step 1 (December 27, 2026)

**State: the vectors are being made, on the free quota, over three days. The shipped index is still today's.** Everything else is ready.

| | Works | Passages |
|---|---:|---:|
| Step 1 as listed | 326 | 2,171 |
| Left out: CDC | −13 | −29 |
| Left out: ODS | −3 | −25 |
| Left out: PMC13372946 | −1 | −10 |
| Left out: passages with nothing but the header of their file | | −230 |
| Left out: three more without content | | −3 |
| **To embed** | **309** | **1,874** |
| Already in the database with vectors: PMC12302384, PMC13202672 | +2 | +27 |
| **Index after step 1** | **544** | **5,965** |

Reasons, by work and passage, are in [`not_shipped.json`](../rag/data/kb_expansion/not_shipped.json).

- **CDC.** Our texts came through its syndication interface. The [guidelines of that interface](https://tools.cdc.gov/medialibrary/index.aspx#/usageguidelines/info) do not allow a changed wording or passing the content on; the [general policy](https://www.cdc.gov/other/agencymaterials.html) says public domain, but answers a plain client with 403. The two do not fit together, so it stays out.
- **ODS.** ["Provided the content has not been changed or modified"](https://ods.od.nih.gov/About/Site_Policies.aspx), and nothing says whether cutting is a change. **This one costs something:** 13 of the 25 passages are the page on supplements for exercise and performance. A short question to ODS could settle it.
- **PMC13372946**, read in full. The 12 and the 5 are explained (12 studies reviewed, 5 pooled), but the same pooled result has 154 people in one place and 182 in another, and the numbers of records do not add up.
- **PMC12302384 and PMC13202672** come in: PubMed Central and Crossref both say CC BY-NC 4.0.
- **Passages with only a header.** In 242 works the title, link and licence of the file became a passage of their own, because a blank line follows them. Such a passage says nothing and would take a place in an answer. The live index has 12 of them; they stay, so that today's passages do not change.
- The four single experiments of step 1 (calf raises, lateral raises, curls, protein before bed) were checked in summary, limits and conclusion, not in full: they agree with themselves and name their limits.

### Going on with the vectors

From `rag/`, once a day, after midnight in California:

```sh
python scripts/embed_step.py embed --out <folder> --env <env file with the key>
```

It sends at most 700 texts a day and 30 a minute, counts them in `usage.json` before sending, saves after each batch and ends by itself. The key is the live site's: what is left of the day's quota is for the coach. `check` embedded three of today's passages again, and the vectors were the stored ones.

When it says 0 left:

```sh
python scripts/embed_step.py rows --out <folder>
cd ../web && node scripts/build-research-index.mjs --add <folder>/rows.jsonl <rag_kb_chunks.jsonl>
```

**Keep `rows.jsonl`.** These rows are not in the database, so every later build needs the file again, until somebody ingests them there.

Then: today's 4,064 passages and vectors are compared byte for byte, the development questions are run, and the limit "passages shared with the old service" in `research-index.test.ts` is set anew. With made-up vectors for the new works it already fell from 0.87 to 0.71 by the word search alone, because new works take places. All other tests passed with them.

### Size and speed

With the real texts and made-up vectors, on a development computer, three runs each:

| | Today | With step 1 |
|---|---:|---:|
| `passages.json.gz` | 5.0 MB | 7.3 MB |
| `vectors.bin` | 6.2 MB | 9.2 MB |
| Files of the coach's function, from the trace of `next build` | | 19.5 MB of [250 MB](https://vercel.com/docs/functions/limitations) |
| Reading the index, once per server | 0.15–0.16 s | 0.19–0.22 s |
| Ranking, median | 12–13 ms | 15–17 ms |
| Memory of the process | 152 MB | 199 MB of 2 GB |
| Links and credits in the browser, compressed | 3 KB, links only | 19 KB |

### What a user notices

- Questions on alcohol, everyday food, common injuries, pregnancy, starting out and how to do an exercise can rest on a source where there was none. The experiments found an answer for up to 39 of 79 such development questions; that was with all of step 1, before the works above were left out.
- "Related research" names other kinds of sources: pages of MedlinePlus or NIDDK, a textbook, an army manual, recipes. Under each title there is now who wrote it and the licence, also for today's works.
- The titles of public pages end with their publisher, "Body Weight (MedlinePlus)". Besides being clearer, it keeps the app from listing a page because an answer says "body weight" in passing.
- No difference in speed: about 50 ms once per server.
