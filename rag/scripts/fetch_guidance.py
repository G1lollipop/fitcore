"""Fetch the practical pages named in data/kb_expansion/guidance.json as plain texts.

    python scripts/fetch_guidance.py --work <folder outside the repository>

Only public-domain US government pages and CC BY pages are listed there, each publisher with the
page that states its terms. Every site gets one request at a time, with the pause its robots.txt
asks for, and a page that robots.txt closes or the site refuses is left out, not tried another
way. The chapters of a PDF are works of their own, so that a link leads to the right page. The pages are data: nothing in them is run or followed. Goes on where it was stopped.
"""

from __future__ import annotations

import argparse
import json
import re
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlsplit
from urllib.robotparser import RobotFileParser

import lxml.html
import requests
import trafilatura
from pypdf import PdfReader

LIST = Path(__file__).resolve().parents[1] / "data" / "kb_expansion" / "guidance.json"
AGENT = "open-access-corpus/1.0"
PAUSE = 2.0
MIN_BODY = 400
# Lines that belong to the site and not to the text.
_CHROME = re.compile(
    r"^(share( this)?.*|print( this page)?|on this page|skip to .*|back to top|subscribe.*|related (topics|links|pages)|"
    r"last (reviewed|updated).*|page last .*|learn more|see also|media attributions|table of contents|- +|"
    r"have a question\?.*|join the .* email list|.*fact sheet for consumers ?have a question\?.*)$",
    re.I,
)

# What follows is about the publisher, not about the subject.
_TAIL = re.compile(
    r"^(this content is provided as a service of the national institute|content last updated|\W*about this fact sheet$|"
    r"nccih has provided this material|for more information$|\W*nccih clearinghouse$|this (fact sheet|content) was reviewed by)",
    re.I,
)
_RUNNING = re.compile(
    r"^(.*ATP 7-22\.02.*|chapter \d+\W*|figure \d.*|\d{1,3}\s+physical activity guidelines for americans|"
    r"(chapter \d\..*|glossary|summary|appendix \d\..*)\s+\d{1,3})$",
    re.I,
)


def without_links(lines: list[str]) -> list[str]:
    """Without the list of contents at the top: its lines come again as headings."""
    headings = {line for line in lines if not line.startswith("- ")}
    return [
        line for line in lines if not (line.startswith("- ") and line[2:] in headings)
    ]


def pdf_text(path: Path, first: int, last: int) -> str:
    """The pages first to last (counted from 1) as paragraphs, without what stands on every page."""
    lines: list[str] = []
    for page in PdfReader(path).pages[first - 1 : last]:
        raw = (
            (page.extract_text() or "")
            .replace("\u26ab", "- ")
            .replace("\u2022", "- ")
            .replace("\uf0b7", "- ")
        )
        lines += [
            line
            for line in raw.split("\n")
            if line.strip() and not _RUNNING.match(line.strip())
        ]
    often = Counter(line.strip() for line in lines)
    lines = [
        line for line in lines if often[line.strip()] < 4 or len(line) > 60
    ]  # the chapter's name on each page
    # In this kind of file a line ends with a space; without one the word goes on in the next line.
    spaced = sum(line.endswith(" ") for line in lines) > len(lines) * 0.6
    out: list[str] = []
    for line in lines:
        text = " ".join(line.split())
        last_line = out[-1].rstrip() if out else ""
        starts = (
            re.match(r"- |\d+[-.]\d+\. |\d+\. [A-Z]{2}|Table \d|Key Guidelines", text)
            or text.isupper()
        )
        ended = last_line.endswith((".", ":", "?", "!")) or last_line.isupper()
        heading = (
            len(last_line) < 60
            and not last_line.startswith("- ")
            and text[:1].isupper()
            and len(text) > 60
        )
        if not out or starts or (ended and text[:1].isupper()) or heading:
            out.append(text + (" " if line.endswith(" ") else ""))
        elif last_line.endswith("-") or (
            spaced and out[-1][-1].isalpha() and text[0].islower()
        ):
            out[-1] = last_line + text + (" " if line.endswith(" ") else "")
        else:
            out[-1] = f"{last_line} {text}" + (" " if line.endswith(" ") else "")
    return "\n".join(
        re.sub(r"(\w) -(?=[\w])", r"\1-", line.strip())
        for line in out
        if len(line.strip()) > 2
    )


