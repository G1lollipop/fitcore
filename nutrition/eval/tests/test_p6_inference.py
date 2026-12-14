from __future__ import annotations

import json
from dataclasses import dataclass

import pytest

from data.foods import Portion
from pipeline.catalog import Entry
from pipeline.inference import MAX_ITEMS, predict


@dataclass
class Hit:
    entry: Entry


class MemoryRetriever:
    def __init__(self, entries: list[Entry]):
        self.entries = entries

    def search(self, mention: str, k: int = 8) -> list[Hit]:
        words = set(mention.lower().split())
        ranked = sorted(
            self.entries,
            key=lambda entry: sum(word in f"{entry.description} {entry.name}".lower() for word in words),
            reverse=True,
        )
        return [Hit(entry) for entry in ranked[:k]]


class ScriptedLLM:
    def __init__(self, *batches: list[str | None]):
        self.batches = list(batches)
        self.conversations: list[list[list[dict]]] = []

    def batch(self, conversations: list[list[dict]]) -> list[str | None]:
        self.conversations.append(conversations)
        replies = self.batches.pop(0)
        assert len(replies) == len(conversations)
        return replies


def _entry(
    fdc_id: int,
    description: str,
    name: str,
    kcal: float,
    protein: float,
    carbs: float,
    fat: float,
    *portions: Portion,
) -> Entry:
    return Entry(
        fdc_id=fdc_id,
        source="memory",
        description=description,
        name=name,
        kcal=kcal,
        protein=protein,
        carbs=carbs,
        fat=fat,
        portions=list(portions),
    )


def _reply(status: str, items: list[dict]) -> str:
    return json.dumps({"status": status, "items": items})


@pytest.fixture(autouse=True)
def _offline_few_shot(monkeypatch: pytest.MonkeyPatch) -> None:
    # Preserve the R6.4 few-shot conversation shape without loading the real catalog or eval data.
    monkeypatch.setattr(
        "pipeline.prompts._select_example_turns",
        lambda *_args: (("Prior safe example", '{"pick":1,"portion":"a"}'),),
    )


def test_few_shot_examples_reuse_injected_retriever_and_keep_default_call(monkeypatch) -> None:
    import pipeline.prompts as prompts

    apple = _entry(
        1,
        "Apple, raw",
        "apple",
        52,
        0.3,
        13.8,
        0.2,
        Portion("1 medium", 182, "medium", "size"),
    )
    retriever = MemoryRetriever([apple])
    calls = []

    def examples(*args):
        calls.append(args)
        return (("safe example", '{"pick":1,"portion":"a"}'),)

    monkeypatch.setattr(prompts, "_select_example_turns", examples)

    prompts.select_messages("apple", 1, None, [apple], retriever=retriever)
    prompts.select_messages("apple", 1, None, [apple])

    assert calls == [(retriever,), ()]


def test_compound_meal_uses_r64_selection_and_quantity_computation() -> None:
    apple = _entry(
        1,
        "Apple, raw",
        "apple",
        52,
        0.3,
        13.8,
        0.2,
        Portion("1 medium", 182, "medium", "size"),
    )
    oats = _entry(
        2,
        "Oats, rolled, dry",
        "rolled oats",
        379,
        13.15,
        67.7,
        6.52,
        Portion("1 cup", 81, "cup", "measure"),
    )
    retriever = MemoryRetriever([apple, oats])
    llm = ScriptedLLM(
        [
            _reply(
                "ok",
                [
                    {"mention": "apples", "qty": 2, "unit": None},
                    {"mention": "rolled oats", "qty": 1, "unit": "cup"},
                ],
            )
        ],
        ['{"pick":1,"portion":"a"}', '{"pick":1,"portion":"a"}'],
    )

    result = predict("two apples and a cup of rolled oats", llm, retriever)

    assert result == {"status": "ok", "calories": 496.3, "protein": 11.8, "carbs": 105.0, "fat": 6.0}
    assert [len(batch) for batch in llm.conversations] == [1, 2]
    assert "Prior safe example" in llm.conversations[1][0][1]["content"]
    assert "Quantity: 1" in llm.conversations[1][0][-1]["content"]


