"""Fetch the practical pages named in data/kb_expansion/guidance.json as plain texts.

    python scripts/fetch_guidance.py --work <folder outside the repository>

Only public-domain US government pages and pages with an open licence are listed there, each publisher with the
page that states its terms. Every site gets one request at a time, with the pause its robots.txt
asks for. A page that robots.txt closes or the site refuses is left out, not tried another way, and
so is a page whose own licence is ND or another one than it is listed under, whatever the front page
of the site says. The app is free and without ads, so NC is allowed. The chapters
of a PDF are works of their own, so that a link leads to the right page. The pages are data: nothing
in them is run or followed. Goes on where it was stopped.
"""

from __future__ import annotations

import argparse
import json
import re
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urljoin, urlsplit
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
    r"^(share( this)?.*|print( this page)?|on this page:?|in this section:?|skip to .*|back to top|subscribe.*|"
    r"related (topics|links|pages)|last (reviewed|updated).*|page last .*|learn more|see also|media attributions|"
    r"table of contents|- +|have a question\?.*|join the .* email list|.*fact sheet for consumers ?have a question\?.*|"
    r"figure \d+\. ?\d+ .{1,90}|\|[ |]*|more information|recipe video|interactive nutrition facts label|.*griffin p\. rodgers explaining .*|this page was last updated on this date.*|the information on this page was last "
    r"reviewed.*|university of hawai\Wi at m\w+noa food science.*program|for more information.*check out:|"
    r"to learn more, check out these resources:)$",
    re.I,
)
# From here on a page is about its publisher and its sources, not about the subject.
_TAIL = re.compile(
    r"^\W*(this content is provided as a service of the national institute.*|content last updated.*|about this fact sheet|"
    r"nccih has provided this material.*|nccih clearinghouse|this (fact sheet|content) was reviewed by.*|"
    r"(key |other )?references?|sources?|did we answer your question.*|reviewer information|disclaimer|technology note.*|what cdc is doing|"
    r"where can i find out more about .*|more information on .*|explore other publications and websites|"
    r"learning activities|clinical trials|this publication is not copyrighted.*)$",
    re.I,
)
# What can be left at the very end: a source in a list, the name of an institute, a line that introduces a link.
_LEFT_OVER = re.compile(
    r"^(- .*(\bet al\b|doi|\(\d{4}\)|\b(19|20)\d\d;|\u21b5).*|(source: )?(nih: |centers for disease control|"
    r"department of |food and drug administration|office (on|of) ).{0,120}|.*:|"
    r"for more information|additional resources|added sugars|updated: .*|reviewed: .*|content provided and maintained by .*|phone number: .*)$",
    re.I,
)
# The part of the site a page is in, above its title.
_SECTION = {"Health Conditions", "Healthy Living", "Pregnancy", "Doctor Visits"}
_VIDEO = re.compile(
    r"\s*(?:[^.!?]*, )?\b[Ww]atch (?:this|a) [^.!?]*\bvideo\b[^.!?]*[.!?]?"
)
_CC = re.compile(r"creativecommons\.org/licenses/([a-z-]+)/(\d\.\d)", re.I)
_RUNNING = re.compile(
    r"^(.*ATP 7-22\.02.*|chapter \d+\W*|figure \d.*|\d{1,3}\s+physical activity guidelines for americans|"
    r"(chapter \d\..*|glossary|summary|appendix \d\..*)\s+\d{1,3})$",
    re.I,
)


def licence_problem(html: str, licence: str) -> str | None:
    """Why the page's own words on its licence do not allow it, or None.

    A site can give one licence for the whole and another one on a single page. The page decides.
    """
    # Scripts hold the names of all licences, for the editor of the site.
    html = re.sub(r"<(script|style)\b.*?</\1>", " ", html, flags=re.I | re.S)
    text = " ".join(re.sub(r"<[^>]+>", " ", html).split())
    if re.search(r"creative commons", text, re.I):
        if re.search(r"\bno-?\s?deriv", text, re.I):
            return "licence: the page says NoDerivatives"
        if "NC" not in licence and re.search(r"\bnon-?\s?commercial", text, re.I):
            return f"licence: {licence} expected, the page says NonCommercial"
    linked = {(kind.lower(), version) for kind, version in _CC.findall(html)}
    if any("nd" in kind for kind, _ in linked):
        return "licence: the page links to an ND licence"
    if "NC" not in licence and any("nc" in kind for kind, _ in linked):
        return f"licence: {licence} expected, the page links to an NC licence"
    ours = re.fullmatch(r"CC ([A-Z-]+) (\d\.\d)", licence)
    # rel="license" marks the page's own licence; the other links are credits of its pictures.
    marked = " ".join(re.findall(r"<a\b[^>]*\brel=[\"']license\b[^>]*>", html, re.I))
    own = {(kind.lower(), version) for kind, version in _CC.findall(marked)} or linked
    if ours and own != {(ours[1].lower(), ours[2])}:
        return f"licence: {licence} expected, the page states {sorted(own)}"
    return None


