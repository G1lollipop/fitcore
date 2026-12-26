"""Build the offline collection for search experiments: about 2,500 open-access works.

Nothing here is shipped and nothing goes to a database. The texts stay outside the repository;
only data/experiment/manifest.csv (id, title, study type, topic, licence, SHA-256 of the text) and
this script are committed. See docs/kb-expansion.md.

    python scripts/experiment_corpus.py search   --work <folder>   # Europe PMC: what there is
    python scripts/experiment_corpus.py fetch    --work <folder>   # PubMed Central: licence and text
    python scripts/experiment_corpus.py crossref --work <folder>   # second licence, retractions
    python scripts/experiment_corpus.py manifest --work <folder>   # choose, check, order, write
    python scripts/experiment_corpus.py refetch  --work <folder>   # texts of the manifest again

Every step can be stopped and started again: it goes on with what is missing. One request at a
time, with pauses. Only official interfaces are used, and nothing is read from web pages.
"""

from __future__ import annotations

import argparse
import csv
import gzip
import hashlib
import json
import re
import sys
import time
import xml.etree.ElementTree as ET
from collections import Counter
from pathlib import Path
from typing import Any

import requests

RAG_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(RAG_ROOT))
from scripts.fetch_credits import EFETCH, credit_from_pmc, stricter  # noqa: E402
from scripts.fetch_guidance import licence_of  # noqa: E402

DATA = RAG_ROOT / "data"
EXPERIMENT = DATA / "experiment"
SEARCH = "https://www.ebi.ac.uk/europepmc/webservices/rest/searchPOST"
CROSSREF = "https://api.crossref.org/works"
AGENT = {"User-Agent": "open-access-corpus/1.0"}
MIN_BODY = 3000
BATCH = 20
PAUSE = 0.5
SHARE = 0.58  # of the limits in topics.json; lower it for a smaller collection
TYPES = ("guideline", "systematic review", "review", "trial", "study")

_OPEN = 'OPEN_ACCESS:Y AND IN_EPMC:Y AND LANG:eng AND (LICENSE:"CC BY" OR LICENSE:"CC BY-SA" OR LICENSE:"CC0")'
_REVIEW = (
    '(PUB_TYPE:"Review" OR PUB_TYPE:"Systematic Review" OR PUB_TYPE:"Meta-Analysis" OR '
    'PUB_TYPE:"Practice Guideline" OR PUB_TYPE:"Guideline" OR TITLE:review OR TITLE:"meta-analysis" OR '
    'TITLE:guideline* OR TITLE:"position stand" OR TITLE:"position statement" OR TITLE:consensus)'
)
_TRIAL = 'PUB_TYPE:"Randomized Controlled Trial"'

