"""Local production inference using the R6.4 retrieve, select, and compute pipeline.

The evaluation runner and production entry point share candidate ranking and the deterministic
post-selection calculation here. This module has no dependency on ``eval`` or evaluation data.
"""

from __future__ import annotations

import math
import re
from typing import Any
from weakref import WeakKeyDictionary

from pipeline.catalog import Entry, catalog_words
from pipeline.compute import canonical_mention, grams_for, household_grams, macros, rule_portion, weighable
from pipeline.prompts import (
    MAX_CANDIDATES,
    parse_messages,
    read_parse,
    read_select,
    select_messages,
    shown_portions,
)
from pipeline.prompts import _json as prompt_json

MAX_ITEMS = 12
MAX_QUANTITY = 100_000.0
MAX_UNITLESS_QUANTITY = 100.0
MAX_ITEM_GRAMS = 100_000.0
MAX_TOTAL_GRAMS = 100_000.0
MAX_MENTION_LENGTH = 256
MAX_UNIT_LENGTH = 64
MACRO_FIELDS = ("kcal", "protein", "carbs", "fat")
_VOCABULARY_CACHE: WeakKeyDictionary = WeakKeyDictionary()


def vocabulary_for(retriever) -> frozenset[str]:
    """Build canonicalization vocabulary from this retriever's own catalog when available."""
    try:
        cached = _VOCABULARY_CACHE.get(retriever)
    except TypeError:  # Some small test doubles deliberately disable hashing.
        cached = None
    if cached is not None:
        return cached
    entries = getattr(retriever, "entries", None)
    if entries is None:
        return catalog_words()
    text = " ".join(f"{e.description} {e.name}" for e in entries)
    vocab = frozenset(re.findall(r"[a-z0-9%]+", text.lower()))
    try:
        _VOCABULARY_CACHE[retriever] = vocab
    except TypeError:
        pass
    return vocab


def candidates_for(
    mention: str,
    unit: str | None,
    retriever,
    vocab: frozenset[str] | None = None,
) -> tuple[str, list[Entry]]:
    """Return R6.4's canonical mention and top weighable candidates for one food."""
    key = canonical_mention(mention, vocabulary_for(retriever) if vocab is None else vocab)
    deep = [hit.entry for hit in retriever.search(key, 3 * MAX_CANDIDATES)]
    cands = [entry for entry in deep if weighable(entry, unit)][:MAX_CANDIDATES]
    return key, cands or deep[:MAX_CANDIDATES]


def compute_selected_item(
    item: dict,
    key: str,
    candidates: list[Entry],
    selection: dict,
    *,
    rules: bool = False,
) -> dict:
    """Apply the R6.4 portion, household-serving, fallback, and macro calculation to one pick."""
    entry = candidates[selection["pick"]]
    portion_index = selection["portion"]
    if rules:
        portion = entry.portions[portion_index] if portion_index is not None else None
    else:
        shown = shown_portions(entry, key, item["unit"])
        portion = shown[portion_index] if portion_index is not None and portion_index < len(shown) else None
    portion_by = "model" if portion else None
    grams = grams_for(item["qty"], item["unit"], entry, portion, selection["grams"])
    household = household_grams(item["unit"], entry)
    if household is not None:
        portion, portion_by, grams = None, "household", item["qty"] * household
    if grams is None:
        portion = rule_portion(item["unit"], key, entry)
        portion_by = "rule" if portion else None
        grams = grams_for(item["qty"], item["unit"], entry, portion, selection["grams"])

    result = {
        "pick": entry.fdc_id,
        "pick_rank": selection["pick"] + 1,
        "pick_description": entry.description,
        "portion": portion.label if portion else None,
        "portion_by": portion_by,
        "per_unit_g": selection["grams"],
    }
    if grams is None or grams <= 0:
        result["outcome"] = "no_weight"
        return result
    result.update(grams=round(grams, 1), outcome="ok", **macros(entry, grams))
    return result


def resolved_totals(items: list[dict]) -> dict[str, float] | None:
    """Sum already-rounded item macros, matching the R6.4 evaluation row calculation."""
    if not all(item.get("outcome") == "ok" for item in items):
        return None
    return {field: round(sum(item[field] for item in items), 1) for field in MACRO_FIELDS}


def _valid_parse(parsed: dict | None) -> bool:
    if parsed is None or parsed.get("status") != "ok":
        return False
    items = parsed.get("items")
    if not isinstance(items, list) or not 1 <= len(items) <= MAX_ITEMS:
        return False
    for item in items:
        if not isinstance(item, dict):
            return False
        mention = item.get("mention")
        unit = item.get("unit")
        qty = item.get("qty")
        if not isinstance(mention, str) or not mention.strip() or len(mention) > MAX_MENTION_LENGTH:
            return False
        if unit is not None and (not isinstance(unit, str) or len(unit) > MAX_UNIT_LENGTH):
            return False
        if not isinstance(qty, (int, float)) or isinstance(qty, bool) or not math.isfinite(qty) or qty <= 0:
            return False
        if qty > MAX_QUANTITY or (unit is None and qty > MAX_UNITLESS_QUANTITY):
            return False
    return True


