"""Prompts for the two model steps: parse (step 1) and select (step 3). Version ``r2-p2``.

r2-p2 (R2b): the select rule prefers plain entries over FNDDS "NFS" / "NS as to" ones (which average
in added fat or skin), says a count with no unit means one whole item as served, and shows each
candidate's portions with USDA's label, ranked by ``compute.rank_portions`` for the user's unit.

Few-shot examples use foods that appear in no eval set: the ones in common/fewshot.py, plus sour
cream for a portion USDA doesn't list and an acai bowl for "none". Select examples are shown with
the real retriever's candidates, so they look exactly like the questions that follow.
"""

from __future__ import annotations

import json
import re
from functools import lru_cache

from pipeline.catalog import Entry
from pipeline.compute import rank_portions

PROMPT_VERSION = "r2-p2"
MAX_CANDIDATES = 8
MAX_PORTIONS = 6
LETTERS = "abcdefghij"

PARSE_SYSTEM = """You read ONE food log entry from a fitness app and list the foods in it with their amounts.

Reply with JSON only, in exactly this shape:
{"items": [{"mention": str, "qty": number, "unit": str | null}], "status": "ok" | "unknown"}

Rules:
- One item per distinct food. "mention" is the food as the user described it, without the amount
  ("roasted pork tenderloin", "2% milk"). Keep words that change the food (cooked, grilled, diet,
  whole wheat, brand names).
- "qty" is the number the user gave: "a"/"an"/"one" = 1, "half a" = 0.5, "1/4" = 0.25. No number: 1.
- "unit" is the unit or size word the user gave, singular: "g", "oz", "cup", "tbsp", "tsp",
  "slice", "large", "small box", "can", "glass"... null if they gave only a count ("2 kiwis").
- If the entry names no food (a meal name alone like "lunch", a goal, "skipped breakfast"),
  reply {"items": [], "status": "unknown"}.
"""

SELECT_SYSTEM = """You match ONE food a user logged to a USDA food and a portion.

You get the user's food, its quantity and unit, and numbered USDA candidates with their portions.
Reply with JSON only, one of:
{"pick": <candidate number>, "portion": <portion letter>}
{"pick": <candidate number>, "portion": null}
{"pick": <candidate number>, "portion": null, "grams": <grams of ONE unit>}
{"pick": "none"}

Rules:
- Pick the candidate that is the same food as described. If the user gave no details, prefer the
  plainest matching entry: raw, or cooked with no added fat ("no added fat", "dry heat", "boiled",
  "without salt"), meat without skin, unsweetened and unflavored. Avoid entries marked "NFS" or
  "NS as to ..." when a plainer entry for the same food is listed: they average in added fat, skin
  or sauce. Take a flavored, fried, branded or mixed entry only when the user said so.
- If the unit is a weight or volume (g, oz, lb, cup, tbsp, tsp, ml), set "portion": null; the
  amount is computed from it.
- Otherwise choose the portion that matches ONE of the user's unit or, with no unit, one of the
  food itself as it is usually eaten or sold: one egg, one banana, one whole roll, one container,
  one frozen meal. Portions are listed most likely first.
- If none of the portions fits the unit, or with no unit only a piece of the whole item is listed
  (one piece of a sushi roll), set "portion": null and estimate "grams" for ONE unit.
- If no candidate is the food the user logged, reply {"pick": "none"}.
"""

# (entry, [(mention, qty, unit)]) ; empty list = unknown
PARSE_EXAMPLES = [
    ("2 kiwis", [("kiwis", 2, None)]),
    ("a tablespoon of maple syrup", [("maple syrup", 1, "tbsp")]),
    (
        "6 oz roasted pork tenderloin and a cup of green beans",
        [("roasted pork tenderloin", 6, "oz"), ("green beans", 1, "cup")],
    ),
    ("a dollop of sour cream", [("sour cream", 1, "dollop")]),
    ("dinner at my parents' place", []),
]

# (mention, qty, unit, answer): the answer names the food by FDC id so it survives catalog changes.
SELECT_EXAMPLES = [
    ("kiwis", 2, None, {"fdc_id": 2709239, "portion_unit": "fruit"}),
    ("maple syrup", 1, "tbsp", {"fdc_id": 169661}),
    ("roasted pork tenderloin", 6, "oz", {"fdc_id": 168250}),
    ("sour cream", 1, "dollop", {"fdc_id": None, "grams": 30}),  # fdc_id None: first plain sour cream
    ("acai bowl", 1, None, {"none": True}),
]


def parse_messages(entry: str) -> list[dict]:
    msgs = [{"role": "system", "content": PARSE_SYSTEM}]
    for text, items in PARSE_EXAMPLES:
        answer = {
            "items": [{"mention": m, "qty": q, "unit": u} for m, q, u in items],
            "status": "ok" if items else "unknown",
        }
        msgs += [
            {"role": "user", "content": f"Log entry: {text}"},
            {"role": "assistant", "content": json.dumps(answer)},
        ]
    msgs.append({"role": "user", "content": f"Log entry: {entry}"})
    return msgs