def licence_of(page: dict, publishers: dict) -> str:
    """The licence a page is listed under: its own where it differs from the publisher's others."""
    return page.get("licence") or publishers[page["publisher"]]["licence"]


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


def page_text(html: str, publisher: str = "", title: str = "") -> str:
    page = lxml.html.fromstring(html)
    if publisher == "MedlinePlus":
        # Only the summary is written by the National Library of Medicine; the rest links to others.
        found = page.get_element_by_id("topic-summary", None)
        if found is None:
            return ""
        lines = [
            " ".join(e.text_content().split())
            for e in found.iter("h2", "h3", "h4", "p", "li")
            if not list(e.iterancestors("li"))
        ]
        lines = [line for line in lines if line]
    else:
        for extra in page.xpath("//div[@class='glossary' or @class='footnotes']"):
            extra.drop_tree()
        html = lxml.html.tostring(page, encoding="unicode")
        text = (
            trafilatura.extract(
                html, include_comments=False, include_tables=True, favor_recall=True
            )
            or ""
        )
        lines = [  # without links to footnotes, which are left out
            re.sub(r"\[\d+\]", "", _VIDEO.sub("", line)).strip()
            for line in text.splitlines()
        ]
        lines = without_links(
            [line for line in lines if line and not _CHROME.match(line)]
        )
        if title in lines[1:4]:  # the path to the page stands above its title
            lines = lines[lines.index(title) :]
        while len(lines) > 1 and lines[0] in _SECTION:
            lines.pop(0)
        end = (i for i, line in enumerate(lines) if i > 2 and _TAIL.match(line))
        lines = lines[: next(end, len(lines))]
    while lines and _LEFT_OVER.match(lines[-1]):
        lines.pop()
    return "\n".join(lines)


def raw_file(page: dict, raw: Path) -> Path:
    if "pages" in page:  # several works from one file
        return raw / Path(urlsplit(page["fetch"]).path).name
    return raw / f"{page['id']}.html"


class Site:
    """Asks one page at a time and follows no address that a robots.txt closes, also after a redirect."""

    def __init__(self) -> None:
        self.session = requests.Session()
        self.session.headers["User-Agent"] = AGENT
        self.rules: dict[str, RobotFileParser] = {}

    def robots(self, host: str) -> RobotFileParser:
        if host not in self.rules:
            answer = self.session.get(f"https://{host}/robots.txt", timeout=60)
            if answer.status_code == 429 or answer.status_code >= 500:
                # RFC 9309: rules that cannot be read now close the site; without a file it is open.
                raise PermissionError(
                    f"robots.txt of {host} not readable: HTTP {answer.status_code}"
                )
            rules = RobotFileParser()
            rules.parse(answer.text.splitlines() if answer.ok else [])
            self.rules[host] = rules
        return self.rules[host]

    def get(self, url: str) -> requests.Response:
        for _ in range(6):
            rules = self.robots(urlsplit(url).netloc)
            if not rules.can_fetch(AGENT, url):
                raise PermissionError(f"closed by robots.txt: {url}")
            time.sleep(max(PAUSE, float(rules.crawl_delay(AGENT) or 0)))
            response = self.session.get(url, timeout=60, allow_redirects=False)
            if not response.is_redirect:
                return response
            url = urljoin(url, response.headers["location"])
        raise PermissionError(f"too many redirects: {url}")


def fetch_site(pages: list[dict], raw: Path) -> dict[str, str]:
    """One site, one request at a time. Returns what went wrong, by id."""
    site = Site()
    problems = {}
    for page in pages:
        target = raw_file(page, raw)
        if target.exists():
            continue
        try:
            response = site.get(page.get("fetch", page["url"]))
        except (requests.RequestException, PermissionError) as exc:
            problems[page["id"]] = (
                str(exc) if isinstance(exc, PermissionError) else type(exc).__name__
            )
            continue
        if response.status_code != 200:
            problems[page["id"]] = f"HTTP {response.status_code}"
            continue
        content = response.content
        if "pages" not in page:
            if "charset" not in response.headers.get("content-type", ""):
                response.encoding = response.apparent_encoding
            content = response.text.replace("\r\n", "\n").encode("utf-8")
        # Whole or not at all: half a file would count as fetched the next time.
        part = target.with_name(target.name + ".part")
        part.write_bytes(content)
        part.replace(target)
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
            html = source.read_text(encoding="utf-8")
            problem = licence_problem(html, licence_of(page, listed["publishers"]))
            if problem:
                problems[page["id"]] = problem
                continue
            body = page_text(html, page["publisher"], page["title"])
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
