"""Write data/credits.json: title, authors, year and licence of every work in the cloud
knowledge base, as its own publisher states them.

    ./.venv/Scripts/python scripts/fetch_credits.py

The works are the files named in data/cloud_keep.txt. Each is looked up by the id it has in
data/harvested_sources.json or data/sources.yaml: in PubMed Central by `pmcid`, else in
Crossref by `doi`. web/scripts/build-research-index.mjs reads the result to decide which works
may be shipped and to credit them, and stops when one is missing here. Asks for no key and
sends nothing but the ids.

PubMed Central can say CC BY where the publisher says CC BY-NC-ND, so every licence is compared
with the one the publisher gave Crossref. When they differ, the stricter one is written, which
keeps the work out of the index, and the script ends with an error.

To look at works before they are taken in, name them in another list and write somewhere else;
`--works` adds works that are in neither registry yet, in the form of harvested_sources.json:

    ... scripts/fetch_credits.py --files <list> --works <works.json> --out <credits.json>

An id must belong to the very text in data/, not to an earlier edition of the same work:
position stands are updated under nearly the same title, by other authors and sometimes
under another licence.
"""

from __future__ import annotations

import argparse
import json
import re
import time
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any

import requests
import yaml

DATA = Path(__file__).resolve().parents[1] / "data"
EFETCH = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi"
BATCH = 25
_LICENSE = re.compile(r"creativecommons\.org/licenses/([a-z-]+)/(\d\.\d)", re.I)
# Also the name in words: an author manuscript can carry a CC BY tag for text mining
# beside "under the CC BY-NC-ND 4.0 license", and then it is not ours to ship.
_LICENSE_NAME = re.compile(r"\bCC[ -](BY(?:-NC)?(?:-ND|-SA)?)[ -](\d\.\d)\b", re.I)


# Or the whole name, as in "Attribution-NonCommercial-ShareAlike 4.0 International".
_LICENSE_WORDS = re.compile(
    r"\bAttribution[- ]Non-?\s?Commercial([- ]Share-?\s?Alike)?,? (\d\.\d)\b", re.I
)


def _text(node: ET.Element | None) -> str:
    """The text of a node on one line, without footnote marks."""
    if node is None:
        return ""

    def parts(n: ET.Element) -> str:
        inner = "" if n.tag in ("xref", "fn") else n.text or ""
        if n.tag not in ("xref", "fn"):
            inner += "".join(parts(child) for child in n)
        return inner + (n.tail or "")

    return " ".join(
        ((node.text or "") + "".join(parts(child) for child in node)).split()
    )


def _license(found: set[tuple[str, str]], where: str) -> dict[str, str]:
    if len(found) != 1:
        raise ValueError(
            f"{where}: expected one licence with a version, found {sorted(found)}"
        )
    kind, version = found.pop()
    return {
        "license": f"CC {kind.upper()} {version}",
        "license_url": f"https://creativecommons.org/licenses/{kind}/{version}/",
    }


def credit_from_pmc(article: ET.Element) -> tuple[str, dict[str, Any]]:
    meta = article.find("./front/article-meta")
    if meta is None:
        raise ValueError("article without front matter")
    pmcid = next(
        "PMC" + (e.text or "").removeprefix("PMC")
        for e in meta.findall("article-id")
        if e.get("pub-id-type") in ("pmc", "pmcid", "pmcaid")
    )
    authors = []
    for contrib in meta.findall("./contrib-group/contrib[@contrib-type='author']"):
        name = contrib.find(".//name")
        if name is not None:
            authors.append(
                f"{_text(name.find('given-names'))} {_text(name.find('surname'))}".strip()
            )
        elif contrib.find("collab") is not None:
            authors.append(_text(contrib.find("collab")))
    permissions = "".join(
        ET.tostring(p, encoding="unicode") for p in meta.findall("permissions")
    )
    found = {
        (k.lower(), v)
        for k, v in (
            *_LICENSE.findall(permissions),
            *_LICENSE_NAME.findall(permissions),
        )
    }
    # An NC licence written out in full can stand beside a CC BY tag too: then the words are true.
    words = " ".join(re.sub(r"<[^>]+>", " ", permissions).split())
    if re.search(r"\bnon-?\s?commercial|\bno-?\s?deriv", words, re.I) and not any(
        "nc" in kind or "nd" in kind for kind, _ in found
    ):
        named = {
            ("by-nc-sa" if alike else "by-nc", version)
            for alike, version in _LICENSE_WORDS.findall(words)
        }
        if not named or re.search(r"\bno-?\s?deriv", words, re.I):
            raise ValueError(
                f"{pmcid}: NonCommercial or NoDerivatives in words beside {sorted(found)}"
            )
        found = named
    doi = meta.find("article-id[@pub-id-type='doi']")
    years = [int(y.text) for y in meta.findall("./pub-date/year") if y.text]
    return pmcid, {
        "title": _text(meta.find("./title-group/article-title")),
        "authors": authors,
        "year": min(years),
        "doi": _text(doi),
        **_license(found, pmcid),
    }


