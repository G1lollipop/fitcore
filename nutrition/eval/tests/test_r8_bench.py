"""R8 benchmark core: synthetic fixtures only (no catalog file, retriever, cache, model or network).

All timings here are synthetic clock ticks, not measurements.
"""

import json

import pytest

from data.foods import Portion
from eval import r8_bench as rb
from pipeline.catalog import Entry

WALNUT = Entry(
    fdc_id=1, source="sr_legacy", description="Nuts, walnuts, english", name="walnuts",
    kcal=654.0, protein=15.2, carbs=13.7, fat=65.2,
    portions=[Portion("1 cup shelled (50 halves)", 100.0, "cup", "measure"),
              Portion("1 oz (14 halves)", 28.35, "oz", "measure")],
)  # fmt: skip
EGG = Entry(
    fdc_id=2, source="sr_legacy", description="Egg, whole, raw", name="egg",
    kcal=143.0, protein=12.6, carbs=0.7, fat=9.5,
    portions=[Portion("1 large", 50.0, "large", "size")],
)  # fmt: skip
ENTRIES = {1: WALNUT, 2: EGG}
VOCAB = frozenset({"egg", "eggs", "walnut", "walnuts", "halves", "nuts"})


def trace(pid, items, status="ok", parse_ok=True):
    return {"id": pid, "parse_ok": parse_ok, "status": status, "items": items}


def item(mention, qty, unit, cands):
    return {"mention": mention, "qty": qty, "unit": unit, "candidates": cands}


TRACE = [
    trace("p_eggs2", [item("eggs", 2.0, None, [2, 1])]),
    trace("p_walnut", [item("walnut halves", 14.0, None, [1, 2])]),
    trace("p_eggs3", [item("eggs", 3.0, None, [2, 1])]),  # repeat of p_eggs2's conversation
    trace("p_mix", [item("eggs", 1.0, None, [2, 1]), item("walnut halves", 1.0, None, [1, 2])]),
    trace("p_unknown", [], status="unknown"),
    trace("p_unreadable", [], status=None, parse_ok=False),
]


def workload(rows=TRACE):
    return rb.build_workload(rows, ENTRIES, VOCAB, few_shot=False)  # zero-shot builder: no retriever


def eval_item(pid, lo, hi, ref):
    return {"id": pid, "category": "count", "rule": "fdc20", "expect_status": "ok",
            "kcal_range": [lo, hi], "kcal_ref": ref}  # fmt: skip


ITEMS = [
    eval_item("p_eggs2", 113, 176, 143),
    eval_item("p_walnut", 148, 222, 185),
    eval_item("p_eggs3", 170, 260, 214),
    eval_item("p_mix", 150, 300, 200),
    {"id": "p_unknown", "category": "zero", "rule": "unknown", "expect_status": "unknown", "kcal_range": None,
     "kcal_ref": None},
]  # fmt: skip


# ---------------------------------------------------------------- workload
def test_duplicate_conversations_map_back_to_every_occurrence():
    wl = workload()
    assert wl.counts() == {"phrases": 6, "occurrences": 5, "unique": 2}
    # first-occurrence order: eggs (p_eggs2) first, then walnuts
    assert [o.conv for o in wl.occurrences] == [0, 1, 0, 0, 1]
    assert [(o.phrase_id, o.item) for o in wl.occurrences] == [
        ("p_eggs2", 0), ("p_walnut", 0), ("p_eggs3", 0), ("p_mix", 0), ("p_mix", 1)]  # fmt: skip
    assert wl.occurrences[2].qty == 3.0 and wl.occurrences[2].candidates == (2, 1)
    # no-selection rows are kept as phrases
    assert [p.n_items for p in wl.phrases] == [1, 1, 1, 2, 0, 0]
    # every user message says quantity 1 (pipeline r6.x), whatever the logged count
    assert all("Quantity: 1\n" in c[-1]["content"] for c in wl.conversations)


def test_digest_is_stable_and_order_sensitive():
    a, b = workload(), workload()
    assert a.digest() == b.digest() and a.conv_ids == b.conv_ids
    swapped = workload([TRACE[1], TRACE[0], *TRACE[2:]])
    assert sorted(swapped.conv_ids) == sorted(a.conv_ids)
    assert swapped.conv_ids == list(reversed(a.conv_ids)) and swapped.digest() != a.digest()