def page_text(html: str, publisher: str = "") -> str:
    if publisher == "MedlinePlus":
        # Only the summary is written by the National Library of Medicine; the rest links to others.
        found = lxml.html.fromstring(html).get_element_by_id("topic-summary", None)
        if found is None:
            return ""
        lines = [
            " ".join(e.text_content().split())
            for e in found.iter("h2", "h3", "h4", "p", "li")
            if not list(e.iterancestors("li"))
        ]
        return "\n".join(line for line in lines if line)
    text = (
        trafilatura.extract(
            html, include_comments=False, include_tables=True, favor_recall=True
        )
        or ""
    )
    lines = [line.strip() for line in text.splitlines()]
    lines = without_links([line for line in lines if line and not _CHROME.match(line)])
    end = next(
        (i for i, line in enumerate(lines) if i > len(lines) / 2 and _TAIL.match(line)),
        len(lines),
    )
    return "\n".join(lines[:end])


def raw_file(page: dict, raw: Path) -> Path:
    if "pages" in page:  # several works from one file
        return raw / Path(urlsplit(page["fetch"]).path).name
    return raw / f"{page['id']}.html"


def fetch_site(pages: list[dict], raw: Path) -> dict[str, str]:
    """One site, one request at a time. Returns what went wrong, by id."""
    host = urlsplit(pages[0].get("fetch", pages[0]["url"])).netloc
    session = requests.Session()
    session.headers["User-Agent"] = AGENT
    robots = RobotFileParser()
    answer = session.get(f"https://{host}/robots.txt", timeout=60)
    robots.parse(answer.text.splitlines() if answer.ok else [])
    pause = max(PAUSE, float(robots.crawl_delay(AGENT) or 0))
    problems = {}
    for page in pages:
        target = raw_file(page, raw)
        url = page.get("fetch", page["url"])
        if target.exists():
            continue
        if not robots.can_fetch(AGENT, url):
            problems[page["id"]] = "closed by robots.txt"
            continue
        time.sleep(pause)
        try:
            response = session.get(url, timeout=60)
        except requests.RequestException as exc:
            problems[page["id"]] = type(exc).__name__
            continue
        if response.status_code != 200:
            problems[page["id"]] = f"HTTP {response.status_code}"
            continue
        if "pages" in page:
            target.write_bytes(response.content)
            continue
        response.encoding = response.apparent_encoding if "charset" not in response.headers.get(
            "content-type", ""
        ) else response.encoding  # fmt: skip
        target.write_text(response.text, encoding="utf-8", newline="\n")
    return problems


def main() -> int:
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("--work", type=Path, required=True)
    args = ap.parse_args()
    raw, texts = args.work / "pages", args.work / "guidance"
    raw.mkdir(parents=True, exist_ok=True)
    texts.mkdir(exist_ok=True)
    for old in texts.glob("*.txt"):  # written again below
        old.unlink()
    listed = json.loads(LIST.read_text(encoding="utf-8"))
    sites: dict[str, list[dict]] = {}
    for page in listed["pages"]:
        sites.setdefault(urlsplit(page.get("fetch", page["url"])).netloc, []).append(
            page
        )
    with ThreadPoolExecutor(len(sites)) as pool:  # different sites side by side
        problems = {
            k: v
            for found in pool.map(lambda p: fetch_site(p, raw), sites.values())
            for k, v in found.items()
        }
    for page in listed["pages"]:
        source = raw_file(page, raw)
        if not source.exists():
            continue
        if "pages" in page:
            body = pdf_text(source, *page["pages"])
        else:
            body = page_text(source.read_text(encoding="utf-8"), page["publisher"])
        if len(body) < MIN_BODY:
            problems[page["id"]] = f"text too short: {len(body)}"
            continue
        (texts / f"{page['id']}.txt").write_text(
            body + "\n", encoding="utf-8", newline="\n"
        )
    for name, why in sorted(problems.items()):
        print(f"{name}: {why}")
    print(f"{len(list(texts.glob('*.txt')))} texts, {len(problems)} left out")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
