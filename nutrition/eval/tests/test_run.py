import json

import pytest

from eval import run as runmod
from eval.run import Backend, ProviderError, V1Backend, parse_prediction_text

ITEM = {
    "food": "Egg",
    "qty": 2,
    "unit": "large",
    "grams": 100,
    "kcal": 143,
    "protein": 12.6,
    "carbs": 0.7,
    "fat": 9.5,
}


class FakeBackend(Backend):
    name, model, prompt_version = "fake", "m", "p"

    def __init__(self, fail_times: int = 0):
        self.calls = []
        self.fail_times = fail_times

    def call(self, phrase):
        self.calls.append(phrase)
        if self.fail_times:
            self.fail_times -= 1
            raise ProviderError("HTTP 503")
        return {"text": json.dumps({"items": [ITEM], "status": "ok"})}

    def parse(self, raw):
        return parse_prediction_text(raw["text"])


@pytest.fixture
def tmp_dirs(tmp_path, monkeypatch):
    monkeypatch.setattr(runmod, "CACHE_DIR", tmp_path / "cache")
    monkeypatch.setattr(runmod.time, "sleep", lambda s: None)
    return tmp_path


def items(*phrases):
    return [{"id": f"i{n}", "phrase": p} for n, p in enumerate(phrases)]


def test_parse_valid_ok_and_unknown():
    row = parse_prediction_text(json.dumps({"items": [ITEM, ITEM], "status": "ok"}))
    assert row["valid"] and row["status"] == "ok" and row["kcal"] == 286
    unk = parse_prediction_text('{"items": [], "status": "unknown"}')
    assert unk["valid"] and unk["status"] == "unknown" and "kcal" not in unk


def test_parse_strips_code_fences_and_rejects_bad_json():
    fenced = "```json\n" + json.dumps({"items": [ITEM], "status": "ok"}) + "\n```"
    assert parse_prediction_text(fenced)["valid"]
    assert not parse_prediction_text("not json")["valid"]
    assert not parse_prediction_text('{"items": [], "status": "ok"}')["valid"]


def test_v1_parse_maps_fields_and_flags_errors():
    b = V1Backend.__new__(V1Backend)
    ok = b.parse({"http_status": 200, "body": '{"calories": 71.5, "protein": 6, "carbs": 0.4, "fat": 5}'})
    assert ok == {"valid": True, "status": "ok", "kcal": 71.5, "protein": 6.0, "carbs": 0.4, "fat": 5.0}
    assert not b.parse({"http_status": 200, "body": "{}"})["valid"]
    assert not b.parse({"http_status": 400, "body": '{"calories": 1, "protein": 1, "carbs": 1, "fat": 1}'})[
        "valid"
    ]


def test_run_caches_and_resumes(tmp_dirs):
    b = FakeBackend()
    preds, stats = runmod.run(b, items("two eggs", "a banana"), max_calls=None, sleep_s=0)
    assert len(preds) == 2 and stats["called"] == 2
    b2 = FakeBackend()
    preds2, stats2 = runmod.run(b2, items("two eggs", "a banana", "toast"), max_calls=None, sleep_s=0)
    assert b2.calls == ["toast"] and stats2["cached"] == 2 and len(preds2) == 3


def test_run_respects_max_calls(tmp_dirs):
    preds, stats = runmod.run(FakeBackend(), items("a", "b", "c"), max_calls=1, sleep_s=0)
    assert len(preds) == 1 and stats["skipped_by_limit"] == 2


def test_provider_failures_are_retried_then_left_out(tmp_dirs):
    preds, stats = runmod.run(FakeBackend(fail_times=1), items("a"), max_calls=None, sleep_s=0)
    assert len(preds) == 1 and stats["provider_failures"] == 1
    preds, stats = runmod.run(FakeBackend(fail_times=9), items("b"), max_calls=None, sleep_s=0, retries=2)
    assert preds == [] and stats["provider_failures"] == 3
    # nothing was cached for the failed phrase, so a later run calls it again
    b = FakeBackend()
    runmod.run(b, items("b"), max_calls=None, sleep_s=0)
    assert b.calls == ["b"]


class FakeBatchBackend(FakeBackend):
    def __init__(self):
        super().__init__()
        self.batches = []
        self.batch_info = {"generate_s": 2.0}

    def call_batch(self, phrases):
        self.batches.append(list(phrases))
        return [{"text": json.dumps({"items": [ITEM], "status": "ok"})} for _ in phrases]


def test_batch_backend_calls_once_for_uncached_only(tmp_dirs):
    b = FakeBatchBackend()
    preds, stats = runmod.run(b, items("a", "b", "a"), max_calls=None, sleep_s=0)
    assert b.batches == [["a", "b"]] and len(preds) == 3 and stats["called"] == 2 and stats["cached"] == 1
    assert preds[0]["latency_ms"] == 1000  # batch time shared over the phrases
    b2 = FakeBatchBackend()
    runmod.run(b2, items("a", "b", "c"), max_calls=None, sleep_s=0)
    assert b2.batches == [["c"]] and b2.calls == []