def test_candidate_order_changes_the_conversation():
    rows = [trace("x", [item("eggs", 1.0, None, [2, 1])]), trace("y", [item("eggs", 1.0, None, [1, 2])])]
    assert workload(rows).counts()["unique"] == 2


def test_duplicate_phrase_id_is_rejected():
    with pytest.raises(ValueError, match="duplicate phrase"):
        workload([TRACE[0], TRACE[0]])


def test_canonical_bytes_keeps_unicode_and_sorts_keys():
    assert rb.canonical_bytes({"b": "é", "a": 1}) == '{"a":1,"b":"é"}'.encode()


# ---------------------------------------------------------------- runner
class Ticks:
    """Synthetic clock: each call advances by the next step (seconds are made up)."""

    def __init__(self, steps):
        self.t, self.steps = 0.0, iter(steps)

    def __call__(self):
        self.t += next(self.steps, 1.0)
        return self.t


def echo_chat(log=None, completion_tokens=3):
    def chat(batch):
        if log is not None:
            log.append(len(batch))
        reply = json.dumps({"pick": 1, "portion": None})
        return [
            {"text": reply, "prompt_tokens": 10 + len(c), "completion_tokens": completion_tokens,
             "conv_id": rb.conversation_id(c)}
            for c in batch
        ]  # fmt: skip

    return chat


CONVS = [[{"role": "user", "content": f"q{i}"}] for i in range(143)]
IDS = [rb.conversation_id(c) for c in CONVS]


@pytest.mark.parametrize("bs,calls,last", [(1, 143, 1), (8, 18, 7), (32, 5, 15), (143, 1, 143)])
def test_batches_cover_every_conversation_once(bs, calls, last):
    plan = rb.plan_batches(143, bs)
    assert len(plan) == calls and len(plan[-1]) == last
    assert [i for r in plan for i in r] == list(range(143))
    log = []
    p = rb.run_pass(CONVS, echo_chat(log), Ticks([]), bs, conv_ids=IDS)
    assert log == [len(r) for r in plan] and len(p.replies) == 143


def test_token_arithmetic_and_throughput():
    p = rb.run_pass(CONVS[:10], echo_chat(completion_tokens=4), Ticks([0.0, 2.0, 0.5, 2.0, 0.5, 1.0]), 4)
    s = p.summary()
    assert s["requests"] == 10 and s["calls"] == 3
    assert s["completion_tokens"] == 40 and s["prompt_tokens"] == 10 * 11
    # calls: [0,2], [2.5,4.5], [5,6] -> wall 6 s (synthetic), including the gaps between calls
    assert s["wall_s"] == pytest.approx(6.0)
    assert s["requests_per_s"] == pytest.approx(10 / 6) and s["output_tokens_per_s"] == pytest.approx(40 / 6)
    assert "inprocess_chat_latency_s" not in s  # batch passes never yield per-request latency


def test_singleton_latency_uses_each_call_once_with_nearest_rank():
    durations = [float(d) for d in range(1, 21)]  # 20 singleton calls of 1..20 synthetic seconds
    steps = [x for d in durations for x in (0.0, d)]
    p = rb.run_pass(CONVS[:20], echo_chat(), Ticks(steps), 1)
    lat = p.summary()["inprocess_chat_latency_s"]
    assert lat == {"p50": 10.0, "p95": 19.0, "max": 20.0, "n": 20}
    assert [c.seconds for c in p.calls] == durations


def test_percentile_convention():
    assert rb.percentile([4, 1, 3, 2], 50) == 2
    assert rb.percentile(list(range(1, 21)), 95) == 19
    assert rb.percentile([7.0], 95) == 7.0
    assert rb.percentile([1, 2, 3], 100) == 3
    for values, q in (([], 50), ([1], 0), ([1], 101)):
        with pytest.raises(ValueError):
            rb.percentile(values, q)