def shown_portions(e: Entry, mention: str, unit: str | None) -> list:
    """The portions the selector sees for ``e``, in letter order."""
    return rank_portions(e, unit, mention)[:MAX_PORTIONS]


def _portion_text(p) -> str:
    label = re.sub(r"\s+", " ", p.label).strip()
    return f"{label} = {p.grams:g} g" if label.startswith("1 ") else f"1 {p.unit} = {p.grams:g} g"


def show_candidates(cands: list[Entry], mention: str = "", unit: str | None = None) -> str:
    lines = []
    for i, e in enumerate(cands[:MAX_CANDIDATES], 1):
        ps = "; ".join(
            f"{LETTERS[j]}) {_portion_text(p)}" for j, p in enumerate(shown_portions(e, mention, unit))
        )
        lines.append(
            f"{i}. {e.description}" + (f"\n   portions: {ps}" if ps else "\n   portions: none listed")
        )
    return "\n".join(lines)


def select_question(mention: str, qty: float, unit: str | None, cands: list[Entry]) -> str:
    return (
        f"User's food: {mention}\nQuantity: {qty:g}\nUnit: {unit or 'none (a count)'}\n\n"
        f"Candidates:\n{show_candidates(cands, mention, unit)}"
    )


@lru_cache(maxsize=1)
def _select_example_turns(retriever=None) -> tuple[tuple[str, str], ...]:
    if retriever is None:
        from pipeline.retrieve import Retriever

        retriever = Retriever()
    turns = []
    for mention, qty, unit, ans in SELECT_EXAMPLES:
        cands = [h.entry for h in retriever.search(mention, MAX_CANDIDATES)]
        if ans.get("none"):
            assert not any("acai" in c.description.lower() and "bowl" in c.description.lower() for c in cands)
            reply: dict = {"pick": "none"}
        else:
            if ans["fdc_id"] is None:
                idx = next(
                    i for i, c in enumerate(cands) if re.match(r"(?i)^(cream, )?sour cream", c.description)
                )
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
    return tuple(turns)


def select_messages(
    mention: str,
    qty: float,
    unit: str | None,
    cands: list[Entry],
    few_shot: bool = True,
    retriever=None,
) -> list[dict]:
    """The select conversation. ``few_shot=False`` is the zero-shot form the selector LoRA is
    trained on (data/make_selector.py): the system prompt and the one question. ``retriever`` reuses
    the caller's catalog when building few-shot examples; omitted callers keep the default path."""
    msgs = [{"role": "system", "content": SELECT_SYSTEM}]
    if few_shot:
        examples = _select_example_turns(retriever) if retriever is not None else _select_example_turns()
    else:
        examples = ()
    for q, a in examples:
        msgs += [{"role": "user", "content": q}, {"role": "assistant", "content": a}]
    msgs.append({"role": "user", "content": select_question(mention, qty, unit, cands)})
    return msgs


def _json(text: str) -> dict | None:
    t = text.strip()
    if t.startswith("```"):
        t = t.strip("`")
    start, end = t.find("{"), t.rfind("}")
    if start < 0 or end < start:
        return None
    try:
        out = json.loads(t[start : end + 1])
    except json.JSONDecodeError:
        return None
    return out if isinstance(out, dict) else None


def read_parse(text: str) -> dict | None:
    """{"status", "items": [{"mention", "qty", "unit"}]} or None if the reply is unusable."""
    d = _json(text)
    if d is None or d.get("status") not in ("ok", "unknown") or not isinstance(d.get("items"), list):
        return None
    items = []
    for it in d["items"]:
        if not isinstance(it, dict) or not str(it.get("mention") or "").strip():
            return None
        try:
            qty = float(it.get("qty") if it.get("qty") is not None else 1)
        except (TypeError, ValueError):
            return None
        unit = it.get("unit")
        items.append({"mention": str(it["mention"]).strip(), "qty": qty, "unit": str(unit) if unit else None})
    if (d["status"] == "ok") != bool(items):
        return None
    return {"status": d["status"], "items": items}


def read_select(text: str, n_cands: int) -> dict | None:
    """{"pick": index (0-based) | None for none, "portion": index | None, "grams": float | None}."""
    d = _json(text)
    if d is None or "pick" not in d:
        return None
    if d["pick"] in ("none", None):
        return {"pick": None, "portion": None, "grams": None}
    try:
        pick = int(d["pick"]) - 1
    except (TypeError, ValueError):
        return None
    if not 0 <= pick < n_cands:
        return None
    portion = d.get("portion")
    pidx = LETTERS.index(portion) if isinstance(portion, str) and portion in LETTERS[:MAX_PORTIONS] else None
    try:
        grams = float(d["grams"]) if d.get("grams") is not None else None
    except (TypeError, ValueError):
        grams = None
    return {"pick": pick, "portion": pidx, "grams": grams}