def _valid_parse_shape(reply: str) -> bool:
    """Reject JSON types that ``read_parse`` would otherwise coerce into valid values."""
    decoded = prompt_json(reply)
    if decoded is None or not isinstance(decoded.get("items"), list):
        return False
    for item in decoded["items"]:
        if not isinstance(item, dict) or not isinstance(item.get("mention"), str):
            return False
        qty = item.get("qty")
        if qty is not None and (not isinstance(qty, (int, float)) or isinstance(qty, bool)):
            return False
        unit = item.get("unit")
        if unit is not None and not isinstance(unit, str):
            return False
    return True


def _read_valid_selection(reply: str, candidate_count: int) -> dict | None:
    decoded = prompt_json(reply)
    if decoded is None:
        return None
    pick, grams = decoded.get("pick"), decoded.get("grams")
    if isinstance(pick, bool) or isinstance(grams, bool):
        return None
    if isinstance(pick, float) and (not math.isfinite(pick) or not pick.is_integer()):
        return None
    try:
        return read_select(reply, candidate_count)
    except (OverflowError, TypeError, ValueError):
        return None


def _valid_entry(entry: Entry) -> bool:
    try:
        if not isinstance(entry.description, str) or not isinstance(entry.name, str):
            return False
        for field in MACRO_FIELDS:
            value = getattr(entry, field)
            if not isinstance(value, (int, float)) or isinstance(value, bool):
                return False
            if not math.isfinite(value) or value < 0:
                return False
        for portion in entry.portions:
            if not isinstance(portion.label, str) or not isinstance(portion.unit, str):
                return False
            grams = portion.grams
            if not isinstance(grams, (int, float)) or isinstance(grams, bool):
                return False
            if not math.isfinite(grams) or grams <= 0:
                return False
        return True
    except (AttributeError, OverflowError, TypeError, ValueError):
        return False


def predict(meal: str, llm, retriever) -> dict[str, Any]:
    """Predict calories and macros from one meal; return ``unknown`` unless every item resolves.

    The LLM must expose ``batch(list[conversation]) -> list[str | None]``. Invalid model output,
    unusable catalog values, unresolved foods, and partial computations all fail closed without
    returning fabricated zeroes or writing/logging the meal text.
    """
    unknown = {"status": "unknown"}
    if not isinstance(meal, str) or not meal.strip():
        return unknown

    parse_replies = llm.batch([parse_messages(meal)])
    if (
        not isinstance(parse_replies, list)
        or len(parse_replies) != 1
        or not isinstance(parse_replies[0], str)
    ):
        return unknown
    if not _valid_parse_shape(parse_replies[0]):
        return unknown
    try:
        parsed = read_parse(parse_replies[0])
    except (OverflowError, TypeError, ValueError):
        return unknown
    if parsed is None:
        return unknown
    if parsed["status"] == "unknown":
        return unknown
    if not _valid_parse(parsed):
        return unknown

    vocab = vocabulary_for(retriever)
    queue = []
    for item in parsed["items"]:
        key, candidates = candidates_for(item["mention"], item["unit"], retriever, vocab)
        if not candidates:
            return unknown
        queue.append({**item, "_key": key, "_candidates": candidates})
    conversations = [
        select_messages(
            item["_key"],
            1,
            item["unit"],
            item["_candidates"],
            few_shot=True,
            retriever=retriever,
        )
        for item in queue
    ]
    select_replies = llm.batch(conversations)
    if not isinstance(select_replies, list) or len(select_replies) != len(queue):
        return unknown

    computed = []
    total_grams = 0.0
    for item, reply in zip(queue, select_replies, strict=True):
        if not isinstance(reply, str):
            return unknown
        selection = _read_valid_selection(reply, len(item["_candidates"]))
        if selection is None or selection["pick"] is None:
            return unknown
        per_unit_g = selection.get("grams")
        if per_unit_g is not None and (
            not math.isfinite(per_unit_g) or per_unit_g <= 0 or per_unit_g > MAX_ITEM_GRAMS
        ):
            return unknown
        entry = item["_candidates"][selection["pick"]]
        if not _valid_entry(entry):
            return unknown
        resolved = compute_selected_item(item, item["_key"], item["_candidates"], selection)
        grams = resolved.get("grams")
        if resolved.get("outcome") != "ok" or not isinstance(grams, (int, float)):
            return unknown
        if not math.isfinite(grams) or grams <= 0 or grams > MAX_ITEM_GRAMS:
            return unknown
        if not all(math.isfinite(resolved[field]) and resolved[field] >= 0 for field in MACRO_FIELDS):
            return unknown
        total_grams += grams
        if total_grams > MAX_TOTAL_GRAMS:
            return unknown
        computed.append(resolved)

    totals = resolved_totals(computed)
    if totals is None or not all(math.isfinite(value) and value >= 0 for value in totals.values()):
        return unknown
    return {
        "status": "ok",
        "calories": totals["kcal"],
        "protein": totals["protein"],
        "carbs": totals["carbs"],
        "fat": totals["fat"],
    }