@pytest.mark.parametrize(
    "bad",
    [
        lambda b: echo_chat()(b)[:-1],  # one reply short
        lambda b: [{**r, "text": None} for r in echo_chat()(b)],  # missing text
        lambda b: [{**r, "completion_tokens": True} for r in echo_chat()(b)],  # bool is not a count
        lambda b: [{**r, "prompt_tokens": -1} for r in echo_chat()(b)],  # negative count
        lambda b: list(reversed(echo_chat()(b))),  # misaligned replies
    ],
)
def test_incomplete_or_misaligned_output_is_rejected(bad):
    with pytest.raises(ValueError):
        rb.run_pass(CONVS[:4], bad, Ticks([]), 4, conv_ids=IDS[:4])


def test_backwards_clock_is_rejected():
    with pytest.raises(ValueError, match="backwards"):
        rb.run_pass(CONVS[:1], echo_chat(), Ticks([5.0, -1.0]), 1)


def test_warmup_is_run_but_excluded_from_summaries():
    log = []
    passes = rb.run_plan(CONVS[:16], echo_chat(log), Ticks([]), batch_sizes=(1, 8), repeats=2,
                         warmup_batch_size=16, conv_ids=IDS[:16])  # fmt: skip
    assert [p.label for p in passes] == ["warmup", "bs1-rep1", "bs8-rep1", "bs1-rep2", "bs8-rep2"]
    assert passes[0].warmup and log[0] == 16
    s = rb.summarize(passes)
    assert set(s) == {1, 8} and s[1]["passes"] == 2 and s[8]["passes"] == 2
    assert (
        len(s[1]["inprocess_chat_latency_s_by_pass"]) == 2 and "inprocess_chat_latency_s_by_pass" not in s[8]
    )


# ---------------------------------------------------------------- scorer
def letter(entry, key, unit, label):
    from pipeline.prompts import LETTERS, shown_portions

    return LETTERS[[p.label for p in shown_portions(entry, key, unit)].index(label)]


def replies_for(wl, eggs_reply, walnut_reply):
    by_key = {wl.occurrences[0].conv: eggs_reply, wl.occurrences[1].conv: walnut_reply}
    return [by_key[i] for i in range(len(wl.conversations))]


def test_scoring_maps_one_reply_to_every_occurrence_and_reproduces_the_walnut_flaw():
    wl = workload()
    egg_l = letter(EGG, wl.occurrences[0].key, None, "1 large")
    nut_l = letter(WALNUT, wl.occurrences[1].key, None, "1 cup shelled (50 halves)")
    res = rb.score_replies(
        wl,
        replies_for(wl, json.dumps({"pick": 1, "portion": egg_l}), json.dumps({"pick": 1, "portion": nut_l})),
        ENTRIES,
        ITEMS,
    )
    preds = {p["id"]: p for p in res["preds"]}
    assert preds["p_eggs2"]["kcal"] == 143.0 and preds["p_eggs3"]["kcal"] == 214.5  # same reply, own qty
    # frozen behaviour (pipeline r6.4): a 50-halves portion x 14 = 1,400 g, the R7b walnut error
    walnut = res["items"][1]
    assert walnut["grams"] == 1400.0 and walnut["kcal"] == pytest.approx(9156.0)
    assert preds["p_mix"]["kcal"] == round(71.5 + 654.0, 1)
    assert preds["p_unknown"] == {"id": "p_unknown", "valid": True, "status": "unknown"}
    assert preds["p_unreadable"]["valid"] is False
    assert res["scored"] == 4 and res["in_range"] == 2 and res["numeric_kcal"] == 4
    assert res["worst"][0][0] == "p_walnut" and res["tail_over_100"] == 2
    assert res["malformed_occurrences"] == 0


def test_malformed_none_and_missing_replies():
    wl = workload()
    malformed = '{"pick": 1, "portion": b}'  # the R7a E2B ZS failure: unquoted letter
    res = rb.score_replies(wl, replies_for(wl, malformed, json.dumps({"pick": "none"})), ENTRIES, ITEMS)
    assert res["outcomes"] == {"unreadable": 3, "none": 2} and res["malformed_occurrences"] == 3
    assert res["in_range"] == 0 and res["numeric_kcal"] == 0
    assert all(p.get("resolved") is False for p in res["preds"] if p["id"].startswith(("p_eggs", "p_walnut")))
    with pytest.raises(ValueError, match="no reply"):
        rb.score_replies(wl, [None, malformed], ENTRIES, ITEMS)
    lenient = rb.score_replies(wl, [None, malformed], ENTRIES, ITEMS, allow_missing=True)
    assert lenient["malformed_occurrences"] == 5
    with pytest.raises(ValueError, match="replies for"):
        rb.score_replies(wl, [malformed], ENTRIES, ITEMS)


