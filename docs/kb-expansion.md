# A larger knowledge base: what to add, and what it costs

December 26, 2026. Preparation only: nothing here was stored in a database, embedded for the app or added to the shipped index.

There are two collections, kept apart:

| | Works | Passages | For |
|---|---:|---:|---|
| Shipped today | 233 | 4,064 | the coach |
| **A. Experiment** | 2,719 | 35,221 | search experiments offline, never shipped as it is |
| **B. List to ship** | 579 more | 4,391 more | the coach, after the experiments; all of B is in A |
| B, step 1 | 326 more | 2,216 more | the smaller option: thin topics first |

Passages are counted with today's splitter (3,500 characters, 100 overlap). It gives 4,133 for today's works; 53 of them are [left out by hand](../rag/data/passages_exclude.json), and the other 16 (0.4%) are a difference between the files and the stored rows that was not looked into.

## Files

| File | What it holds |
|---|---|
| [`kb_expansion/part1.csv`](../rag/data/kb_expansion/part1.csv) | the 820 works on disk that are not shipped: keep or leave out, and why |
| [`kb_expansion/to_ship.csv`](../rag/data/kb_expansion/to_ship.csv) | list B: step, reason, type, topic, licence, passages, link |
| [`kb_expansion/credits.json`](../rag/data/kb_expansion/credits.json) | credits of list B, in the form of `rag/data/credits.json` |
| [`kb_expansion/guidance.json`](../rag/data/kb_expansion/guidance.json) | 402 practical pages and PDF chapters, and each publisher's terms |
| [`kb_expansion/topics.csv`](../rag/data/kb_expansion/topics.csv) | 83 topics: works and passages today, added, and in A |
| [`experiment/manifest.csv`](../rag/data/experiment/manifest.csv) | collection A: id, title, type, topic, licence, link, SHA-256 of the text |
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
| Training | 38 → 107 | 615 → 1,337 |
| Exercise technique | 20 → 40 | 264 → 498 |
| Cardio | 16 → 35 | 269 → 538 |
| Nutrition | 28 → 223 | 512 → 1,799 |
| Weight | 11 → 54 | 234 → 543 |
| Supplements | 32 → 48 | 722 → 940 |
| Recovery and sleep | 17 → 55 | 309 → 521 |
| Pain and injuries | 22 → 66 | 300 → 571 |
| Women, older adults, teenagers and others | 43 → 125 | 761 → 1,299 |
| Health | 6 → 50 | 147 → 398 |
| Motivation and body image | 0 → 9 | 0 → 80 |

List B is made of 54 works from part 1, 154 new papers (nearly all reviews, meta-analyses and guidelines) and 371 pages. The new papers were chosen by title, type, year and citations, then by the abstract or its conclusion.

**Filled:** how to do an exercise step by step (13 chapters of a US Army manual), starting out (Physical Activity Guidelines for Americans), everyday food with 27 recipes, common injuries, sleep, older adults, menopause, pregnancy and after birth, PCOS, diabetes, mood.

**Still open:**

- Ready-made gym programmes that grow over weeks. There are examples of a week, no plan for months.
- Technique with evidence. The manual says how to do an exercise, not which cue works better, and it is written for soldiers.
- Thin even with B (one or two works): light or heavy weights, sets and sessions a week, sugar, appetite, habits, trackers, men's health, music. A holds more on most of them.
- Disability: four works, two of them on one condition each.

### Sources and licences

Only CC BY, CC BY-SA and public domain. No commercial site, blog, book or video.

