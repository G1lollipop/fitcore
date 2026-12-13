"""R8 inference benchmark core (offline): workload, runner and scorer. No model, network or GPU.

    python -m eval.r8_bench workload                     # rebuild the FS workload, print its digest
    python -m eval.r8_bench replay --model gemma-4-e4b   # offline validation from the local reply cache

Three parts, each usable without the others:

1. **Workload.** The R8 inputs are the R6 dev set's select conversations, rebuilt from the committed
   untuned-E4B trace (``pipeline-r64__vllm-gemma-4-e4b__test.trace.jsonl``: parse, canonical mention
   and ordered candidates) and the local catalog ``r3``, with the real prompt builder
   (``pipeline.prompts.select_messages``, r2-p2). No parse or retrieval runs again; the few-shot
   examples are built by the prompt module itself, from the local retriever index. Unique
   conversations keep first-occurrence order, and every occurrence (repeats included) maps back to
   its phrase, its item position and its conversation.

2. **Runner.** ``run_pass`` sends conversations to an injected ``chat`` callable in batches of 1, 8,
   32 or 143 (the last batch may be partial) and times every call with an injected clock. Batch
   results give *batch* wall time and throughput. Per-request latency exists only for batch size 1,
   where each singleton call is timed once; that number is the **in-process chat latency** (the
   ``chat`` call inside one process), not client end-to-end latency. Percentiles are never derived
   from batch means. Warm-up passes are kept but excluded from summaries. Replies must be complete
   and aligned, or the pass is rejected.

3. **Scorer.** ``score_replies`` turns one reply per unique conversation into per-occurrence items
   and per-phrase predictions with the frozen ``read_select``, portion logic and ``eval.score``,
   exactly as ``eval.pipeline_run.run`` does after its select step, and summarizes quality: kcal in
   range, numeric coverage, tail errors and malformed replies. ``replay_from_cache`` is the only
   function that reads ``eval/cache/``; it exists to validate the scorer against history and is
   never used by the runner.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import statistics
import sys
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from pathlib import Path

EVAL_DIR = Path(__file__).resolve().parent
PRED_DIR = EVAL_DIR / "results" / "predictions"
R8_TRACE = PRED_DIR / "pipeline-r64__vllm-gemma-4-e4b__test.trace.jsonl"
R8_SET = "test"  # phrases-test v1 = the R6 dev set; never a sealed set
R8_EXPECTED = {
    "phrases": 166,
    "occurrences": 154,
    "unique": 143,
    "scored": 138,
    "sha256": "28bd35af5e052723dd31684ad7d03d4f6ab0a68b3da1cb79812e5b2eceda03c5",
}
BATCH_SIZES = (1, 8, 32, 143)
TAIL_KCAL = 100.0  # an absolute kcal error above this counts as a tail error

Conversation = list[dict]
ChatFn = Callable[[list[Conversation]], list[dict]]
Clock = Callable[[], float]


# ------------------------------------------------------------------ workload
def canonical_bytes(obj) -> bytes:
    """The serialization the R8 digest is defined over."""
    return json.dumps(obj, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def conversation_id(conv: Conversation) -> str:
    return hashlib.sha256(canonical_bytes(conv)).hexdigest()


@dataclass(frozen=True)
class Occurrence:
    """One selection request in phrase order: the ``item``-th food of phrase ``phrase_id``."""

    phrase_id: str
    item: int
    conv: int  # index into Workload.conversations
    mention: str
    qty: float
    unit: str | None
    key: str  # canonical mention shown to the selector
    candidates: tuple[int, ...]  # ordered FDC ids


@dataclass(frozen=True)
class PhraseRow:
    """A phrase as the frozen parse left it; ``n_items`` may be 0 (unknown or unreadable parse)."""

    id: str
    parse_ok: bool
    status: str | None
    n_items: int


@dataclass
class Workload:
    phrases: list[PhraseRow]
    occurrences: list[Occurrence]
    conversations: list[Conversation]
    conv_ids: list[str] = field(default_factory=list)

    def digest(self) -> str:
        return hashlib.sha256(canonical_bytes(self.conversations)).hexdigest()

    def counts(self) -> dict:
        return {
            "phrases": len(self.phrases),
            "occurrences": len(self.occurrences),
            "unique": len(self.conversations),
        }


def build_workload(
    trace_rows: Sequence[dict],
    entries: dict[int, object],
    vocab: frozenset[str],
    few_shot: bool = True,
    messages_fn: Callable | None = None,
) -> Workload:
    """Select conversations for every parsed food in ``trace_rows``, deduplicated in first-occurrence order.

    ``messages_fn(key, qty, unit, cands, few_shot=...)`` defaults to ``r8_select_messages``, the
    read-only equivalent of ``pipeline.prompts.select_messages``; quantity is always 1, as in pipeline
    r6.x. The canonical mention comes from ``pipeline.compute.canonical_mention`` with ``vocab``.
    """
    from pipeline.compute import canonical_mention

    if messages_fn is None:
        messages_fn = r8_select_messages

    phrases, occs, convs, ids, index = [], [], [], [], {}
    seen_phrases: set[str] = set()
    for t in trace_rows:
        if t["id"] in seen_phrases:
            raise ValueError(f"duplicate phrase id {t['id']}")
        seen_phrases.add(t["id"])
        items = t.get("items") or []
        phrases.append(PhraseRow(t["id"], bool(t.get("parse_ok")), t.get("status"), len(items)))
        for j, it in enumerate(items):
            key = canonical_mention(it["mention"], vocab)
            cands = [entries[c] for c in it["candidates"]]
            conv = messages_fn(key, 1, it.get("unit"), cands, few_shot=few_shot)
            cid = conversation_id(conv)
            if cid not in index:
                index[cid] = len(convs)
                convs.append(conv)
                ids.append(cid)
            occs.append(
                Occurrence(
                    t["id"],
                    j,
                    index[cid],
                    it["mention"],
                    float(it["qty"]),
                    it.get("unit"),
                    key,
                    tuple(it["candidates"]),
                )
            )
    return Workload(phrases, occs, convs, ids)


def _jsonl(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def load_entries() -> tuple[dict[int, object], frozenset[str]]:
    """The local catalog r3 by FDC id, and its vocabulary. Refuses to build a missing catalog."""
    from pipeline import catalog

    if not catalog.CATALOG_PATH.exists():
        raise FileNotFoundError(f"{catalog.CATALOG_PATH} is missing; R8 never rebuilds it")
    return {e.fdc_id: e for e in catalog.load()}, catalog.catalog_words()


# ---- read-only few-shot path. pipeline.prompts._select_example_turns builds a pipeline.retrieve.Retriever,
# whose embedder may download BAAI/bge-small-en-v1.5 and whose document vectors are regenerated and
# written (np.save) when the cached .npy is missing. R8 replicates those turns with a subclass that only
# reads local files, and leaves the shared modules alone. The frozen digest guards the replication.
def _read_only_retriever_cls():
    from pipeline import retrieve

    class ReadOnlyRetriever(retrieve.Retriever):
        def doc_vectors_path(self) -> Path:
            key = hashlib.sha256((retrieve.EMBED_MODEL + "\n".join(self.texts)).encode()).hexdigest()[:12]
            return retrieve.CATALOG_PATH.with_name(f"catalog-emb-{key}.npy")

        @property
        def _doc_vectors(self):
            if "_r8_vecs" not in self.__dict__:
                path = self.doc_vectors_path()
                if not path.exists():
                    raise FileNotFoundError(f"{path} is missing; R8 never regenerates catalog embeddings")
                import numpy as np

                self.__dict__["_r8_vecs"] = np.load(path)
            return self.__dict__["_r8_vecs"]

        @property
        def _embedder(self):
            if "_r8_emb" not in self.__dict__:
                from fastembed import TextEmbedding

                try:  # local files only, whatever HF_HUB_OFFLINE says
                    self.__dict__["_r8_emb"] = TextEmbedding(retrieve.EMBED_MODEL, local_files_only=True)
                except Exception as e:  # noqa: BLE001 - re-raised with the reason R8 stopped
                    raise FileNotFoundError(
                        f"{retrieve.EMBED_MODEL} is not in the local fastembed cache; "
                        f"R8 never downloads it ({e})"
                    ) from e
            return self.__dict__["_r8_emb"]

    return ReadOnlyRetriever


_FEWSHOT_TURNS: tuple[tuple[str, str], ...] | None = None


def r8_fewshot_turns() -> tuple[tuple[str, str], ...]:
    """``pipeline.prompts._select_example_turns``, rebuilt with the read-only retriever (cached)."""
    global _FEWSHOT_TURNS
    if _FEWSHOT_TURNS is None:
        import re

        from pipeline.prompts import LETTERS, MAX_CANDIDATES, SELECT_EXAMPLES, select_question, shown_portions

        load_entries()  # refuse a missing catalog before the retriever would build it
        r = _read_only_retriever_cls()()
        r._doc_vectors  # noqa: B018 - load (or fail) before any query: never regenerated
        r._embedder  # noqa: B018 - local files only: never downloaded
        turns = []
        for mention, qty, unit, ans in SELECT_EXAMPLES:
            cands = [h.entry for h in r.search(mention, MAX_CANDIDATES)]
            if ans.get("none"):
                text = [c.description.lower() for c in cands]
                assert not any("acai" in d and "bowl" in d for d in text)
                reply: dict = {"pick": "none"}
            else:
                if ans["fdc_id"] is None:
                    sour = re.compile(r"(?i)^(cream, )?sour cream")
                    idx = next(i for i, c in enumerate(cands) if sour.match(c.description))
                else:
                    idx = next(i for i, c in enumerate(cands) if c.fdc_id == ans["fdc_id"])
                reply = {"pick": idx + 1, "portion": None}
                if "portion_unit" in ans:
                    shown = shown_portions(cands[idx], mention, unit)
                    j = next(j for j, p in enumerate(shown) if p.unit == ans["portion_unit"])
                    reply["portion"] = LETTERS[j]
                if "grams" in ans:
                    reply["grams"] = ans["grams"]
            turns.append((select_question(mention, qty, unit, cands), json.dumps(reply)))
        _FEWSHOT_TURNS = tuple(turns)
    return _FEWSHOT_TURNS


def r8_select_messages(
    mention: str, qty: float, unit: str | None, cands: list, few_shot: bool = True
) -> list:
    """``pipeline.prompts.select_messages`` with the read-only few-shot turns (zero-shot needs none)."""
    from pipeline.prompts import SELECT_SYSTEM, select_question

    msgs = [{"role": "system", "content": SELECT_SYSTEM}]
    for q, a in r8_fewshot_turns() if few_shot else ():
        msgs += [{"role": "user", "content": q}, {"role": "assistant", "content": a}]
    msgs.append({"role": "user", "content": select_question(mention, qty, unit, cands)})
    return msgs


def check_frozen(wl: Workload, items: Sequence[dict], few_shot: bool = True) -> None:
    """The R8 inputs: 166 phrases matching the reference set's 166 unique ids, 154 occurrences,
    143 unique conversations, 138 scored ids and (few-shot) the frozen digest."""
    trace_ids = [p.id for p in wl.phrases]
    ref_ids = [i["id"] for i in items]
    problems = []
    if len(set(ref_ids)) != len(ref_ids):
        problems.append("duplicate reference ids")
    if len(ref_ids) != R8_EXPECTED["phrases"] or set(ref_ids) != set(trace_ids):
        problems.append(f"reference ids ({len(set(ref_ids))}) differ from trace ids ({len(set(trace_ids))})")
    scored = sum(bool(i.get("kcal_range")) for i in items)
    got = {**wl.counts(), "scored": scored}
    if few_shot:
        got["sha256"] = wl.digest()
    want = {k: R8_EXPECTED[k] for k in got}
    if got != want:
        problems.append(f"{got} != {want}")
    if problems:
        raise AssertionError("R8 inputs differ from the frozen ones: " + "; ".join(problems))


def load_r8_inputs(few_shot: bool = True, trace_path: Path = R8_TRACE) -> tuple[Workload, list[dict]]:
    """The frozen R8 workload and its reference items, checked; offline and read-only."""
    from eval.score import load_items

    entries, vocab = load_entries()
    wl = build_workload(_jsonl(trace_path), entries, vocab, few_shot=few_shot)
    items = load_items(R8_SET, candidates=False)
    check_frozen(wl, items, few_shot)
    return wl, items


def load_r8_workload(few_shot: bool = True, trace_path: Path = R8_TRACE) -> Workload:
    return load_r8_inputs(few_shot, trace_path)[0]


def compare_predictions(preds: Sequence[dict], history: Sequence[dict], missing_replies: int) -> list[str]:
    """Strict comparison with a historical prediction file: the same unique ids, identical rows, and no
    missing reply (an unresolved row that matches history still fails if its reply was missing)."""
    problems = []
    hist_ids = [h.get("id") for h in history]
    pred_ids = [p["id"] for p in preds]
    dup = sorted({i for i in hist_ids if hist_ids.count(i) > 1})
    if dup:
        problems.append(f"duplicate historical ids {dup[:5]}")
    if set(hist_ids) - set(pred_ids):
        problems.append(f"extra historical ids {sorted(set(hist_ids) - set(pred_ids))[:5]}")
    if set(pred_ids) - set(hist_ids):
        problems.append(f"missing historical ids {sorted(set(pred_ids) - set(hist_ids))[:5]}")
    by = {h.get("id"): h for h in history}
    diff = [p["id"] for p in preds if p["id"] in by and p != by[p["id"]]]
    if diff:
        problems.append(f"{len(diff)} rows differ {diff[:5]}")
    if missing_replies:
        problems.append(f"{missing_replies} conversations have no cached reply")
    return problems


# ------------------------------------------------------------------ runner
def _positive_int(x, name: str) -> int:
    if isinstance(x, bool) or not isinstance(x, int) or x < 1:
        raise ValueError(f"{name} must be a positive int, got {x!r}")
    return x


def plan_batches(n: int, batch_size: int) -> list[range]:
    """Consecutive index ranges of size ``batch_size``; the last may be shorter."""
    _positive_int(batch_size, "batch_size")
    if isinstance(n, bool) or not isinstance(n, int) or n < 0:
        raise ValueError(f"n must be a non-negative int, got {n!r}")
    return [range(i, min(i + batch_size, n)) for i in range(0, n, batch_size)]


def percentile(values: Sequence[float], q: float) -> float:
    """Nearest-rank percentile: the smallest value with at least q% of the data at or below it.

    p50 of [1, 2, 3, 4] is 2, p95 of 20 values is the 19th smallest, p100 is the maximum.
    Defined for 0 < q <= 100 and non-empty data; no interpolation.
    """
    if not values:
        raise ValueError("percentile of no values")
    if not 0 < q <= 100:
        raise ValueError("q must be in (0, 100]")
    s = sorted(values)
    return s[max(1, math.ceil(q / 100 * len(s))) - 1]


@dataclass
class Call:
    """One ``chat`` call: ``n`` conversations, timed by the injected clock."""

    first: int  # index of its first conversation
    n: int
    start: float
    end: float
    prompt_tokens: int
    completion_tokens: int

    @property
    def seconds(self) -> float:
        return self.end - self.start


@dataclass
class PassResult:
    label: str
    batch_size: int
    warmup: bool
    calls: list[Call]
    replies: list[dict]  # aligned with the conversations passed in

    @property
    def wall_s(self) -> float:
        """First call start to last call end (includes the runner's own overhead between calls)."""
        return self.calls[-1].end - self.calls[0].start

    def summary(self) -> dict:
        _check_timing(self.calls)
        n = sum(c.n for c in self.calls)
        out_tok = sum(c.completion_tokens for c in self.calls)
        wall = self.wall_s
        s = {
            "label": self.label,
            "batch_size": self.batch_size,
            "warmup": self.warmup,
            "requests": n,
            "calls": len(self.calls),
            "wall_s": wall,
            "requests_per_s": n / wall,
            "prompt_tokens": sum(c.prompt_tokens for c in self.calls),
            "completion_tokens": out_tok,
            "output_tokens_per_s": out_tok / wall,
        }
        if self.batch_size == 1:  # each singleton timed once: a per-request in-process latency
            lat = [c.seconds for c in self.calls]
            s["inprocess_chat_latency_s"] = {
                "p50": percentile(lat, 50),
                "p95": percentile(lat, 95),
                "max": max(lat),
                "n": len(lat),
            }
        return s


def _check_reply(r, i: int, conv_id: str) -> dict:
    """A measured reply: text, non-negative int token counts, and the id of the conversation it answers.

    The id must come from the conversation the chat adapter actually submitted for this reply (or from a
    provider request id mapped back to it); echoing the position's expected id cannot detect a reorder.
    """
    if not isinstance(r, dict) or not isinstance(r.get("text"), str):
        raise ValueError(f"reply {i}: missing text")
    for k in ("prompt_tokens", "completion_tokens"):
        v = r.get(k)
        if isinstance(v, bool) or not isinstance(v, int) or v < 0:
            raise ValueError(f"reply {i}: {k} must be a non-negative int, got {v!r}")
    if "conv_id" not in r:
        raise ValueError(f"reply {i}: no conv_id; measured replies must identify their conversation")
    if r["conv_id"] != conv_id:
        raise ValueError(f"reply {i}: belongs to another conversation (misaligned)")
    return r


def _check_time(t, what: str) -> float:
    if isinstance(t, bool) or not isinstance(t, int | float) or not math.isfinite(t):
        raise ValueError(f"{what}: clock returned a non-finite or non-numeric time {t!r}")
    return float(t)


def _check_timing(calls: Sequence[Call]) -> None:
    """Calls are non-empty, finite, each non-negative, in order without overlap, and span a positive wall."""
    if not calls:
        raise ValueError("no calls in the pass")
    prev_end = None
    for k, c in enumerate(calls):
        _check_time(c.start, f"call {k} start")
        _check_time(c.end, f"call {k} end")
        if c.end < c.start:
            raise ValueError(f"call {k}: clock went backwards")
        if prev_end is not None and c.start < prev_end:
            raise ValueError(f"call {k}: started before the previous call ended (clock regressed)")
        prev_end = c.end
    wall = calls[-1].end - calls[0].start
    if not (math.isfinite(wall) and wall > 0):
        raise ValueError(f"pass wall time must be positive and finite, got {wall!r}")
    if sum(c.seconds for c in calls) > wall * (1 + 1e-9):
        raise ValueError("call durations exceed the pass wall time")


def run_pass(
    convs: Sequence[Conversation],
    chat: ChatFn,
    clock: Clock,
    batch_size: int,
    label: str = "",
    warmup: bool = False,
    conv_ids: Sequence[str] | None = None,
) -> PassResult:
    """Send every conversation once, in order, ``batch_size`` per call. Rejects incomplete, misaligned or
    mistimed output. Expected conversation ids are computed from ``convs`` before any timing; supplied
    ``conv_ids`` must match them exactly."""
    if not convs:
        raise ValueError("empty measured plan: no conversations")
    expected = [conversation_id(c) for c in convs]  # outside the timed region
    if conv_ids is not None and list(conv_ids) != expected:
        raise ValueError("conv_ids do not match the conversations (length or content)")
    plan = plan_batches(len(convs), batch_size)
    calls, replies = [], [None] * len(convs)
    prev_end = None
    for rng in plan:
        batch = [convs[i] for i in rng]
        t0 = _check_time(clock(), f"call at {rng.start} start")
        out = chat(batch)
        t1 = _check_time(clock(), f"call at {rng.start} end")
        if t1 < t0:
            raise ValueError("clock went backwards")
        if prev_end is not None and t0 < prev_end:
            raise ValueError(f"call at {rng.start}: clock regressed across calls")
        prev_end = t1
        if not isinstance(out, list) or len(out) != len(batch):
            raise ValueError(f"call at {rng.start}: {len(batch)} conversations, {len(out or [])} replies")
        for i, r in zip(rng, out, strict=True):
            replies[i] = _check_reply(r, i, expected[i])
        calls.append(
            Call(
                rng.start,
                len(batch),
                t0,
                t1,
                sum(r["prompt_tokens"] for r in out),
                sum(r["completion_tokens"] for r in out),
            )
        )
    if any(r is None for r in replies):
        raise ValueError("incomplete pass")
    _check_timing(calls)  # positive, finite wall before any throughput can be computed
    return PassResult(label or f"bs{batch_size}", batch_size, warmup, calls, replies)


def run_plan(
    convs: Sequence[Conversation],
    chat: ChatFn,
    clock: Clock,
    batch_sizes: Sequence[int] = BATCH_SIZES,
    repeats: int = 1,
    warmup_batch_size: int | None = None,
    conv_ids: Sequence[str] | None = None,
) -> list[PassResult]:
    """Optional warm-up pass, then ``repeats`` measured passes for each batch size, in order.
    The whole plan is validated before any call is made."""
    if not batch_sizes:
        raise ValueError("empty measured plan: no batch sizes")
    for bs in batch_sizes:
        _positive_int(bs, "batch size")
    _positive_int(repeats, "repeats")
    if warmup_batch_size is not None:
        _positive_int(warmup_batch_size, "warmup_batch_size")
    if not convs:
        raise ValueError("empty measured plan: no conversations")
    out = []
    if warmup_batch_size:
        out.append(run_pass(convs, chat, clock, warmup_batch_size, "warmup", True, conv_ids))
    for r in range(repeats):
        for bs in batch_sizes:
            out.append(run_pass(convs, chat, clock, bs, f"bs{bs}-rep{r + 1}", False, conv_ids))
    return out


def summarize(passes: Sequence[PassResult]) -> dict:
    """Per batch size across measured (non-warm-up) passes: throughput median/min/max and latency."""
    by: dict[int, list[dict]] = {}
    for p in passes:
        if not p.warmup:
            by.setdefault(p.batch_size, []).append(p.summary())
    if not by:
        raise ValueError("no measured passes to summarize (warm-ups are excluded)")
    out = {}
    for bs, ss in sorted(by.items()):
        rps = [s["requests_per_s"] for s in ss]
        tps = [s["output_tokens_per_s"] for s in ss]
        row = {
            "passes": len(ss),
            "requests_per_s": {"median": statistics.median(rps), "min": min(rps), "max": max(rps)},
            "output_tokens_per_s": {"median": statistics.median(tps), "min": min(tps), "max": max(tps)},
        }
        if bs == 1:
            row["inprocess_chat_latency_s_by_pass"] = [s["inprocess_chat_latency_s"] for s in ss]
        out[bs] = row
    return out


# ------------------------------------------------------------------ scorer
def compute_occurrence(occ: Occurrence, entries: dict[int, object], text: str | None) -> dict:
    """The post-select step of ``eval.pipeline_run.run`` for one occurrence (frozen logic, pipeline r6.4)."""
    from pipeline.compute import grams_for, household_grams, macros, rule_portion
    from pipeline.prompts import read_select, shown_portions

    cands = [entries[c] for c in occ.candidates]
    it = {"mention": occ.mention, "qty": occ.qty, "unit": occ.unit, "candidates": list(occ.candidates)}
    sel = read_select(text, len(cands)) if text is not None else None
    it["select_ok"] = sel is not None
    it["pick"] = it["portion"] = it["grams"] = None
    if sel is None or sel["pick"] is None:
        it["outcome"] = "unreadable" if sel is None else "none"
        return it
    entry = cands[sel["pick"]]
    pidx = sel["portion"]
    shown = shown_portions(entry, occ.key, occ.unit)
    portion = shown[pidx] if pidx is not None and pidx < len(shown) else None
    portion_by = "model" if portion else None
    grams = grams_for(occ.qty, occ.unit, entry, portion, sel["grams"])
    hh = household_grams(occ.unit, entry)
    if hh is not None:
        portion, portion_by, grams = None, "household", occ.qty * hh
    if grams is None:
        portion = rule_portion(occ.unit, occ.key, entry)
        portion_by = "rule" if portion else None
        grams = grams_for(occ.qty, occ.unit, entry, portion, sel["grams"])
    it.update(
        pick=entry.fdc_id,
        pick_rank=sel["pick"] + 1,
        pick_description=entry.description,
        portion=portion.label if portion else None,
        portion_by=portion_by,
        per_unit_g=sel["grams"],
    )
    if grams is None or grams <= 0:
        it["outcome"] = "no_weight"
        return it
    it.update(grams=round(grams, 1), outcome="ok", **macros(entry, grams))
    return it


def predictions(wl: Workload, items_by_occ: list[dict]) -> list[dict]:
    """Per-phrase prediction rows, as ``eval.pipeline_run.run`` writes them."""
    by_phrase: dict[str, list[dict]] = {}
    for occ, it in zip(wl.occurrences, items_by_occ, strict=True):
        by_phrase.setdefault(occ.phrase_id, []).append(it)
    preds = []
    for ph in wl.phrases:
        got = by_phrase.get(ph.id, [])
        if len(got) != ph.n_items:
            raise ValueError(f"{ph.id}: {len(got)} scored items, expected {ph.n_items}")
        row: dict = {"id": ph.id}
        if not ph.parse_ok:
            row.update(valid=False, error="unreadable parse")
        elif ph.status == "unknown":
            row.update(valid=True, status="unknown")
        elif all(i["outcome"] == "ok" for i in got):
            row.update(valid=True, status="ok")
            for m in ("kcal", "protein", "carbs", "fat"):
                row[m] = round(sum(i[m] for i in got), 1)
        else:
            row.update(valid=True, status="ok", resolved=False)
        preds.append(row)
    return preds


def score_replies(
    wl: Workload,
    replies: Sequence[str | None],
    entries: dict[int, object],
    items: Sequence[dict],
    allow_missing: bool = False,
) -> dict:
    """Score one reply text per unique conversation. Missing replies are rejected unless allowed
    (then they count as unreadable, as the harness does for a failed call)."""
    from eval.score import score_item

    if len(replies) != len(wl.conversations):
        raise ValueError(f"{len(replies)} replies for {len(wl.conversations)} conversations")
    if not allow_missing and any(r is None for r in replies):
        raise ValueError(f"{sum(r is None for r in replies)} conversations have no reply")
    per_occ = [compute_occurrence(o, entries, replies[o.conv]) for o in wl.occurrences]
    preds = predictions(wl, per_occ)
    by_id = {p["id"]: p for p in preds}
    scored = [score_item(i, by_id.get(i["id"])) for i in items if i.get("kcal_range")]
    errs = sorted((s["abs_err"], s["id"]) for s in scored if "abs_err" in s)
    outcomes: dict[str, int] = {}
    for it in per_occ:
        outcomes[it["outcome"]] = outcomes.get(it["outcome"], 0) + 1
    abs_errs = [e for e, _ in errs]
    return {
        "scored": len(scored),
        "in_range": sum(bool(s["in_range"]) for s in scored),
        "numeric_kcal": len(errs),
        "mae": statistics.mean(abs_errs) if abs_errs else None,  # None, never NaN, when nothing is numeric
        "abs_err_p95": percentile(abs_errs, 95) if abs_errs else None,
        "abs_err_max": abs_errs[-1] if abs_errs else None,
        "tail_over_100": sum(e > TAIL_KCAL for e in abs_errs),
        "worst": [(i, round(e, 1)) for e, i in reversed(errs[-5:])],
        "outcomes": outcomes,
        "malformed_occurrences": outcomes.get("unreadable", 0),
        "preds": preds,
        "items": per_occ,
        "scored_rows": scored,
    }


def replay_from_cache(wl: Workload, cache_path: Path) -> list[str | None]:
    """Validation only: the cached reply text per unique conversation (None where absent).
    Reads ``cache_path``; never writes. Not used by the runner."""
    from pipeline.llm import _key

    cache = {}
    for line in cache_path.read_text(encoding="utf-8").splitlines():
        if line.strip():
            row = json.loads(line)
            cache[row["key"]] = row
    return [
        t if isinstance(t := (cache.get(_key(c)) or {}).get("text"), str) else None for c in wl.conversations
    ]


# ------------------------------------------------------------------ CLI
def main(argv: Sequence[str] | None = None) -> int:
    """Offline by construction: the few-shot path reads only local files (no HF_HUB_OFFLINE needed)."""
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("workload", help="rebuild the R8 FS workload and print counts and digest")
    rp = sub.add_parser("replay", help="validate the scorer from a local reply cache (offline)")
    rp.add_argument("--model", required=True, help="cache model name, e.g. gemma-4-e4b or gemma-4-e2b")
    rp.add_argument("--zero-shot", action="store_true")
    rp.add_argument(
        "--compare", help="prediction stem to compare with, e.g. pipeline-r64__vllm-gemma-4-e4b__test"
    )
    args = ap.parse_args(argv)
    few_shot = not getattr(args, "zero_shot", False)
    wl, items = load_r8_inputs(few_shot=few_shot)
    scored = sum(bool(i.get("kcal_range")) for i in items)
    print(json.dumps({**wl.counts(), "scored": scored, "sha256": wl.digest(), "few_shot": few_shot}))
    if args.cmd == "workload":
        return 0
    from pipeline.llm import CACHE_DIR

    cache_path = CACHE_DIR / f"pipeline__vllm__{args.model}.jsonl"
    if not cache_path.exists():
        raise FileNotFoundError(f"{cache_path} is missing")
    entries, _ = load_entries()
    replies = replay_from_cache(wl, cache_path)
    missing = sum(r is None for r in replies)
    res = score_replies(wl, replies, entries, items, allow_missing=True)
    out = {k: v for k, v in res.items() if k not in ("preds", "items", "scored_rows")}
    out["cache_misses"] = missing
    print(json.dumps(out, allow_nan=False))
    if args.compare:
        problems = compare_predictions(res["preds"], _jsonl(PRED_DIR / f"{args.compare}.jsonl"), missing)
        print(json.dumps({"compare": args.compare, "ok": not problems, "problems": problems}))
        return 1 if problems else 0
    return 0


if __name__ == "__main__":
    sys.exit(main())