# Animals, cells, methods and texts without results. Read against the titles found, not guessed.
OFF_TOPIC = re.compile(
    r"\b(mice|mouse|murine|rats?|rodents?|broilers?|poultry|chickens?|pigs?|piglets?|swine|cows?|cattle|"
    r"bovine|sheep|lambs?|horses?|equine|dogs?|canine|cats?|zebrafish|drosophila|elegans|larvae|aquaculture|"
    r"in vitro|in silico|cell lines?|nanoparticles?|nanomaterials?|biosensors?|hydrogels?|"
    r"transcriptom\w*|proteom\w*|mendelian|bibliometric\w*|"
    r"protocol|editorial|erratum|corrigendum|correction|commentary|comment on|reply|response to|"
    r"retracted|retraction|expression of concern|"
    r"stem cells?|epigenetic\w*|exosom\w*|extracellular vesicles|signaling pathways?|"
    r"machine learning|deep learning|neural networks?|robot\w*|exoskeletons?|prosthe\w*|arthroplasty|"
    r"surgery|surgical|postoperative|perioperative|reconstruction|anesthe\w*|anaesthe\w*|intensive care|"
    r"critically ill|preterm|neonat\w*|infants?|toddlers?|preschool\w*|HIV|dialysis|hemodialysis|chemotherapy|"
    r"transplant\w*|cirrhosis|sepsis|dysphagia|malaria|tuberculosis|schizophrenia|dementia|alzheimer\w*|autis\w*|"
    r"cerebral palsy|stroke survivors|traumatic brain|cystic fibrosis|inpatients?|hospitali[sz]ed|"
    r"soccer|football\w*|basketball|volleyball|handball|rugby|hockey|futsal|tennis|badminton|judo|karate|taekwondo|"
    r"wrestl\w*|boxing|boxers|kickbox\w*|combat sports?|martial arts|cricket|baseball|gymnast\w*|climb(ers|ing)|"
    r"ski(ers|ing)?|skat(ers|ing)|elite|professional players|military|soldiers|firefighters|police|dancers|"
    r"flaps?|grafts?|cranioplast\w*|threads|fillers?|labia|radiolog\w*|gastrectomy|bariatric|hernia\w*|"
    r"quality control|infertil\w*|rupture[ds]?|tic disorder|denervation|post-stroke|chronic stroke|after stroke|"
    r"electrical stimulation|glomerular|venom|injections?|fluoroalkyl|water quality|drinking water|biopsy|"
    r"ultrasound anatomy|intraoperative|pressure injur\w*|musical|instrumental music|acupuncture|moxibustion|cupping|herbal|traditional chinese medicine|"
    r"spectroscop\w*|magnetic resonance|genotype\w*|polymorphisms?|microRNA|transcranial|vagus|"
    r"policy|policies|workforce|school-based|physical education|consumer acceptance|sensory|reformulation|"
    r"market|sustainab\w*|carbon footprint|greenhouse|knowledge,? attitudes?|cross-cultural adaptation|"
    r"psychometric\w*|validation of|reliability of)\b",
    re.I,
)

# What a user of a fitness app could ask about, looked for in the title and the first lines.
IN_SCOPE = re.compile(
    r"\b(exercis\w*|physical activit\w*|training|workouts?|resistance|strength\w*|muscles?|muscular|fitness|walking|"
    r"running|runners?|steps|sport\w*|athlet\w*|diet\w*|nutrition\w*|foods?|eating|intake|meals?|protein|supplement\w*|"
    r"calor\w*|weight|obes\w*|body composition|sleep\w*|fasting|hydration|vitamin\w*|recovery|aerobic|lifting|squats?|"
    r"rehabilitation|stretching|adherence|lifestyle|caffeine|coffee|creatine|alcohol)\b",
    re.I,
)
NO_ARTICLE = {
    "case-report", "letter", "article-commentary", "book-review", "editorial", "discussion", "correction",
    "retraction", "reply", "abstract", "news",
}  # fmt: skip

# Sections that hold no findings.
_SKIP = re.compile(
    r"^\W*(\d[\d.]*\s*)?(author'?s?'? contributions?|contributors|funding|financial support|acknowledge?ments?|"
    r"conflicts? of interests?|(declaration of )?competing interests?|declarations?|disclosures?|abbreviations|"
    r"data availability.*|availability of data.*|supplement(al|ary).*|supporting information|ethic\w* .*|"
    r"consent .*|publisher.s note|references|search strategy|informed consent.*|institutional review.*)\W*$",
    re.I,
)
_DROP = {
    "table-wrap", "table-wrap-group", "fig", "fig-group", "ref-list", "supplementary-material", "media",
    "disp-formula", "tex-math", "fn-group", "graphic", "inline-graphic", "alternatives",
}  # fmt: skip


def study_type(title: str, types: list[str]) -> str:
    """Guideline, systematic review, review, trial or study, from the title and PubMed's own types."""
    t, kinds = title.lower(), " ".join(types).lower()
    if re.search(
        r"position (stand|statement|paper)|guidelines?\b.*(20\d\d|recommend)|consensus (statement|paper|document|"
        r"recommend)|clinical practice guideline|expert consensus|^\W*world health organi[sz]ation",
        t,
    ) or re.search(r"practice guideline|\bguideline|consensus development", kinds):
        return "guideline"
    if re.search(r"meta-?\s?analy|systematic|umbrella|overview of reviews", t) or (
        "meta-analysis" in kinds or "systematic review" in kinds
    ):
        return "systematic review"
    if "review" in kinds or re.search(r"\breview\b|state of the art|overview", t):
        return "review"
    if "randomized controlled trial" in kinds or re.search(r"randomi[sz]ed", t):
        return "trial"
    return "study"