# ================================================================ N08b regression tests
# ---- 1. alignment
def test_reply_without_conv_id_is_rejected_even_without_supplied_ids():
    def no_ids(b):
        return [{k: v for k, v in r.items() if k != "conv_id"} for r in echo_chat()(b)]

    with pytest.raises(ValueError, match="no conv_id"):
        rb.run_pass(CONVS[:3], no_ids, Ticks([]), 3)


@pytest.mark.parametrize("ids", [IDS[:3], IDS[1:5], list(reversed(IDS[:4])), ["x"] * 4])
def test_supplied_conv_ids_must_match_the_conversations(ids):
    with pytest.raises(ValueError, match="conv_ids do not match"):
        rb.run_pass(CONVS[:4], echo_chat(), Ticks([]), 2, conv_ids=ids)


def test_permuted_replies_are_rejected_without_supplied_ids():
    with pytest.raises(ValueError, match="misaligned"):
        rb.run_pass(CONVS[:4], lambda b: list(reversed(echo_chat()(b))), Ticks([]), 4)


# ---- 2. timing (synthetic clock values)
class Seq:
    """Clock returning exactly the given values, in order."""

    def __init__(self, values):
        self.values = iter(values)

    def __call__(self):
        return next(self.values)


def test_cross_call_clock_regression_is_rejected():
    # call 1 spans [0, 4], call 2 claims [1, 2]: 5 s of calls in a 2 s "wall"
    with pytest.raises(ValueError, match="regressed"):
        rb.run_pass(CONVS[:2], echo_chat(), Seq([0.0, 4.0, 1.0, 2.0]), 1)


@pytest.mark.parametrize("bad", [float("nan"), float("inf"), -float("inf"), "1.0", None, True])
def test_nonfinite_or_nonnumeric_timestamps_are_rejected(bad):
    with pytest.raises(ValueError, match="non-finite or non-numeric"):
        rb.run_pass(CONVS[:1], echo_chat(), Seq([0.0, bad]), 1)
    with pytest.raises(ValueError, match="non-finite or non-numeric"):
        rb.run_pass(CONVS[:1], echo_chat(), Seq([bad, 1.0]), 1)


def test_zero_wall_time_is_rejected_instead_of_infinite_throughput():
    with pytest.raises(ValueError, match="wall time must be positive"):
        rb.run_pass(CONVS[:2], echo_chat(), Seq([3.0, 3.0, 3.0, 3.0]), 1)


def test_summary_rechecks_timing_of_a_hand_built_pass():
    calls = [rb.Call(0, 1, 0.0, 4.0, 1, 1), rb.Call(1, 1, 1.0, 2.0, 1, 1)]
    bad = rb.PassResult("x", 1, False, calls, [{}, {}])
    with pytest.raises(ValueError, match="regressed"):
        bad.summary()


def test_valid_partial_batches_still_pass_and_summaries_are_finite():
    import math

    p = rb.run_pass(CONVS[:10], echo_chat(), Seq([0, 1, 1, 2, 2, 2.5]), 4)  # 4 + 4 + 2, ints allowed
    s = p.summary()
    assert [c.n for c in p.calls] == [4, 4, 2] and s["wall_s"] == 2.5
    assert all(math.isfinite(v) for v in (s["requests_per_s"], s["output_tokens_per_s"]))
    json.dumps(s, allow_nan=False)


@pytest.mark.parametrize(
    "kwargs",
    [
        {"batch_sizes": ()},
        {"batch_sizes": (0,)},
        {"batch_sizes": (True,)},
        {"batch_sizes": (2.0,)},
        {"repeats": 0},
        {"repeats": True},
        {"warmup_batch_size": 0},
    ],
)
def test_invalid_measured_plans_are_rejected_before_any_call(kwargs):
    log = []
    with pytest.raises(ValueError):
        rb.run_plan(CONVS[:4], echo_chat(log), Ticks([]), **kwargs)
    assert log == []


