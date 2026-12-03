"""One combined, cached view of the FDC foods and portions, plus keyword search.

Used to draft eval references and, later, by the grounded read-out's matcher.

    python -m common.lookup "egg whole raw"          # search descriptions
    python -m common.lookup --id 171287              # one food with its portions
"""

from __future__ import annotations

import argparse
import re
from functools import lru_cache

import pandas as pd

from common.fdc import SOURCES, load_foods, load_portions

# Preference when the same food exists in several releases: SR Legacy has the most
# household portions, FNDDS covers mixed dishes, Foundation is newest but sparse.
SOURCE_ORDER = ["sr_legacy", "survey_fndds", "foundation"]


@lru_cache(maxsize=1)
def foods() -> pd.DataFrame:
    return pd.concat([load_foods(s) for s in SOURCES], ignore_index=True)


@lru_cache(maxsize=1)
def portions() -> pd.DataFrame:
    return pd.concat([load_portions(s) for s in SOURCES], ignore_index=True)


def food(fdc_id: int) -> pd.Series:
    rows = foods()[foods()["fdc_id"] == fdc_id]
    if rows.empty:
        raise KeyError(f"no food with fdc_id {fdc_id}")
    return rows.iloc[0]


def portions_of(fdc_id: int) -> pd.DataFrame:
    return portions()[portions()["fdc_id"] == fdc_id]


def search(query: str, limit: int = 12) -> pd.DataFrame:
    """Foods whose description contains every word of ``query`` (case-insensitive), shortest first."""
    words = [w for w in re.split(r"\s+", query.lower()) if w]
    df = foods()
    mask = pd.Series(True, index=df.index)
    for w in words:
        mask &= df["description"].str.lower().str.contains(re.escape(w))
    hits = df[mask].copy()
    hits["_order"] = hits["source"].map({s: i for i, s in enumerate(SOURCE_ORDER)})
    hits["_len"] = hits["description"].str.len()
    return hits.sort_values(["_len", "_order"]).drop(columns=["_order", "_len"]).head(limit)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("query", nargs="*")
    parser.add_argument("--id", type=int, action="append", default=[])
    parser.add_argument("--limit", type=int, default=8)
    args = parser.parse_args()
    pd.set_option("display.width", 200)
    pd.set_option("display.max_colwidth", 80)
    for fdc_id in args.id:
        f = food(fdc_id)
        print(
            f"{fdc_id} [{f['source']}] {f['description']} | per 100 g: "
            f"{f['kcal']:g} kcal, P {f['protein']:g}, C {f['carbs']:g}, F {f['fat']:g}"
        )
        for _, p in portions_of(fdc_id).iterrows():
            print(f"    {p['portion']} = {p['gram_weight']:g} g")
    if args.query:
        for q in " ".join(args.query).split(";"):
            print(f"--- {q.strip()}")
            hits = search(q.strip(), args.limit)
            for _, h in hits.iterrows():
                print(f"  {h['fdc_id']:>8} {h['source'][:6]:6} {h['kcal']:6.0f}  {h['description']}")


if __name__ == "__main__":
    main()