def stricter(ours: str, theirs: set[tuple[str, str]]) -> tuple[str, str] | None:
    """The strictest licence of all, or None when Crossref names no other than ours."""
    kind, version = ours.removeprefix("CC ").lower().split()
    if not theirs - {(kind, version)}:
        return None
    # sorted: the same answer on every run when two are equally strict
    return max(
        sorted({(kind, version), *theirs}),
        key=lambda found: ("nd" in found[0], "nc" in found[0], "sa" in found[0]),
    )


def crossref_licenses(dois: list[str]) -> dict[str, set[tuple[str, str]]]:
    """The Creative Commons licences Crossref has for each work; empty when it names none."""
    known: dict[str, set[tuple[str, str]]] = {}
    for start in range(0, len(dois), BATCH):
        response = requests.get(
            "https://api.crossref.org/works",
            params={
                "filter": ",".join(f"doi:{d}" for d in dois[start : start + BATCH]),
                "select": "DOI,license",
                "rows": BATCH,
            },
            timeout=60,
        )
        response.raise_for_status()
        for work in response.json()["message"]["items"]:
            known[work["DOI"].lower()] = {
                (kind.lower(), version)
                for entry in work.get("license", [])
                for kind, version in _LICENSE.findall(entry["URL"])
            }
    return known


def credit_from_crossref(doi: str) -> dict[str, Any]:
    response = requests.get(f"https://api.crossref.org/works/{doi}", timeout=60)
    response.raise_for_status()
    work = response.json()["message"]
    found = {
        (k.lower(), v)
        for entry in work.get("license", [])
        for k, v in _LICENSE.findall(entry["URL"])
    }
    return {
        "title": " ".join(work["title"][0].split()),
        "authors": [
            f"{a.get('given', '')} {a.get('family') or a.get('name', '')}".strip()
            for a in work["author"]
        ],
        "year": work["issued"]["date-parts"][0][0],
        "doi": work["DOI"],
        **_license(found, doi),
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--files", type=Path, default=DATA / "cloud_keep.txt")
    ap.add_argument(
        "--works", type=Path, help="more works, as in harvested_sources.json"
    )
    ap.add_argument("--out", type=Path, default=DATA / "credits.json")
    args = ap.parse_args(argv)

    works = {
        s["file"]: s
        for s in json.loads(
            (DATA / "harvested_sources.json").read_text(encoding="utf-8")
        )
    }
    listed = yaml.safe_load((DATA / "sources.yaml").read_text(encoding="utf-8"))
    works |= {f"auto_{s['id']}.txt": s for s in listed["sources"]}
    if args.works:
        more = json.loads(args.works.read_text(encoding="utf-8"))
        works |= {s["file"]: s for s in more}
    files = args.files.read_text(encoding="utf-8").split()

    pmcids = [works[f]["pmcid"] for f in files if works[f].get("pmcid")]
    by_pmcid: dict[str, dict[str, Any]] = {}
    for start in range(0, len(pmcids), BATCH):
        ids = ",".join(p.removeprefix("PMC") for p in pmcids[start : start + BATCH])
        response = requests.post(EFETCH, data={"db": "pmc", "id": ids}, timeout=120)
        response.raise_for_status()
        for article in ET.fromstring(response.content).iter("article"):
            try:
                pmcid, credit = credit_from_pmc(article)
            except ValueError as exc:
                print(f"[credits] {exc}")
                continue
            by_pmcid[pmcid] = credit
        time.sleep(0.4)  # PubMed Central asks for at most three requests a second.

    credits: dict[str, dict[str, Any]] = {}
    failed = 0
    for file in sorted(files):
        work = works[file]
        try:
            credit = (
                by_pmcid[work["pmcid"]]
                if work.get("pmcid")
                else credit_from_crossref(work["doi"])
            )
            if not (credit["title"] and credit["authors"]):
                raise ValueError("no title or no authors")
            # A link that names an article must name this one.
            named = re.search(r"PMC\d+|10\.\d{4,}/[\w.-]+", work["url"])
            if named and named[0].lower() not in (
                (work.get("pmcid") or "").lower(),
                credit["doi"].lower(),
            ):
                raise ValueError(f"{work['url']} is not {credit['doi']}")
        except (KeyError, ValueError) as exc:
            failed += 1
            print(f"[credits] {file}: {exc!r}")
            continue
        # The page the text was taken from.
        credits[file] = {**credit, "url": work["url"]}

    known = crossref_licenses([credit["doi"] for credit in credits.values()])
    for file, credit in credits.items():
        theirs = known.get(credit["doi"].lower())
        if theirs is None:
            failed += 1
            print(f"[credits] {file}: Crossref does not know {credit['doi']}")
        elif not theirs:
            print(f"[credits] {file}: {credit['license']}, Crossref names no licence")
        elif strictest := stricter(credit["license"], theirs):
            failed += 1
            print(
                f"[credits] {file}: LICENCE CONFLICT, {credit['license']} here, "
                f"{sorted(theirs)} at Crossref"
            )
            credit.update(_license({strictest}, file))

    args.out.write_text(
        json.dumps(credits, ensure_ascii=False, indent=1) + "\n",
        encoding="utf-8",
        newline="\n",
    )
    print(f"[credits] {len(credits)} works written, {failed} failed")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
