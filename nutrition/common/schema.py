"""The v2 nutrition model's output contract, shared by data, eval, training and serving.

Every prediction is stored with ``SCHEMA_VERSION`` and ``PROMPT_VERSION``, so a
result can always be matched to the contract and prompt that produced it. Bump a
version on any change to the fields or the prompt text.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, model_validator

SCHEMA_VERSION = "v2.0"
PROMPT_VERSION = "p1"  # common/prompt.py; bump on any change to the prompt text


class Item(BaseModel):
    """One food in the phrase, with its quantity, weight and macros."""

    food: str = Field(min_length=1, description="FDC-style food name, e.g. 'Egg, whole, raw, fresh'")
    qty: float = Field(gt=0)
    unit: str = Field(min_length=1, description="large, slice, cup, g, oz, ...")
    grams: float = Field(gt=0)
    kcal: float = Field(ge=0)
    protein: float = Field(ge=0)
    carbs: float = Field(ge=0)
    fat: float = Field(ge=0)


class Prediction(BaseModel):
    """Model output. ``status == "unknown"`` means there is nothing to estimate ("lunch")."""

    items: list[Item] = Field(default_factory=list)
    status: Literal["ok", "unknown"]

    @model_validator(mode="after")
    def _items_match_status(self) -> Prediction:
        if self.status == "ok" and not self.items:
            raise ValueError("status 'ok' needs at least one item")
        if self.status == "unknown" and self.items:
            raise ValueError("status 'unknown' must have no items")
        return self

    def totals(self) -> dict[str, float]:
        """The 'direct' read-out: the model's own macros, summed."""
        return {
            m: round(sum(getattr(i, m) for i in self.items), 1) for m in ("kcal", "protein", "carbs", "fat")
        }


def output_json_schema() -> dict:
    """JSON schema for constrained decoding (vLLM structured outputs)."""
    return Prediction.model_json_schema()
