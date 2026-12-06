"""Retrieve FDC candidates for a food mention: BM25 + a small local embedding model, fused by rank.

    python -m pipeline.retrieve "cherry tomatoes" "black coffee"

Both retrievers run on CPU with no API: BM25 over the cleaned FDC descriptions, and
BAAI/bge-small-en-v1.5 (ONNX, via fastembed) over the same text. Reciprocal-rank fusion
combines them. A short alias list rewrites everyday names FDC doesn't use ("coke" -> "cola").
"""

from __future__ import annotations

import hashlib
import math
import re
from collections import Counter
from dataclasses import dataclass
from functools import cached_property

import numpy as np

from pipeline.catalog import CATALOG_PATH, Entry, load

EMBED_MODEL = "BAAI/bge-small-en-v1.5"
RRF_K = 60

# Everyday names -> FDC's words. Appended to the query, never replacing it. General food vocabulary,
# not tuned per eval phrase; extend it from logged misses, and measure on dev only.
ALIASES = {
    "coke": "cola", "coca cola": "cola", "pepsi": "cola", "soda": "soft drink", "pop": "soft drink",
    "diet coke": "cola diet", "sprite": "lemon-lime soft drink", "oj": "orange juice",
    "black coffee": "coffee brewed", "americano": "coffee brewed", "drip coffee": "coffee brewed",
    "cold brew": "coffee brewed", "sparkling water": "carbonated water", "seltzer": "carbonated water",
    "gatorade": "sports drink", "powerade": "sports drink", "toast": "bread toasted",
    "chips": "potato chips", "crisps": "potato chips", "fries": "french fries",
    "french fries": "potatoes french fried", "pb": "peanut butter", "oatmeal": "oats cooked",
    "porridge": "oats cooked", "mac and cheese": "macaroni and cheese", "mac n cheese": "macaroni and cheese",
    "burger": "hamburger", "hotdog": "hot dog frankfurter", "hot dog": "frankfurter",
    "deli turkey": "turkey breast lunch meat", "lunch meat": "luncheon meat",
    "pb&j": "peanut butter jelly sandwich",
    "spaghetti": "pasta", "noodles": "pasta", "steak": "beef steak", "tuna": "fish tuna",
    "salmon": "fish salmon", "cod": "fish cod", "shrimp": "shrimp crustaceans", "prawns": "shrimp",
    "whey protein": "whey protein powder", "protein powder": "protein powder whey",
    "protein shake": "protein powder", "greek yogurt": "yogurt greek", "fro yo": "frozen yogurt",
    "scrambled eggs": "egg scrambled", "fried egg": "egg fried", "hard boiled egg": "egg hard-boiled",
    "boiled egg": "egg hard-boiled", "egg whites": "egg white", "pbj": "peanut butter jelly sandwich",
    "cuke": "cucumber", "edamame": "soybeans green", "garbanzo": "chickpeas", "ketchup": "catsup",
}  # fmt: skip

STOP = {
    "a", "an", "and", "or", "of", "with", "the", "to", "for", "my", "some", "from", "in", "on",
    "nfs", "ns", "as", "type", "includes", "include", "usda", "food", "distribution", "program",
    "commodity", "whole", "piece", "slice", "cup", "bowl", "glass", "serving", "place",
}  # fmt: skip


def tokens(text: str) -> list[str]:
    out = []
    for w in re.findall(r"[a-z0-9%]+", text.lower()):
        if len(w) > 3 and w.endswith("ies"):
            w = w[:-3] + "y"
        elif len(w) > 4 and w.endswith("oes"):
            w = w[:-2]
        elif len(w) > 3 and w.endswith("s") and not w.endswith("ss"):
            w = w[:-1]
        if w not in STOP:
            out.append(w)
    return out


def doc_text(e: Entry) -> str:
    """Searchable text: the description without bookkeeping, plus its surface name."""
    d = re.sub(r"\((?:includes|include)[^)]*\)?", "", e.description, flags=re.I)
    d = re.sub(r"\bNS as to [^,]*", "", d)
    return f"{d}. {e.name}"


def expand(mention: str) -> str:
    """The mention plus the FDC words for any alias it contains."""
    m = mention.lower()
    extra = [v for k, v in ALIASES.items() if re.search(rf"(?<![a-z]){re.escape(k)}(?![a-z])", m)]
    return " ".join([mention, *extra])