def test_empty_plans_and_warmup_only_summaries_are_rejected():
    with pytest.raises(ValueError, match="empty measured plan"):
        rb.run_pass([], echo_chat(), Ticks([]), 1)
    with pytest.raises(ValueError, match="empty measured plan"):
        rb.run_plan([], echo_chat(), Ticks([]), batch_sizes=(1,))
    warm = rb.run_pass(CONVS[:2], echo_chat(), Ticks([]), 2, warmup=True)
    with pytest.raises(ValueError, match="no measured passes"):
        rb.summarize([warm])


# ---- 3. frozen inputs
SYNTH_EXPECTED = {"phrases": 6, "occurrences": 5, "unique": 2, "scored": 4}
REF_ITEMS = [
    *ITEMS,
    {"id": "p_unreadable", "category": "zero", "rule": "unscored", "expect_status": "ok",
     "kcal_range": None, "kcal_ref": None},
]  # fmt: skip


def test_check_frozen_accepts_matching_inputs(monkeypatch):
    monkeypatch.setattr(rb, "R8_EXPECTED", {**rb.R8_EXPECTED, **SYNTH_EXPECTED})
    rb.check_frozen(workload(), REF_ITEMS, few_shot=False)


@pytest.mark.parametrize(
    "mutate,reason",
    [
        (lambda its: its[:-1], "reference ids"),  # a reference id missing
        (lambda its: [*its, {**its[0]}], "duplicate reference ids"),  # duplicate id
        (lambda its: [*its, {**its[0], "id": "extra"}], "reference ids"),  # extra id
        (lambda its: [{**i, "kcal_range": None} if i["id"] == "p_eggs2" else i for i in its], "scored"),
    ],
)
def test_check_frozen_rejects_changed_reference_items(monkeypatch, mutate, reason):
    monkeypatch.setattr(rb, "R8_EXPECTED", {**rb.R8_EXPECTED, **SYNTH_EXPECTED})
    with pytest.raises(AssertionError, match=reason):
        rb.check_frozen(workload(), mutate(REF_ITEMS), few_shot=False)


def test_check_frozen_rejects_the_real_counts_for_a_synthetic_workload():
    with pytest.raises(AssertionError, match="differ from the frozen"):
        rb.check_frozen(workload(), REF_ITEMS, few_shot=False)


def test_compare_predictions_is_strict():
    wl = workload()
    none = json.dumps({"pick": "none"})
    preds = rb.score_replies(wl, [none, none], ENTRIES, ITEMS)["preds"]
    assert rb.compare_predictions(preds, [dict(p) for p in preds], 0) == []
    assert "missing historical ids" in rb.compare_predictions(preds, preds[1:], 0)[0]
    assert "duplicate historical ids" in rb.compare_predictions(preds, [*preds, preds[0]], 0)[0]
    assert "extra historical ids" in rb.compare_predictions(preds, [*preds, {"id": "zzz"}], 0)[0]
    changed = [dict(p) for p in preds]
    changed[0]["status"] = "unknown"
    assert "rows differ" in rb.compare_predictions(preds, changed, 0)[0]
    # an unresolved row that matches history still fails when its reply was missing
    lenient = rb.score_replies(wl, [None, none], ENTRIES, ITEMS, allow_missing=True)["preds"]
    problems = rb.compare_predictions(lenient, [dict(p) for p in lenient], missing_replies=1)
    assert problems == ["1 conversations have no cached reply"]


def test_quality_summary_has_no_nan_when_nothing_is_numeric():
    none = json.dumps({"pick": "none"})
    res = rb.score_replies(workload(), [none, none], ENTRIES, ITEMS)
    assert res["mae"] is None and res["abs_err_p95"] is None and res["abs_err_max"] is None
    json.dumps({k: v for k, v in res.items() if k not in ("preds", "items", "scored_rows")}, allow_nan=False)


