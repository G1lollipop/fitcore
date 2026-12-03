"""Load USDA FoodData Central releases into two tidy tables.

``load_foods`` returns one row per food with macros per 100 g; ``load_portions``
returns household portions ("1 large" = 50 g) for those foods. Both tables keep
the FDC id and the release they came from, so every computed label can be
traced back to a row in a pinned release (see data/fdc_sources.json).

Quirks handled here, found by inspecting the 2026-12-03 downloads:

- The Foundation release also ships its sample, sub-sample and acquisition
  records; only ``data_type == "foundation_food"`` rows are foods.
- Foundation foods often lack nutrient 1008 (Energy). Energy falls back to the
  Atwater Specific (2048), then Atwater General (2047) value.
- The FNDDS (survey) release stores the legacy nutrient *number* (208, 203,
  204, 205) in ``food_nutrient.nutrient_id``, not the nutrient id.
- FNDDS portions put the whole text in ``portion_description`` ("1 large");
  SR Legacy puts it in ``amount`` + ``modifier``; Foundation in
  ``amount`` + measure unit + ``modifier``. "Quantity not specified" rows and
  zero gram weights are dropped.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import pandas as pd

RAW_DIR = Path(__file__).resolve().parents[1] / "data" / "raw"

# Nutrient ids (and the legacy numbers FNDDS uses instead).
ENERGY, ENERGY_ATWATER_SPECIFIC, ENERGY_ATWATER_GENERAL = 1008, 2048, 2047
PROTEIN, FAT, CARBS = 1003, 1004, 1005
LEGACY_NUMBERS = {208: ENERGY, 203: PROTEIN, 204: FAT, 205: CARBS}

MACROS = ["kcal", "protein", "carbs", "fat"]


@dataclass(frozen=True)
class Source:
    name: str  # folder under data/raw/
    data_type: str  # food.csv data_type of real foods
    legacy_nutrient_numbers: bool = False


SOURCES = {
    "foundation": Source("foundation", "foundation_food"),
    "sr_legacy": Source("sr_legacy", "sr_legacy_food"),
    "survey_fndds": Source("survey_fndds", "survey_fndds_food", legacy_nutrient_numbers=True),
}


def _read(source: Source, table: str, raw_dir: Path, **kwargs) -> pd.DataFrame:
    return pd.read_csv(raw_dir / source.name / f"{table}.csv", low_memory=False, **kwargs)


def _foods_of(source: Source, raw_dir: Path) -> pd.DataFrame:
    food = _read(source, "food", raw_dir, usecols=["fdc_id", "data_type", "description", "food_category_id"])
    return food[food["data_type"] == source.data_type].drop(columns="data_type")


def load_foods(source_name: str, raw_dir: Path = RAW_DIR) -> pd.DataFrame:
    """One row per food: fdc_id, source, description, food_category_id, kcal/protein/carbs/fat per 100 g.

    Foods without all four values are dropped; a label can't be computed for them.
    """
    source = SOURCES[source_name]
    foods = _foods_of(source, raw_dir)
    fn = _read(source, "food_nutrient", raw_dir, usecols=["fdc_id", "nutrient_id", "amount"])
    if source.legacy_nutrient_numbers:
        fn["nutrient_id"] = fn["nutrient_id"].map(LEGACY_NUMBERS)
    wanted = {ENERGY, ENERGY_ATWATER_SPECIFIC, ENERGY_ATWATER_GENERAL, PROTEIN, FAT, CARBS}
    fn = fn[fn["nutrient_id"].isin(wanted) & fn["fdc_id"].isin(foods["fdc_id"])]
    wide = fn.pivot_table(index="fdc_id", columns="nutrient_id", values="amount", aggfunc="first")
    wide = wide.reindex(columns=sorted(wanted))

    out = pd.DataFrame(index=wide.index)
    out["kcal"] = wide[ENERGY].fillna(wide[ENERGY_ATWATER_SPECIFIC]).fillna(wide[ENERGY_ATWATER_GENERAL])
    out["protein"] = wide[PROTEIN]
    out["carbs"] = wide[CARBS]
    out["fat"] = wide[FAT]
    out = out.dropna(subset=MACROS).reset_index()

    merged = foods.merge(out, on="fdc_id", how="inner")
    merged.insert(1, "source", source_name)
    return merged.reset_index(drop=True)


def _portion_text(row: pd.Series) -> str:
    desc = row.get("portion_description")
    if isinstance(desc, str) and desc.strip():
        return desc.strip()
    parts = []
    amount = row.get("amount")
    if pd.notna(amount):
        parts.append(f"{amount:g}")
    unit = row.get("unit_name")
    if isinstance(unit, str) and unit != "undetermined":
        parts.append(unit)
    modifier = row.get("modifier")
    if isinstance(modifier, str) and modifier.strip() and not modifier.strip().isdigit():
        parts.append(modifier.strip())
    return " ".join(parts)


def load_portions(source_name: str, raw_dir: Path = RAW_DIR) -> pd.DataFrame:
    """Household portions: fdc_id, source, portion (text), gram_weight. Unusable rows are dropped."""
    source = SOURCES[source_name]
    foods = _foods_of(source, raw_dir)
    fp = _read(source, "food_portion", raw_dir)
    fp = fp[fp["fdc_id"].isin(foods["fdc_id"])]
    units = _read(source, "measure_unit", raw_dir).rename(
        columns={"id": "measure_unit_id", "name": "unit_name"}
    )
    fp = fp.merge(units, on="measure_unit_id", how="left")
    fp["portion"] = fp.apply(_portion_text, axis=1)
    fp = fp[(fp["gram_weight"] > 0) & (fp["portion"] != "")]
    fp = fp[~fp["portion"].str.contains("quantity not specified", case=False)]
    out = fp[["fdc_id", "portion", "gram_weight"]].copy()
    out.insert(1, "source", source_name)
    return out.reset_index(drop=True)


def per_gram(food: pd.Series) -> dict[str, float]:
    """Macros per gram for one row of ``load_foods``."""
    return {m: float(food[m]) / 100.0 for m in MACROS}


def label_for(food: pd.Series, grams: float) -> dict[str, float]:
    """Computed label for ``grams`` of a food: the only way labels are made in v2."""
    if grams <= 0:
        raise ValueError("grams must be positive")
    return {m: round(v * grams, 1) for m, v in per_gram(food).items()}