def _read(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}


def _write(path: Path, value: Any) -> None:
    """Whole or not at all, so that stopping in the middle loses nothing."""
    part = path.with_suffix(".part")
    part.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")
    part.replace(path)


def _plain(title: str) -> str:
    return re.sub(r"&?<[^>]+>|&lt;[^&]+&gt;", "", title or "").strip().rstrip(".")


def search(work: Path) -> None:
    topics = json.loads((EXPERIMENT / "topics.json").read_text(encoding="utf-8"))
    path = work / "found.json"
    found = _read(path)
    for topic in topics:
        any_type = topic["area"] == "technique"
        for kind, limit in (("reviews", topic["reviews"]), ("trials", topic["trials"])):
            key = f"{topic['topic']}:{kind}"
            if key in found or not limit:
                continue
            title = re.sub(r"\bNOT TITLE:", "NOT ", topic["title_query"])
            only = (
                ""
                if any_type and kind == "reviews"
                else f" AND {_REVIEW if kind == 'reviews' else _TRIAL}"
            )
            response = requests.post(
                SEARCH,
                data={
                    "query": f"TITLE:({title}) AND {_OPEN}{only} AND PUB_YEAR:[2010 TO 2026]",
                    "format": "json", "resultType": "core", "pageSize": min(1000, limit * 3),
                },
                headers=AGENT,
                timeout=120,
            )  # fmt: skip
            response.raise_for_status()
            hits = response.json()
            found[key] = [
                {
                    "pmcid": x["pmcid"], "doi": x.get("doi", ""), "title": _plain(x.get("title", "")),
                    "year": x.get("pubYear"), "cited": x.get("citedByCount", 0),
                    "types": (x.get("pubTypeList") or {}).get("pubType", []),
                    "abstract": re.sub(r"<[^>]+>", " ", x.get("abstractText") or "")[:1500],
                }
                for x in hits["resultList"]["result"]
                if x.get("pmcid")
            ]  # fmt: skip
            _write(path, found)
            print(f"{key}: {len(found[key])} of {hits['hitCount']}", flush=True)
            time.sleep(PAUSE)


def _inline(node: ET.Element) -> str:
    """Text of a paragraph, without citation marks, tables and formulas."""
    parts = [node.text or ""]
    for child in node:
        cites = child.tag == "xref" and child.get("ref-type") in (
            "bibr",
            "fn",
            "table-fn",
        )
        if child.tag not in _DROP and not cites:
            parts.append(_inline(child))
        parts.append(child.tail or "")
    return "".join(parts)


def _tidy(text: str) -> str:
    text = " ".join(text.split())
    text = re.sub(
        r"[\[(]\s*(?:[,;\-\u2013\u2014]|and|\s)*[\])]", "", text
    )  # what citation marks leave behind
    return re.sub(r"\s+([,.;:)\]])", r"\1", text).strip()


def _blocks(node: ET.Element) -> list[str]:
    out: list[str] = []
    for child in node:
        if child.tag in _DROP:
            continue
        if child.tag == "sec":
            title = child.find("title")
            name = _tidy(_inline(title)) if title is not None else ""
            if not _SKIP.match(name):
                out += _blocks(child)
        elif child.tag in ("p", "title"):
            out.append(_tidy(_inline(child)))
            # lists can stand inside a paragraph; _inline has their words already
        elif child.tag in (
            "list",
            "list-item",
            "boxed-text",
            "disp-quote",
            "def-list",
            "statement",
        ):
            out += _blocks(child)
    return [b for b in out if b]


def text_from_jats(article: ET.Element) -> str:
    abstracts = [
        a for a in article.findall("./front/article-meta/abstract")
        if a.get("abstract-type") in (None, "summary", "key-points", "plain-language-summary")
    ]  # fmt: skip
    body = article.find("./body")
    lines = [line for a in abstracts for line in _blocks(a)]
    if body is not None:
        lines += _blocks(body)
    return "\n".join(lines)