# ---- 4. offline isolation (no real catalog, embedding file, model or network is touched)
def test_load_entries_refuses_a_missing_catalog_without_building_it(monkeypatch, tmp_path):
    from pipeline import catalog

    monkeypatch.setattr(catalog, "CATALOG_PATH", tmp_path / "catalog-r3.jsonl")
    monkeypatch.setattr(catalog, "load", lambda *a, **k: pytest.fail("catalog.load must not run"))
    with pytest.raises(FileNotFoundError, match="never rebuilds"):
        rb.load_entries()
    assert list(tmp_path.iterdir()) == []


def test_fewshot_turns_stop_before_the_retriever_when_the_catalog_is_missing(monkeypatch, tmp_path):
    from pipeline import catalog, retrieve

    monkeypatch.setattr(catalog, "CATALOG_PATH", tmp_path / "missing.jsonl")
    monkeypatch.setattr(rb, "_FEWSHOT_TURNS", None)
    monkeypatch.setattr(retrieve.Retriever, "__init__", lambda *a, **k: pytest.fail("no retriever"))
    with pytest.raises(FileNotFoundError):
        rb.r8_fewshot_turns()


def read_only_retriever(tmp_path, monkeypatch):
    from pipeline import retrieve

    monkeypatch.setattr(retrieve, "CATALOG_PATH", tmp_path / "catalog-r3.jsonl")
    cls = rb._read_only_retriever_cls()
    r = cls.__new__(cls)  # skip loading the catalog
    r.texts = ["egg whole raw", "walnuts english"]
    return r


def test_missing_catalog_embeddings_fail_and_are_never_written(monkeypatch, tmp_path):
    import numpy as np

    monkeypatch.setattr(np, "save", lambda *a, **k: pytest.fail("np.save must not run"))
    r = read_only_retriever(tmp_path, monkeypatch)
    with pytest.raises(FileNotFoundError, match="never regenerates"):
        r._doc_vectors  # noqa: B018
    assert list(tmp_path.iterdir()) == []


def test_existing_catalog_embeddings_are_only_read(monkeypatch, tmp_path):
    import numpy as np

    r = read_only_retriever(tmp_path, monkeypatch)
    np.save(r.doc_vectors_path(), np.eye(2, dtype=np.float32))  # test setup only
    before = r.doc_vectors_path().stat().st_mtime_ns
    monkeypatch.setattr(np, "save", lambda *a, **k: pytest.fail("np.save must not run"))
    assert r._doc_vectors.shape == (2, 2)
    assert r.doc_vectors_path().stat().st_mtime_ns == before


@pytest.mark.parametrize("env", ["0", "1", None])
def test_embedder_is_local_files_only_whatever_hf_hub_offline_says(monkeypatch, tmp_path, env):
    import fastembed

    seen = {}

    class FakeEmbedding:
        def __init__(self, name, **kw):
            seen.update(name=name, **kw)

    if env is None:
        monkeypatch.delenv("HF_HUB_OFFLINE", raising=False)
    else:
        monkeypatch.setenv("HF_HUB_OFFLINE", env)
    monkeypatch.setattr(fastembed, "TextEmbedding", FakeEmbedding)
    r = read_only_retriever(tmp_path, monkeypatch)
    assert isinstance(r._embedder, FakeEmbedding)
    assert seen == {"name": "BAAI/bge-small-en-v1.5", "local_files_only": True}


def test_embedder_missing_locally_fails_clearly(monkeypatch, tmp_path):
    import fastembed

    def missing(*a, **k):
        raise ValueError("Could not find the model and local_files_only=True")

    monkeypatch.setattr(fastembed, "TextEmbedding", missing)
    r = read_only_retriever(tmp_path, monkeypatch)
    with pytest.raises(FileNotFoundError, match="never downloads"):
        r._embedder  # noqa: B018


def test_zero_shot_builder_needs_no_retriever(monkeypatch):
    monkeypatch.setattr(rb, "r8_fewshot_turns", lambda: pytest.fail("zero-shot must not build turns"))
    conv = rb.r8_select_messages("egg", 1, None, [EGG], few_shot=False)
    assert [m["role"] for m in conv] == ["system", "user"]