def test_r64_standard_drink_count_is_applied_deterministically() -> None:
    beer = _entry(
        3,
        "Beer, regular",
        "beer",
        43,
        0.5,
        3.6,
        0,
        Portion("1 fl oz", 29.57, "fl oz", "measure"),
    )
    llm = ScriptedLLM(
        [_reply("ok", [{"mention": "beers", "qty": 2, "unit": None}])],
        ['{"pick":1,"portion":"a"}'],
    )

    result = predict("two beers", llm, MemoryRetriever([beer]))

    assert result["status"] == "ok"
    assert result["calories"] == 305.2


@pytest.mark.parametrize(
    "reply",
    [
        _reply("unknown", []),
        _reply("ok", [{"mention": "apples", "qty": 0, "unit": None}]),
        _reply("ok", [{"mention": "apples", "qty": -1, "unit": None}]),
        _reply("ok", [{"mention": "apples", "qty": float("nan"), "unit": None}]),
        _reply("ok", [{"mention": "apples", "qty": True, "unit": None}]),
        _reply("ok", [{"mention": "apples", "qty": 10**400, "unit": None}]),
        _reply("ok", [{"mention": "apples", "qty": 101, "unit": None}]),
        _reply("ok", [{"mention": "apples", "qty": 1, "unit": None}] * (MAX_ITEMS + 1)),
    ],
)
def test_invalid_or_unknown_parse_returns_unknown_without_selecting(reply: str) -> None:
    apple = _entry(
        1,
        "Apple, raw",
        "apple",
        52,
        0.3,
        13.8,
        0.2,
        Portion("1 medium", 182, "medium", "size"),
    )
    llm = ScriptedLLM([reply])

    assert predict("input", llm, MemoryRetriever([apple])) == {"status": "unknown"}
    assert len(llm.conversations) == 1


@pytest.mark.parametrize(
    "selection",
    [
        '{"pick":2,"portion":"a"}',
        '{"pick":"none"}',
        '{"pick":true,"portion":"a"}',
        '{"pick":1.5,"portion":"a"}',
        '{"pick":1,"portion":null,"grams":true}',
        '{"pick":1,"portion":null,"grams":-1}',
        '{"pick":1,"portion":null,"grams":' + str(10**400) + '}',
    ],
)
def test_invalid_or_unresolved_selection_never_returns_partial_or_zero(selection: str) -> None:
    apple = _entry(
        1,
        "Apple, raw",
        "apple",
        52,
        0.3,
        13.8,
        0.2,
        Portion("1 medium", 182, "medium", "size"),
    )
    llm = ScriptedLLM(
        [_reply("ok", [{"mention": "apple", "qty": 1, "unit": None}])],
        [selection],
    )

    assert predict("apple", llm, MemoryRetriever([apple])) == {"status": "unknown"}


def test_service_exceptions_propagate_for_http_error_handling() -> None:
    class FailedLLM:
        def batch(self, _conversations):
            raise RuntimeError("provider unavailable")

    with pytest.raises(RuntimeError, match="provider unavailable"):
        predict("apple", FailedLLM(), MemoryRetriever([]))


def test_blank_meal_and_unweighable_food_return_unknown() -> None:
    apple = _entry(1, "Apple", "apple", 52, 0.3, 13.8, 0.2)
    assert predict("  ", ScriptedLLM(), MemoryRetriever([apple])) == {"status": "unknown"}

    llm = ScriptedLLM(
        [_reply("ok", [{"mention": "apple", "qty": 1, "unit": None}])],
        ['{"pick":1,"portion":null}'],
    )
    assert predict("apple", llm, MemoryRetriever([apple])) == {"status": "unknown"}


def test_invalid_catalog_macro_is_unknown_not_fabricated() -> None:
    bad_apple = _entry(
        1,
        "Apple, raw",
        "apple",
        -1,
        0.3,
        13.8,
        0.2,
        Portion("1 medium", 182, "medium", "size"),
    )
    llm = ScriptedLLM(
        [_reply("ok", [{"mention": "apple", "qty": 1, "unit": None}])],
        ['{"pick":1,"portion":"a"}'],
    )
    assert predict("apple", llm, MemoryRetriever([bad_apple])) == {"status": "unknown"}
