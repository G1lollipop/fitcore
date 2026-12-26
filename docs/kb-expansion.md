# A larger knowledge base: what to add, and what it costs

December 26, 2026. Preparation only: nothing here was stored in a database, embedded for the app or added to the shipped index.

There are two collections, kept apart:

| | Works | Passages | For |
|---|---:|---:|---|
| Shipped today | 233 | 4,064 | the coach |
| **A. Experiment** | 2,683 | 34,909 | search experiments offline, never shipped as it is |
| **B. List to ship** | 545 more | 4,099 more | the coach, after the experiments; all of B is in A |
| B, step 1 | 305 more | 2,075 more | the smaller option: thin topics first |

Passages are counted with today's splitter (3,500 characters, 100 overlap). It gives 4,133 for today's works; 53 of them are [left out by hand](../rag/data/passages_exclude.json), and the other 16 (0.4%) are a difference between the files and the stored rows that was not looked into.

## Files

| File | What it holds |
|---|---|
| [`kb_expansion/part1.csv`](../rag/data/kb_expansion/part1.csv) | the 820 works on disk that are not shipped: keep or leave out, and why |
| [`kb_expansion/to_ship.csv`](../rag/data/kb_expansion/to_ship.csv) | list B: step, reason, type, topic, licence, passages, link |
| [`kb_expansion/credits.json`](../rag/data/kb_expansion/credits.json) | credits of list B, in the form of `rag/data/credits.json` |
| [`kb_expansion/guidance.json`](../rag/data/kb_expansion/guidance.json) | 366 practical pages and PDF chapters, and each publisher's terms |
| [`kb_expansion/topics.csv`](../rag/data/kb_expansion/topics.csv) | 83 topics: works and passages today, added, and in A |
| [`experiment/manifest.csv`](../rag/data/experiment/manifest.csv) | collection A: id, title, type, topic, licence and who states it, link, SHA-256 of the text |
| `rag/scripts/experiment_corpus.py`, `fetch_guidance.py` | fetch the texts again; every step goes on where it stopped |

The texts stay outside the repository.

## Part 1: the works already on disk

54 of 820 are worth shipping. Main reasons against the others: one competitive sport or elite athletes 261, a single small study where reviews exist 97, off topic 89, patients or clinical care 60, already covered 59, licence 47, no results 44.

Licences come from PubMed Central and Crossref, not from the text's own header: 773 are open for any use, 47 forbid commercial use or changes. One work is retracted (PMC12640820); it was never shipped. No shipped paper from Europe PMC is retracted.

**How they were judged:** titles for all 820, abstracts or conclusions for about 95. Full texts were not read.

## Part 2: gaps

A topic is thin when at most two of today's works are mainly about it, by title. That is 49 of 83 topics, 27 of them without any. Titles are a rough measure: "Sets a week" counts as empty although two shipped reviews on muscle growth cover it.

| Area | Works today → with B | Passages today → with B |
|---|---:|---:|
| Training | 38 → 105 | 615 → 1,327 |
| Exercise technique | 20 → 40 | 264 → 498 |
| Cardio | 16 → 35 | 269 → 538 |
| Nutrition | 28 → 205 | 512 → 1,641 |
| Weight | 11 → 47 | 234 → 498 |
| Supplements | 32 → 47 | 722 → 934 |
| Recovery and sleep | 17 → 55 | 309 → 508 |
| Pain and injuries | 22 → 66 | 300 → 569 |
| Women, older adults, teenagers and others | 43 → 120 | 761 → 1,254 |
| Health | 6 → 49 | 147 → 389 |
| Motivation and body image | 0 → 9 | 0 → 76 |

List B is made of 54 works from part 1, 154 new papers (nearly all reviews, meta-analyses and guidelines) and 337 pages. The new papers were chosen by title, type, year and citations, then by the abstract or its conclusion.

**Filled:** how to do an exercise step by step (13 chapters of a US Army manual), starting out (Physical Activity Guidelines for Americans), everyday food with 27 recipes, common injuries, sleep, older adults, menopause, pregnancy and after birth, PCOS, diabetes, mood.

**Still open:**

- Ready-made gym programmes that grow over weeks. There are examples of a week, no plan for months.
- Technique with evidence. The manual says how to do an exercise, not which cue works better, and it is written for soldiers.
- Thin even with B, 14 topics. One work: light or heavy weights, healthy diets such as the Mediterranean one, sugar and ultra-processed food, appetite, music and time of day. Two works: sets a week, sessions a week, trackers, counting calories, keeping the weight off, body recomposition and gaining, supplement safety, men's health, habits. A holds more on all of them.
- What the textbook chapters covered that were taken out for their licence (see below), and no public-domain source used here has in plain words: what to eat and drink before, during and after training, how much to drink when sweating, and a comparison of popular diets. Papers on the first two are in B. Every topic that lost a chapter still has at least one practical page; four FDA pages on protein, carbohydrate, fat and fibre were added in their place.
- Disability: four works, two of them on one condition each.