@dataclass
class Hit:
    entry: Entry
    score: float


class BM25:
    def __init__(self, docs: list[list[str]], k1: float = 1.2, b: float = 0.75):
        self.k1, self.b = k1, b
        self.tfs = [Counter(d) for d in docs]
        self.lens = np.array([len(d) for d in docs], dtype=float)
        self.avg = float(self.lens.mean())
        df = Counter(w for d in docs for w in set(d))
        n = len(docs)
        self.idf = {w: math.log(1 + (n - c + 0.5) / (c + 0.5)) for w, c in df.items()}
        self.index: dict[str, list[int]] = {}
        for i, d in enumerate(docs):
            for w in set(d):
                self.index.setdefault(w, []).append(i)

    def scores(self, query: list[str]) -> dict[int, float]:
        out: dict[int, float] = {}
        for w in set(query):
            for i in self.index.get(w, []):
                tf = self.tfs[i][w]
                norm = self.k1 * (1 - self.b + self.b * self.lens[i] / self.avg)
                out[i] = out.get(i, 0.0) + self.idf[w] * tf * (self.k1 + 1) / (tf + norm)
        return out


class Retriever:
    """``search(mention, k)`` -> top-k catalog entries. ``mode`` is "bm25", "embed" or "hybrid"."""

    def __init__(self, mode: str = "hybrid", aliases: bool = True, pool: int = 50):
        self.mode, self.aliases, self.pool = mode, aliases, pool
        self.entries = list(load())
        self.texts = [doc_text(e) for e in self.entries]
        self.bm25 = BM25([tokens(t) for t in self.texts])

    @cached_property
    def _embedder(self):
        from fastembed import TextEmbedding

        return TextEmbedding(EMBED_MODEL)

    @cached_property
    def _doc_vectors(self) -> np.ndarray:
        key = hashlib.sha256((EMBED_MODEL + "\n".join(self.texts)).encode()).hexdigest()[:12]
        path = CATALOG_PATH.with_name(f"catalog-emb-{key}.npy")
        if path.exists():
            return np.load(path)
        vecs = np.array(list(self._embedder.embed(self.texts, batch_size=256)), dtype=np.float32)
        vecs /= np.linalg.norm(vecs, axis=1, keepdims=True)
        np.save(path, vecs)
        return vecs

    def _bm25_ranked(self, query: str) -> list[int]:
        s = self.bm25.scores(tokens(query))
        # Ties go to the shorter description: the plain food before its variants.
        return sorted(s, key=lambda i: (-s[i], self.bm25.lens[i]))[: self.pool]

    def _embed_ranked(self, query: str) -> list[int]:
        q = np.array(next(iter(self._embedder.query_embed([query]))), dtype=np.float32)
        sims = self._doc_vectors @ (q / np.linalg.norm(q))
        top = np.argpartition(-sims, self.pool)[: self.pool]
        return [int(i) for i in top[np.argsort(-sims[top])]]

    def search(self, mention: str, k: int = 8) -> list[Hit]:
        query = expand(mention) if self.aliases else mention
        if self.mode == "bm25":
            ranked = self._bm25_ranked(query)
            return [Hit(self.entries[i], 1.0 / (r + 1)) for r, i in enumerate(ranked[:k])]
        if self.mode == "embed":
            ranked = self._embed_ranked(query)
            return [Hit(self.entries[i], 1.0 / (r + 1)) for r, i in enumerate(ranked[:k])]
        fused: dict[int, float] = {}
        for ranked in (self._bm25_ranked(query), self._embed_ranked(query)):
            for r, i in enumerate(ranked):
                fused[i] = fused.get(i, 0.0) + 1.0 / (RRF_K + r + 1)
        best = sorted(fused, key=lambda i: (-fused[i], self.bm25.lens[i]))[:k]
        return [Hit(self.entries[i], fused[i]) for i in best]


def main() -> None:
    import sys

    r = Retriever()
    for mention in sys.argv[1:]:
        print(f"--- {mention}  (query: {expand(mention)})")
        for h in r.search(mention):
            e = h.entry
            print(f"  {e.fdc_id:>8} {e.source[:6]:6} {e.kcal:6.0f}  {e.description[:90]}")


if __name__ == "__main__":
    main()