| Source | Works in B | Terms |
|---|---:|---|
| Papers (PubMed Central's official interfaces) | 208 | CC BY 4.0, one CC BY-SA 4.0 |
| MedlinePlus, only its own summaries | 106 | [public domain](https://medlineplus.gov/about/using/usingcontent/) |
| NHLBI | 48 | [policy](https://www.nhlbi.nih.gov/about/contact/website-privacy-and-accessibility) ¹ |
| University of Hawai‘i, Human Nutrition | 38 | [CC BY 4.0](https://pressbooks.oer.hawaii.edu/humannutrition2/) |
| NIH Office of Dietary Supplements | 34 | [public domain](https://ods.od.nih.gov/About/Site_Policies.aspx) ² |
| ODPHP, with the Physical Activity Guidelines | 32 | [public domain](https://odphp.health.gov/copyright-policy) |
| NCCIH | 28 | [policy](https://www.nccih.nih.gov/tools/privacy) ¹ |
| NIDDK | 26 | [public domain](https://www.niddk.nih.gov/copyright) |
| Office on Women's Health | 24 | [statement](https://womenshealth.gov/contact-us) ¹ |
| CDC, through its syndication interface | 14 | [policy](https://www.cdc.gov/other/agencymaterials.html) ¹ |
| US Army, ATP 7-22.02 | 13 | [work of the US government](https://www.copyright.gov/title17/92chap1.html#105), "distribution unlimited" |
| FDA | 8 | [public domain](https://www.fda.gov/about-fda/about-website/website-policies) |

¹ Read only as a search engine shows it, because the page refuses a plain client or was not found at first. **Read these four in a browser before shipping.** They ask for credit and no hint of endorsement; CDC also wants a note that the material is free on its site; NHLBI asks that publications are not altered.
² "Provided the content has not been changed." Our texts are cut into passages and lose menus and site notes. Whether that counts is a question for the owner.

Not usable: WHO publications (non-commercial licence), the National Institute on Aging and NIAMS (refuse automated clients), wger (closed by robots.txt). The UK's NHS pages would fit under the Open Government Licence, which is not on our list of licences.

**Crawl4AI is not needed.** It is [Apache-2.0 with an added duty to name it](https://github.com/unclecode/crawl4ai/blob/main/LICENSE) and brings a browser. All chosen pages are plain HTML or PDF; `requests`, `trafilatura` and `pypdf`, which the project has already, read them.

## Collection A

Light selection: open licence at PubMed Central and no stricter one at Crossref, on topic by title and first lines, readable, not twice, not retracted. 10,818 papers were found for 83 topics; the best matches of each topic were taken, reviews before trials.

By type: 1,395 systematic reviews, 401 pages, 373 trials, 359 other studies, 133 reviews, 58 guidelines. The type comes from the title and PubMed's own mark and can be wrong for single works: some "guidelines" are studies about guidelines.

**Not clean:** in a sample of 100 titles, about one in ten is of little use to an app user. 151 of the 2,085 papers name a patient group such as people after a stroke. For an experiment that is realistic noise; it is the reason not to ship A.

### Nested sizes

Written down before any search result was seen:

1. The first size is today's 233 works.
2. All others follow in the order of `sha256("fitcore-size:" + id)`.
3. The sizes are the first 233, 500 and 1,000 works, and all.

So each size contains the smaller ones, and nothing about a work decides when it comes in: only the size differs, not the quality.

| Works | Passages |
|---:|---:|
| 233 | 4,133 |
| 500 | 7,534 |
| 1,000 | 13,726 |
| 2,719 | 35,221 |

`refetch` was tried on 35 papers: all had the same SHA-256. It covers papers only. Pages come from `fetch_guidance.py` and change when their publisher edits them, and the files of today's works have to be on disk.

### Embedding A on this computer

`bge-large-en-v1.5`, already in `rag/models`, on the RTX 5060 Laptop GPU: 640 passages in 10 s, **about 60 a second**, 1 GB of graphics memory. All of A would take about 10 minutes; it was not run.

**The model reads only the first 512 tokens, and 72% of the passages are longer** (median 595). An experiment with it judges passages by their beginning. Use a model with a longer window, or say so beside the results. Results of a local model also do not carry over to Gemini's without a check.

## Part 3: size, speed and cost

Measured with the real texts, made-up vectors and `web/lib/ai/research-index.ts`, on a development computer, three runs each. Not on Vercel.

| | Today | + step 1 | + all of B | All of A |
|---|---:|---:|---:|---:|
| Passages | 4,133 | 6,349 | 8,524 | 35,234 ³ |
| `passages.json.gz` | 5.0 MB | 7.4 MB | 9.8 MB | 39.6 MB |
| `vectors.bin` | 6.3 MB | 9.8 MB | 13.1 MB | 54.1 MB |
| Git growth with each rebuild | 11 MB | 17 MB | 23 MB | 94 MB |
| Reading the index, once per server | 0.15 s | 0.22 s | 0.29 s | 1.05 s |
| Ranking, median | 12 ms | 18 ms | 22 ms | 85 ms |
| Memory of the process | 153 MB | 206 MB | 228 MB | 940 MB |

³ Measured before one animal study (13 passages) was taken out.

- **Vercel:** a function may hold [250 MB, with 2 GB of memory on the free plan](https://vercel.com/docs/functions/limitations). B fits easily.
- **Supabase:** the free plan has [500 MB per project](https://supabase.com/docs/guides/platform/billing-on-supabase). The database holds 61 MB now, at about 10 KB a passage. B adds about 43 MB, A would add about 310 MB.
- **Embedding requests:** the free tier refused the second of two test requests with 60 texts each, naming a limit of 100 a minute: **every text of a batch counts as one request.** Google's [page on limits](https://ai.google.dev/gemini-api/docs/rate-limits) gives no number for this model; 1,000 a day comes from a [forum answer of 2025](https://discuss.ai.google.dev/t/gemini-embedding-free-tier-documentation/112553) and our own ingest script.

| | Requests | Free, whole quota | Free, half for the coach | Paid | Paid, Batch API |
|---|---:|---:|---:|---:|---:|
| Step 1 | 2,216 | 3 days | 5 days | $0.21 | $0.11 |
| All of B | 4,391 | 5 days | 9 days | $0.42 | $0.21 |
| New in A | 31,088 | 32 days | 63 days | $3.10 | $1.55 |

Prices: [$0.15 for a million tokens, $0.075 in a batch](https://ai.google.dev/gemini-api/docs/pricing), at four characters a token. The coach's own searches use the same daily quota, so the first free column can leave it without a search.

**Where the index lives:** with B it can stay in the repository, if it is rebuilt rarely. At A's size it should not: `vectors.bin` passes the 50 MiB at which [GitHub warns](https://docs.github.com/en/repositories/working-with-files/managing-large-files/about-large-files-on-github). The simplest other place is a file attached to a GitHub release, downloaded while Vercel builds and checked against a SHA-256 kept in the repository. The code that searches would not change.

## Recommendation

1. **Run the experiments on A first.** More works can make old answers worse: 12 new works already moved [the expected source within 5 passages from 0.811 to 0.757](./research-index.md), partly because a better new passage counts as a miss.
2. **Then ship step 1** (326 works, 2,216 passages): it goes to the thin topics and is over half the size of today's index again. Five days of the free quota while the coach keeps half.
3. **Add the rest of B only if step 1 does not hurt** the stored questions.
4. **Do not ship A.**

The smallest useful step is the 23 chapters of the Army manual and the Physical Activity Guidelines: they answer "how do I do this exercise" and "how do I start", which nothing does today.

### Needed before shipping, not done here

- `mayShip` in `web/scripts/build-research-index.mjs` lets only CC BY and CC BY-SA through. Public-domain works need a line of their own there. That is 333 of the 579 works.
- `SOURCES.md` prints a year. Pages have none in their credits.
- Read the four terms marked ¹, and decide on ².
- Read the full text of single small studies in B before they ship.
- New questions for the new topics, written before any search.