### Sources and licences

Only CC BY, CC BY-SA and public domain. No commercial site, blog, book or video.

**The licence on the page itself decides, not the one on the front page of the site or book.** `fetch_guidance.py` refuses a page that names an NC or ND licence, and a CC page that does not link to the licence it is listed under. It was added after a review found this: the front page of the University of Hawai‘i's *Human Nutrition* says CC BY 4.0 "except where otherwise noted", and 40 of the 42 chapters chosen from it say CC BY-NC-SA 4.0. All 40 were taken out. The other two are in A only: one explains how reference intakes are set, the other argues one side of the debate on body weight.

The same was checked in the PubMed Central record of all 2,085 papers then in A and of the 204 shipped ones from there: the licence tag is the one in the manifest every time. One paper outside B had a CC BY tag beside the words "Attribution-NonCommercial" (PMC12869332) and was taken out; `credit_from_pmc` now refuses such a pair.

**95 papers have no licence at Crossref**, so only their own record states it: `pmc only` in the column `licence_from` of the manifest. Eight are in B, and the review confirmed those eight elsewhere: PMC4453623, PMC8409150, PMC10369207, PMC10588579, PMC11672165, PMC12394919, PMC12422526, PMC13372946.

| Source | Works in B | Terms |
|---|---:|---|
| Papers (PubMed Central's official interfaces) | 208 | CC BY 4.0, one CC BY-SA 4.0 |
| MedlinePlus, only its own summaries | 106 | [public domain](https://medlineplus.gov/about/using/usingcontent/) |
| NHLBI | 48 | [public domain](https://www.nhlbi.nih.gov/about/contact/trademark-branding-and-logo) ² |
| NIH Office of Dietary Supplements | 34 | [public domain](https://ods.od.nih.gov/About/Site_Policies.aspx) ² |
| ODPHP, with the Physical Activity Guidelines | 32 | [public domain](https://odphp.health.gov/copyright-policy) |
| NCCIH | 28 | [public domain](https://www.nccih.nih.gov/tools/privacy) |
| NIDDK | 26 | [public domain](https://www.niddk.nih.gov/copyright) |
| Office on Women's Health | 24 | [public domain](https://womenshealth.gov/contact-us) |
| CDC, through its syndication interface | 14 | [policy](https://www.cdc.gov/other/agencymaterials.html) ¹ |
| US Army, ATP 7-22.02 | 13 | [work of the US government](https://www.copyright.gov/title17/92chap1.html#105), "distribution unlimited" |
| FDA | 12 | [public domain](https://www.fda.gov/about-fda/about-website/website-policies) |

¹ Read only as a search engine shows it, because the page refuses a plain client. **Read it in a browser before shipping.** It asks for credit, no hint of endorsement and a note that the material is free on CDC's site.
² ODS: "provided the content has not been changed or modified". NHLBI: no restriction, but it asks that its publications are not changed. Our texts are cut into passages and lose menus and site notes. Whether that counts is a question for the owner.

Not usable: WHO publications (non-commercial licence), the National Institute on Aging and NIAMS (refuse automated clients), wger (closed by robots.txt). The UK's NHS pages would fit under the Open Government Licence, which is not on our list of licences.

**Crawl4AI is not needed.** It is [Apache-2.0 with an added duty to name it](https://github.com/unclecode/crawl4ai/blob/main/LICENSE) and brings a browser. All chosen pages are plain HTML or PDF; `requests`, `trafilatura` and `pypdf`, which the project has already, read them.

## Collection A

Light selection: open licence at PubMed Central and no stricter one at Crossref, on topic by title and first lines, readable, not twice, not retracted. 10,818 papers were found for 83 topics; the best matches of each topic were taken, reviews before trials.

By type: 1,394 systematic reviews, 366 pages, 373 trials, 359 other studies, 133 reviews, 58 guidelines. The type comes from the title and PubMed's own mark and can be wrong for single works: some "guidelines" are studies about guidelines.

**Not clean:** in a sample of 100 titles, about one in ten is of little use to an app user. 159 of the 2,084 papers have the word "patient" or "patients" in the title. For an experiment that is realistic noise; it is the reason not to ship A.

### Nested sizes

Written down before any search result was seen:

1. The first size is today's 233 works.
2. All others follow in the order of `sha256("fitcore-size:" + id)`.
3. The sizes are the first 233, 500 and 1,000 works, and all.

So each size contains the smaller ones, and nothing about a work decides when it comes in: only the size differs, not the quality.

| Works | Passages |
|---:|---:|
| 233 | 4,133 |
| 500 | 7,533 |
| 1,000 | 13,770 |
| 2,683 | 34,909 |

`refetch` was tried on 35 papers: all had the same SHA-256. It saves only a text with the SHA-256 of the manifest, names every other one and then ends with an error. It covers papers only. Pages come from `fetch_guidance.py` and change when their publisher edits them, and the files of today's works have to be on disk.

### Embedding A on this computer

`bge-large-en-v1.5`, already in `rag/models`, on the RTX 5060 Laptop GPU: 640 passages in 10 s, **about 60 a second**, 1 GB of graphics memory. All of A would take about 10 minutes; it was not run.

**The model reads only the first 512 tokens, and 72% of the passages are longer** (median 595). An experiment with it judges passages by their beginning. Use a model with a longer window, or say so beside the results. Results of a local model also do not carry over to Gemini's without a check.

## Part 3: size, speed and cost

Measured with the real texts, made-up vectors and `web/lib/ai/research-index.ts`, on a development computer, three runs each. Not on Vercel.

| | Today | + step 1 | + all of B | All of A |
|---|---:|---:|---:|---:|
| Passages | 4,133 | 6,208 | 8,232 | 34,909 |
| `passages.json.gz` | 5.0 MB | 7.2 MB | 9.4 MB | 39.2 MB |
| `vectors.bin` | 6.3 MB | 9.5 MB | 12.6 MB | 53.6 MB |
| Git growth with each rebuild | 11 MB | 17 MB | 22 MB | 93 MB |
| Reading the index, once per server | 0.13 s | 0.19 s | 0.24 s | 0.91 s |
| Ranking, median | 9 ms | 15 ms | 18 ms | 74 ms |
| Memory of the process ³ | 153 MB | 199 MB | 225 MB | 490 MB |

³ Depends on when memory is freed: an earlier run of nearly the same size as A took 940 MB.

- **Vercel:** a function may hold [250 MB, with 2 GB of memory on the free plan](https://vercel.com/docs/functions/limitations). B fits easily.
- **Supabase:** the free plan has [500 MB per project](https://supabase.com/docs/guides/platform/billing-on-supabase). The database holds 61 MB now, at about 10 KB a passage. B adds about 40 MB, A would add about 300 MB.
- **Embedding requests:** the free tier refused the second of two test requests with 60 texts each, naming a limit of 100 a minute: **every text of a batch counts as one request.** Google's [page on limits](https://ai.google.dev/gemini-api/docs/rate-limits) gives no number for this model; 1,000 a day comes from a [forum answer of 2025](https://discuss.ai.google.dev/t/gemini-embedding-free-tier-documentation/112553) and our own ingest script.

| | Requests | Free, whole quota | Free, half for the coach | Paid | Paid, Batch API |
|---|---:|---:|---:|---:|---:|
| Step 1 | 2,075 | 3 days | 5 days | $0.20 | $0.10 |
| All of B | 4,099 | 5 days | 9 days | $0.39 | $0.20 |
| New in A | 30,776 | 31 days | 62 days | $3.07 | $1.53 |

Prices: [$0.15 for a million tokens, $0.075 in a batch](https://ai.google.dev/gemini-api/docs/pricing), at four characters a token. The coach's own searches use the same daily quota, so the first free column can leave it without a search.

**Where the index lives:** with B it can stay in the repository, if it is rebuilt rarely. At A's size it should not: `vectors.bin` passes the 50 MiB at which [GitHub warns](https://docs.github.com/en/repositories/working-with-files/managing-large-files/about-large-files-on-github). The simplest other place is a file attached to a GitHub release, downloaded while Vercel builds and checked against a SHA-256 kept in the repository. The code that searches would not change.

## Recommendation

1. **Run the experiments on A first.** More works can make old answers worse: 12 new works already moved [the expected source within 5 passages from 0.811 to 0.757](./research-index.md), partly because a better new passage counts as a miss.
2. **Then ship step 1** (305 works, 2,075 passages): it goes to the thin topics and is half the size of today's index again. Five days of the free quota while the coach keeps half.
3. **Add the rest of B only if step 1 does not hurt** the stored questions.
4. **Do not ship A.**

The smallest useful step is the 23 chapters of the Army manual and the Physical Activity Guidelines: they answer "how do I do this exercise" and "how do I start", which nothing does today.

### Needed before shipping, not done here

- `mayShip` in `web/scripts/build-research-index.mjs` lets only CC BY and CC BY-SA through. Public-domain works need a line of their own there. That is 337 of the 545 works.
- `SOURCES.md` prints a year. Pages have none in their credits.
- Read the CDC terms (¹), and decide on ².
- Read the full text of single small studies in B before they ship, and of PMC13372946: it names 12 included studies in one place and 5 in the summary.
- New questions for the new topics, written before any search.