def with_header(credit: dict[str, Any], url: str, tags: str, body: str) -> str:
    """The same first lines as every other text of the knowledge base."""
    return f"Title: {credit['title']}\nSource URL: {url}\nLicense: {credit['license']}\nTags: {tags}\n\n{body}\n"


def sha256(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def fetch_articles(pmcids: list[str]) -> dict[str, dict[str, Any]]:
    """Credit and text of up to BATCH works in one request; `problem` when one cannot be used."""
    response = requests.post(
        EFETCH,
        data={"db": "pmc", "id": ",".join(p.removeprefix("PMC") for p in pmcids)},
        headers=AGENT,
        timeout=180,
    )
    response.raise_for_status()
    got: dict[str, dict[str, Any]] = {}
    for article in ET.fromstring(response.content).iter("article"):
        ids = {
            "PMC" + (e.text or "").removeprefix("PMC")
            for e in article.findall("./front/article-meta/article-id")
        }
        pmcid = next((p for p in pmcids if p in ids), None)
        if pmcid is None:
            continue
        try:
            credit = credit_from_pmc(article)[1]
        except (ValueError, StopIteration) as exc:
            got[pmcid] = {"problem": f"licence: {exc}"}
            continue
        body = text_from_jats(article)
        language = article.get("{http://www.w3.org/XML/1998/namespace}lang", "en")
        if len(body) < MIN_BODY:
            got[pmcid] = {**credit, "problem": f"text too short: {len(body)}"}
        elif language[:2] != "en":
            got[pmcid] = {**credit, "problem": f"language {language}"}
        else:
            got[pmcid] = {
                **credit,
                "body": body,
                "article_type": article.get("article-type"),
            }
    return got


def part1_on_topic() -> list[str]:
    """Works already on disk that part 1 calls readable and on topic, kept for shipping or not."""
    never = (
        "licence",
        "off topic",
        "no results",
        "retracted",
        "the same work",
        "has no findings",
        "comment on",
    )
    with (DATA / "kb_expansion" / "part1.csv").open(encoding="utf-8", newline="") as f:
        return [
            r["id"] for r in csv.DictReader(f)
            if r["decision"] == "keep" or not (r["reason"].startswith(never) or OFF_TOPIC.search(r["title"]))
        ]  # fmt: skip


def fetch(work: Path, limit: int) -> None:
    topics = json.loads((EXPERIMENT / "topics.json").read_text(encoding="utf-8"))
    found = _read(work / "found.json")
    path = work / "credits.json"
    credits = _read(path)
    texts = work / "texts"
    texts.mkdir(exist_ok=True)
    wanted = part1_on_topic()
    for topic in topics:
        for kind in ("reviews", "trials"):
            hits = [
                h
                for h in found.get(f"{topic['topic']}:{kind}", [])
                if not OFF_TOPIC.search(h["title"])
            ]
            hits.sort(
                key=lambda h: TYPES.index(study_type(h["title"], h["types"]))
            )  # stable: relevance decides
            wanted += [h["pmcid"] for h in hits[: round(topic[kind] * SHARE)]]
    todo = [p for p in dict.fromkeys(wanted) if p not in credits][:limit]
    print(f"{len(set(wanted))} wanted, {len(todo)} to fetch", flush=True)
    for start in range(0, len(todo), BATCH):
        batch = todo[start : start + BATCH]
        got = fetch_articles(batch)
        for pmcid in batch:
            entry = got.get(pmcid, {"problem": "not in the open-access answer"})
            body = entry.pop("body", None)
            if body:
                (texts / f"{pmcid}.txt").write_text(
                    body, encoding="utf-8", newline="\n"
                )
            credits[pmcid] = entry
        _write(path, credits)
        print(f"{start + len(batch)}/{len(todo)}", flush=True)
        time.sleep(PAUSE)


def crossref(work: Path) -> None:
    credits, path = _read(work / "credits.json"), work / "crossref.json"
    known = _read(path)
    todo = sorted(
        {c["doi"].lower() for c in credits.values() if c.get("doi")} - set(known)
    )
    for start in range(0, len(todo), 50):
        batch = todo[start : start + 50]
        response = requests.get(
            CROSSREF,
            params={
                "filter": ",".join(f"doi:{d}" for d in batch),
                "select": "DOI,license,updated-by", "rows": 50,
            },
            headers=AGENT,
            timeout=120,
        )  # fmt: skip
        response.raise_for_status()
        works = {w["DOI"].lower(): w for w in response.json()["message"]["items"]}
        for doi in batch:
            w = works.get(doi)
            known[doi] = None if w is None else {
                "licenses": sorted({
                    (k.lower(), v)
                    for entry in w.get("license", [])
                    for k, v in re.findall(r"creativecommons\.org/licenses/([a-z-]+)/(\d\.\d)", entry["URL"], re.I)
                }),
                "updates": sorted({u["type"] for u in w.get("updated-by", [])}),
            }  # fmt: skip
        _write(path, known)
        print(f"{start + len(batch)}/{len(todo)}", flush=True)
        time.sleep(PAUSE)


def shipped_works() -> dict[str, dict[str, Any]]:
    """The works of today's index: file name, credit and the id the publisher knows them by."""
    with gzip.open(
        RAG_ROOT.parent / "web" / "research-index" / "passages.json.gz",
        "rt",
        encoding="utf-8",
    ) as f:
        sources = json.load(f)["sources"]
    credits = _read(DATA / "credits.json")
    return {s: credits[s] for s in sources}


def _key(title: str) -> str:
    return re.sub(r"\W+", " ", title.lower()).strip()


def _paragraphs(body: str) -> set[str]:
    return {sha256(p)[:16] for p in body.split("\n") if len(p) > 200}


def topic_of(title: str) -> str:
    """A topic of topics.json for a work that no search of ours found, from the words of its title."""
    rules = json.loads((EXPERIMENT / "topic_words.json").read_text(encoding="utf-8"))
    return next(
        (
            r["topic"]
            for r in rules
            if re.search(r"\b(" + r["words"] + ")", title, re.I)
        ),
        "other",
    )


def order(work_id: str) -> str:
    """The place of a work after today's index. Fixed before any result, and blind to what a work says."""
    return sha256(f"fitcore-size:{work_id}")


def manifest(work: Path) -> None:
    """All checks, then the nested sizes: today's works, 500, 1,000, all."""
    topics = json.loads((EXPERIMENT / "topics.json").read_text(encoding="utf-8"))
    found, credits, second = (
        _read(work / f"{n}.json") for n in ("found", "credits", "crossref")
    )
    with (DATA / "kb_expansion" / "part1.csv").open(encoding="utf-8", newline="") as f:
        part1 = {r["id"]: r for r in csv.DictReader(f)}
    hits: dict[str, dict[str, Any]] = {}
    for topic in topics:
        for kind in ("reviews", "trials"):
            for hit in found.get(f"{topic['topic']}:{kind}", []):
                hits.setdefault(hit["pmcid"], {**hit, "topic": topic["topic"]})
    shipped = shipped_works()
    titles, dois, seen = set(), set(), set()
    texts = work.parent / "texts"
    texts.mkdir(exist_ok=True)
    rows, dropped = [], {}
    for source, credit in shipped.items():
        titles.add(_key(credit["title"]))
        dois.add(credit["doi"].lower())
        path = DATA / source if (DATA / source).exists() else work / "shipped" / source
        text = path.read_text(encoding="utf-8")
        (texts / source).write_text(text, encoding="utf-8", newline="\n")
        seen |= _paragraphs(text)
        rows.append({
            "id": source.removesuffix(".txt"), "title": credit["title"], "type": study_type(credit["title"], []),
            "topic": topic_of(credit["title"]), "licence": credit["license"], "year": credit["year"], "url": credit["url"],
            "text_from": "index", "licence_from": "data/credits.json", "sha256": sha256(text),
        })  # fmt: skip
    wanted = {p for p in credits}
    for pmcid in sorted(wanted):
        credit, hit = credits[pmcid], hits.get(pmcid, {})
        path = work / "texts" / f"{pmcid}.txt"
        other = second.get(credit.get("doi", "").lower())
        types = hit.get("types", [])
        why = credit.get("problem", "").split(":")[0]
        # The app is free and without ads, so NC is allowed; ND is not, because the texts are cut.
        if not why and not re.match(r"CC BY(-NC)?(-SA)? \d", credit["license"]):
            why = "licence"
        theirs = {tuple(x) for x in other["licenses"]} if other else set()
        if not why and (strictest := stricter(credit["license"], theirs)):
            kind, version = strictest
            if f"CC {kind.upper()} {version}" != credit["license"]:
                why = "licence differs at Crossref"
        if not why and ("Retracted Publication" in types or other and any(
            u in ("retraction", "withdrawal", "removal", "expression_of_concern") for u in other["updates"]
        )):  # fmt: skip
            why = "retracted or in doubt"
        if not why and (credit.get("article_type") in NO_ARTICLE or OFF_TOPIC.search(credit["title"])) and (
            part1.get(pmcid, {}).get("decision") != "keep"
        ):  # fmt: skip
            why = "off topic or no study"
        if why:
            dropped[pmcid] = why
            continue
        body = path.read_text(encoding="utf-8")
        words = {
            m.lower() for m in IN_SCOPE.findall(credit["title"] + " " + body[:2500])
        }
        common = len(re.findall(r"\b(the|of|and|in|to|with)\b", body[:20000])) / max(
            1, len(body[:20000].split())
        )
        paragraphs = _paragraphs(body)
        read = (
            part1.get(pmcid, {}).get("decision") == "keep"
        )  # judged by hand, whatever its title says
        if not read and (len(words) < 3 or not IN_SCOPE.search(credit["title"])):
            dropped[pmcid] = "off topic or no study"
        elif (
            len(re.findall(r"\b(rats?|mice|mouse|murine)\b", body, re.I)) / len(body)
            > 0.0015
        ):
            dropped[pmcid] = (
                "off topic or no study"  # an animal study whose title does not say so
            )
        elif common < 0.1 or "\ufffd" in body:
            dropped[pmcid] = "text not readable"
        elif _key(credit["title"]) in titles or credit["doi"].lower() in dois:
            dropped[pmcid] = "twice"
        elif paragraphs and len(paragraphs & seen) > 0.3 * len(paragraphs):
            dropped[pmcid] = "twice"
        else:
            titles.add(_key(credit["title"]))
            dois.add(credit["doi"].lower())
            seen |= paragraphs
            topic = hit.get("topic") or topic_of(credit["title"])
            url = f"https://pmc.ncbi.nlm.nih.gov/articles/{pmcid}/"
            text = with_header(credit, url, topic, body)
            (texts / f"{pmcid}.txt").write_text(text, encoding="utf-8", newline="\n")
            rows.append({
                "id": pmcid, "title": credit["title"], "type": study_type(credit["title"], types), "topic": topic,
                "licence": credit["license"], "year": credit["year"], "url": url, "text_from": "pmc",
                # Crossref does not know the licence of every work, or a looser one: then only the paper states it.
                "licence_from": "pmc and crossref" if theirs and not strictest else "pmc only",
                "sha256": sha256(text),
            })  # fmt: skip
    listed = json.loads(
        (DATA / "kb_expansion" / "guidance.json").read_text(encoding="utf-8")
    )
    for page in listed["pages"]:
        path = work / "guidance" / f"{page['id']}.txt"
        if not path.exists():
            dropped[page["id"]] = "page not available"
            continue
        body = path.read_text(encoding="utf-8").strip()
        paragraphs = _paragraphs(body)
        if paragraphs and len(paragraphs & seen) > 0.5 * len(paragraphs):
            dropped[page["id"]] = "twice"
            continue
        seen |= paragraphs
        licence = licence_of(page, listed["publishers"])
        title = page["title"]
        text = with_header(
            {"title": title, "license": licence},
            page["url"],
            page["topic"],
            body,
        )
        (texts / f"{page['id']}.txt").write_text(text, encoding="utf-8", newline="\n")
        rows.append({
            "id": page["id"], "title": title, "type": "practical guidance", "topic": page["topic"],
            "licence": licence, "year": "", "url": page["url"], "text_from": "page",
            "licence_from": "publisher", "sha256": sha256(text),
        })  # fmt: skip
    today = [r for r in rows if r["text_from"] == "index"]
    rest = sorted(
        (r for r in rows if r["text_from"] != "index"), key=lambda r: order(r["id"])
    )
    rows = today + rest
    for place, row in enumerate(rows, 1):
        row["place"] = place
        row["size"] = (
            len(today)
            if place <= len(today)
            else 500
            if place <= 500
            else 1000
            if place <= 1000
            else "all"
        )
    fields = [
        "place",
        "size",
        "id",
        "title",
        "type",
        "topic",
        "licence",
        "year",
        "url",
        "text_from",
        "licence_from",
        "sha256",
    ]
    with (EXPERIMENT / "manifest.csv").open("w", encoding="utf-8", newline="") as f:
        out = csv.DictWriter(f, fields, lineterminator="\n")
        out.writeheader()
        out.writerows(rows)
    _write(work / "dropped.json", dropped)
    names = {r["id"] for r in rows}
    for path in texts.glob(
        "*.txt"
    ):  # texts of an earlier run that are no longer in the list
        if path.stem not in names:
            path.unlink()
    print(
        f"{len(rows)} works",
        Counter(r["type"] for r in rows),
        Counter(r["size"] for r in rows),
    )
    print("left out", Counter(dropped.values()))
    alone = [r["id"] for r in rows if r["licence_from"] == "pmc only"]
    print(
        f"{len(alone)} papers whose licence only their own record states: {' '.join(alone)}"
    )


def refetch(work: Path) -> int:
    """Every paper of the manifest whose text in <work>/../texts is missing or not the one listed.

    Only a text with the SHA-256 of the manifest is saved. Returns how many could not be had.
    """
    texts = work.parent / "texts"
    texts.mkdir(parents=True, exist_ok=True)
    with (EXPERIMENT / "manifest.csv").open(encoding="utf-8", newline="") as f:
        rows = [r for r in csv.DictReader(f) if r["text_from"] == "pmc"]

    def ready(row: dict[str, str]) -> bool:
        path = texts / f"{row['id']}.txt"
        return (
            path.exists()
            and hashlib.sha256(path.read_bytes()).hexdigest() == row["sha256"]
        )

    todo = [r for r in rows if not ready(r)]
    problems = {}
    for start in range(0, len(todo), BATCH):
        batch = todo[start : start + BATCH]
        got = fetch_articles([r["id"] for r in batch])
        for row in batch:
            entry = got.get(row["id"], {"problem": "not in the open-access answer"})
            if "body" not in entry:
                problems[row["id"]] = entry["problem"]
                continue
            text = with_header(entry, row["url"], row["topic"], entry["body"])
            if sha256(text) != row["sha256"]:
                problems[row["id"]] = "differs from the manifest, not saved"
                continue
            (texts / f"{row['id']}.txt").write_text(
                text, encoding="utf-8", newline="\n"
            )
        print(f"{start + len(batch)}/{len(todo)}", flush=True)
        time.sleep(PAUSE)
    for pmcid, why in problems.items():
        print(f"{pmcid}: {why}")
    print(f"{len(todo) - len(problems)} of {len(todo)} fetched, {len(problems)} failed")
    return len(problems)


def main() -> int:
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument(
        "step", choices=("search", "fetch", "crossref", "manifest", "refetch")
    )
    ap.add_argument(
        "--work", type=Path, required=True, help="a folder outside the repository"
    )
    ap.add_argument(
        "--limit", type=int, default=100_000, help="at most this many works in this run"
    )
    args = ap.parse_args()
    args.work.mkdir(parents=True, exist_ok=True)
    if args.step == "refetch":
        return 1 if refetch(args.work) else 0
    if args.step == "fetch":
        fetch(args.work, args.limit)
    else:
        {"search": search, "crossref": crossref, "manifest": manifest}[args.step](
            args.work
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
