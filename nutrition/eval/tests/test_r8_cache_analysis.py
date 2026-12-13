"""R8 stage-A analysis (eval/r8_cache_analysis.py), cost model (eval/r8_cache_cost.py) and figure
(eval/r8_cache_figures.py).

Synthetic runs are built with the existing fake engine and written to pytest temporary directories.
One test reads the two real N10c runs strictly read-only (file hashes are checked before and after)
and is skipped when they or the local catalog are absent. Nothing writes to the repository, reads
eval/cache, opens a sealed set or calls Modal.
"""

import hashlib
import json
import math
from pathlib import Path

import pytest

from eval import r8_bench as rb
from eval import r8_cache_analysis as an
from eval import r8_cache_cost as cost
from eval import r8_cache_figures as fig
from eval import r8_driver as drv
from eval.tests.test_r8_bench import ENTRIES
from eval.tests.test_r8_cache_core import EXPECTED, INDEX, ITEMS, WL, snapshot
from eval.tests.test_r8_core import Clock, FakeLLM, FakeNVML
from serve import r8_bench_core as core

INPUTS = (WL, ITEMS, ENTRIES)
REPLY = '{"pick": 1, "portion": "a"}'
REAL = {"A": "r8-A-20261213T041405Z-284c4a", "B": "r8-B-20261213T042030Z-8a322e"}
# FakeLLM call numbers: first singleton 1, warm-up 2-144, bs1-rep1 145-287, bs8-rep1 288-305
BS8_REP1 = range(288, 306)


def make_run(bench, volume, rid, reply=lambda llm, i: REPLY, synthetic=True):
    llm = FakeLLM()
    llm.reply = lambda c: reply(llm, INDEX[rb.conversation_id(c)])
    drv.prepare(rid.split("-")[1], bench, rid, inputs=(WL, ITEMS))
    try:
        core.run_arm(
            rid.split("-")[1],
            rid,
            WL.conversations,
            WL.digest(),
            143,
            lambda spec: (llm, None),
            volume,
            nvml=FakeNVML(),
            clock=Clock(),
            synthetic=synthetic,
        )
    except Exception:  # noqa: BLE001 - failed runs are persisted for the refusal tests
        pass
    drv.recover(rid, core.raw_path(volume, rid), bench, EXPECTED)


def b_reply(llm, i):
    if llm.calls in BS8_REP1 and i == 5:
        return '{"pick": 2, "portion": "a"}'  # a different food in one pass
    if llm.calls in BS8_REP1 and i == 6:
        return '{"portion": "a", "pick": 1}'  # same parse, different text
    return REPLY


@pytest.fixture(scope="module")
def pair(tmp_path_factory):
    root = tmp_path_factory.mktemp("an")
    bench, volume = root / "bench", root / "volume"
    make_run(bench, volume, "r8-A-20261213T000001Z-aaaaaa")
    make_run(bench, volume, "r8-B-20261213T000001Z-bbbbbb", reply=b_reply)
    return bench, "r8-A-20261213T000001Z-aaaaaa", "r8-B-20261213T000001Z-bbbbbb"


def analyze(bench, a, b, **kw):
    return an.analyze(a, b, bench, inputs=INPUTS, expected=EXPECTED, allow_synthetic=True, **kw)


# ------------------------------------------------------------------ cost arithmetic (hand-checkable)
def test_warm_cost_and_usd_arithmetic():
    assert cost.usd(3600, 2.0) == 2.0
    assert cost.warm_cost_per_1000(100.0, 3.6) == pytest.approx(0.01)  # 10 s at $0.001/s
    assert cost.warm_cost_per_1000(4.0, 1.8) == pytest.approx(0.125)  # 250 s at $0.0005/s
    for bad in (0, -1, math.nan, math.inf, True, "1"):
        with pytest.raises(ValueError):
            cost.warm_cost_per_1000(bad, 1.0)
        with pytest.raises(ValueError):
            cost.usd(10, bad)


FILLS = {1: 0.2, 7: 0.25, 8: 0.26, 15: 0.3, 32: 0.4, 143: 1.0}


def test_observed_fill_times_are_medians_per_fill():
    calls = [
        {"n": 1, "start": 0, "end": 0.1},
        {"n": 1, "start": 1, "end": 1.3},
        {"n": 1, "start": 2, "end": 2.2},
        {"n": 32, "start": 3, "end": 3.4},
    ]
    assert cost.observed_fill_times(calls) == {1: pytest.approx(0.2), 32: pytest.approx(0.4)}
    with pytest.raises(ValueError):
        cost.observed_fill_times([{"n": 0, "start": 0, "end": 1}])
    with pytest.raises(ValueError):
        cost.observed_fill_times([{"n": 1, "start": 1, "end": 0}])


def test_unobserved_fills_are_bounded_and_singletons_never_charged_a_full_batch_rate():
    assert cost.call_time_bounds(8, FILLS) == (0.26, 0.26)
    assert cost.call_time_bounds(10, FILLS) == (0.26, 0.3)
    assert cost.call_time_bounds(100, FILLS) == (0.4, 1.0)
    with pytest.raises(ValueError, match="exceeds"):
        cost.call_time_bounds(144, FILLS)
    one = cost.work_time_bounds(1, 143, FILLS)
    assert one == {"calls": 1, "fills": [1], "work_s": [0.2, 0.2]}  # a fill of 1, not 1/143 of a full call
    thousand = cost.work_time_bounds(1000, 143, FILLS)
    assert thousand["calls"] == 7 and thousand["fills"] == [142, 143]
    assert thousand["work_s"] == pytest.approx([6 * 1.0 + 0.4, 7 * 1.0])
    seq = cost.work_time_bounds(10, 1, FILLS)
    assert seq["calls"] == 10 and seq["work_s"] == pytest.approx([2.0, 2.0])


def test_window_cost_adds_start_load_work_and_idle():
    w = cost.window_cost(10, 1, FILLS, rate_usd_per_h=3.6, start_s=30, load_s=140, idle_s=60)
    assert w["billed_s"] == pytest.approx([232.0, 232.0])  # 30 + 140 + 60 + 10 * 0.2
    assert w["usd"] == pytest.approx([0.232, 0.232]) and w["usd_per_selection"] == pytest.approx(
        [0.0232, 0.0232]
    )
    assert w["work_share"][0] == pytest.approx(2 / 232)
    rows = cost.window_table(FILLS, 140, 3.6, 30, 60)
    assert [(r["selections"], r["max_batch"]) for r in rows] == [
        (n, b) for n in (1, 10, 100, 1000) for b in (1, 143)
    ]
    s = cost.sensitivity(FILLS, [140, 170], [1.0, 2.0], [0, 60, 300], [10], selections=100)
    assert len(s) == 2 * 2 * 3 * 1
    assert s[0]["usd"] == pytest.approx([(10 + 140 + 0 + 0.4) / 3600, (10 + 140 + 1.0) / 3600])
    with pytest.raises(ValueError):
        cost.window_cost(10, 0, FILLS, 1.0, 0, 0, 0)
    with pytest.raises(ValueError):
        cost.window_cost(10, 1, FILLS, 1.0, -1, 0, 0)


# ------------------------------------------------------------------ the analysis on synthetic runs
def test_exposure_schedule_counts_prior_submissions():
    labels = [w[0] for w in core.expected_passes(143)]
    e = {x["label"]: (x["conversation_0"], x["other_conversations"]) for x in an.exposure_schedule(labels)}
    assert e["first-singleton"] == (0, 0) and e["warmup"] == (1, 0) and e["bs1-rep1"] == (2, 1)
    assert e["bs143-rep3"] == (13, 12)


def test_synthetic_analysis_values_denominators_and_validation(pair):
    bench, a, b = pair
    res = analyze(bench, a, b)
    core.assert_plain_json(res)
    assert res["denominators"] == {"phrases": 143, "occurrences": 143, "unique": 143, "scored": 143}
    for arm in "AB":
        r = res["runs"][arm]
        assert (
            r["validation"]["recomputed_equals_driver"] is True
            and r["validation"]["saved_summary_equal"] == "absent"
        )
        assert [p["requests"] for p in r["passes"]] == [1] + [143] * 13
        assert {p["label"]: p["call_fills"] for p in r["passes"]}["bs8-rep2"] == [7, 8]
        assert r["batch_scaling"]["1"]["speedup_vs_bs1"] == 1.0 and r["nvml"]["available"] is True
        assert r["token_share"]["prompt_tokens"] == 12 * 143 * 8  # FakeLLM: 8 provider tokens per prompt
    assert res["runs"]["A"]["quality"]["bs143-rep1"]["in_range"] == 143
    v = res["runs"]["B"]["variation"]
    assert v["distinct_changed_conversations"] == [5, 6]
    assert (
        v["per_label"]["bs8-rep1"]["changed_conversations"] == 2
        and v["per_label"]["bs8-rep2"]["changed_conversations"] == 0
    )
    assert v["per_label"]["bs8-rep1"]["in_range_flips"] == ["p005"]
    kinds = {e["conversation"]: e["kinds"] for e in v["by_conversation"]}
    assert kinds == {5: [an.FOOD], 6: [an.TEXT_ONLY]}
    assert res["examples"][0]["conversation"] == 5 and res["examples"][0]["in_range"] == {
        "p005": [True, False]
    }
    assert res["paired_B_minus_A"]["by_label"]["bs8-rep1"]["mcnemar"] == {"a_only": 1, "b_only": 0, "p": 1.0}
    assert res["paired_B_minus_A"]["by_label"]["bs143-rep1"]["diff"] == 0.0
    assert res["runs"]["B"]["determinism"]["conversations_identical_across_all_measured"] == 141
    assert res["common_subset_mae"]["n_common"] == 143


def test_analysis_is_deterministic_writes_nothing_and_markdown_renders(pair, tmp_path):
    bench, a, b = pair
    before = snapshot(bench)
    r1, r2 = analyze(bench, a, b), analyze(bench, a, b)
    assert snapshot(bench) == before and r1["inputs_unchanged"] is True
    assert an.render_json(r1) == an.render_json(r2) and an.to_markdown(r1) == an.to_markdown(r2)
    md = an.to_markdown(r1)
    for heading in (
        "## Batch scaling",
        "## Quality",
        "## Paired B − A",
        "## Illustrative GPU cost",
        "## Prior exposures",
    ):
        assert heading in md
    paths = an.write_outputs(r1, tmp_path / "out")
    assert [p.name for p in paths] == ["analysis.json", "analysis.md"]
    with pytest.raises(FileExistsError):
        an.write_outputs(r1, tmp_path / "out")


def test_markdown_renders_when_no_nvml_sample_falls_inside_a_measured_pass(pair):
    # NvmlSampler samples on a real-time thread: under load a short synthetic pass can hold no sample
    bench, a, b = pair
    res = json.loads(json.dumps(analyze(bench, a, b)))
    for arm in ("A", "B"):
        res["runs"][arm]["nvml"] = {"available": True, "device": "NVIDIA L40S", "samples": 3}
        for p in res["runs"][arm]["passes"]:
            p["nvml"] = "unavailable"
    assert "none inside a measured pass" in an.to_markdown(res)


def test_refusals(pair, tmp_path):
    bench, a, b = pair
    with pytest.raises(ValueError, match="synthetic runs are refused"):
        an.analyze(a, b, bench, inputs=INPUTS, expected=EXPECTED)
    with pytest.raises(ValueError, match="two different runs"):
        analyze(bench, a, a)
    with pytest.raises(ValueError, match="run_a = arm A"):
        analyze(bench, b, a)
    vol = tmp_path / "vol"
    make_run(bench, vol, "r8-A-20261213T000002Z-cccccc")
    with pytest.raises(ValueError, match="run_a = arm A"):
        analyze(bench, a, "r8-A-20261213T000002Z-cccccc")
    make_run(bench, vol, "r8-B-20261213T000002Z-dddddd", synthetic=False)
    with pytest.raises(ValueError, match="synthetic run together with a real one"):
        analyze(bench, a, "r8-B-20261213T000002Z-dddddd")
    # a failed run
    llm_fail = FakeLLM(fail_at=3)
    rid = "r8-B-20261213T000003Z-eeeeee"
    drv.prepare("B", bench, rid, inputs=(WL, ITEMS))
    with pytest.raises(RuntimeError):
        core.run_arm(
            "B",
            rid,
            WL.conversations,
            WL.digest(),
            143,
            lambda s: (llm_fail, None),
            vol,
            nvml=FakeNVML(),
            clock=Clock(),
        )
    drv.recover(rid, core.raw_path(vol, rid), bench, EXPECTED)
    with pytest.raises(ValueError, match="status 'failed'"):
        analyze(bench, a, rid)
    # a protocol-v1 legacy raw
    legacy = "r8-B-20261213T000004Z-ffffff"
    d = bench / legacy
    d.mkdir()
    (d / "raw.json").write_text(
        json.dumps({"schema": "r8-raw-v1", "run_id": legacy, "arm": "B", "status": "failed"})
    )
    with pytest.raises(ValueError, match="not a protocol-v2"):
        analyze(bench, a, legacy)
    # other inputs: a workload with one conversation changed
    other = rb.Workload(
        WL.phrases, WL.occurrences, [*WL.conversations[:-1], [{"role": "user", "content": "x"}]], WL.conv_ids
    )
    with pytest.raises(ValueError):
        an.analyze(a, b, bench, inputs=(other, ITEMS, ENTRIES), expected=EXPECTED, allow_synthetic=True)


def test_tampered_raw_is_refused(pair, tmp_path):
    bench, a, b = pair
    import shutil

    copy = tmp_path / "bench"
    shutil.copytree(bench, copy)
    p = copy / b / "raw.json"
    raw = json.loads(p.read_text(encoding="utf-8"))
    raw["passes"][4]["replies"][0]["prompt_token_sha256"] = "0" * 64
    p.write_text(json.dumps(raw), encoding="utf-8")
    with pytest.raises(ValueError, match="token evidence"):
        analyze(copy, a, b)


# ------------------------------------------------------------------ figure
def test_figure_is_deterministic_valid_svg_and_never_overwritten(pair, tmp_path):
    import xml.etree.ElementTree as ET

    bench, a, b = pair
    res = analyze(bench, a, b)
    f1, f2 = fig.figures(res), fig.figures(analyze(bench, a, b))
    assert f1 == f2 and set(f1) == {fig.FIGURE}
    root = ET.fromstring(f1[fig.FIGURE])
    assert root.tag.endswith("svg") and "http" not in f1[fig.FIGURE].replace("http://www.w3.org/2000/svg", "")
    assert fig.write_or_check(f1, tmp_path / "f", check=False) == []
    assert fig.write_or_check(f1, tmp_path / "f", check=True) == []
    with pytest.raises(FileExistsError):
        fig.write_or_check(f1, tmp_path / "f", check=False)
    (tmp_path / "f" / fig.FIGURE).write_text("changed", encoding="utf-8")
    assert fig.write_or_check(f1, tmp_path / "f", check=True)


# ------------------------------------------------------------------ the real N10c runs (read-only)
def _real_available():
    try:
        return all((drv.BENCH_OUT / r / "raw.json").exists() for r in REAL.values()) and bool(
            rb.load_entries()
        )
    except Exception:  # noqa: BLE001
        return False


@pytest.mark.skipif(not _real_available(), reason="the N10c runs or the local catalog are absent")
def test_real_n10c_analysis_reproduces_the_saved_results_read_only():
    files = sorted(p for r in REAL.values() for p in (drv.BENCH_OUT / r).iterdir())
    before = {p: hashlib.sha256(p.read_bytes()).hexdigest() for p in files}
    res = an.analyze(REAL["A"], REAL["B"])
    assert {p: hashlib.sha256(p.read_bytes()).hexdigest() for p in files} == before
    assert res["denominators"] == {"phrases": 166, "occurrences": 154, "unique": 143, "scored": 138}
    A, B = res["runs"]["A"], res["runs"]["B"]
    for r in (A, B):
        assert r["validation"] == {"recomputed_equals_driver": True, "saved_summary_equal": True}
        assert r["synthetic"] is False and r["effective_settings"]["enable_prefix_caching"] is True
    assert A["quality"]["bs143-rep1"]["in_range"] == 104 and B["quality"]["bs143-rep1"]["in_range"] == 89
    p = res["paired_B_minus_A"]["by_label"]["bs143-rep1"]
    assert p["mcnemar"]["a_only"] == 18 and p["mcnemar"]["b_only"] == 3 and p["n"] == 138
    cm = res["common_subset_mae"]
    assert (
        cm["n_common"] == 132
        and round(cm["A"]["common_mae"], 2) == 46.88
        and round(cm["B"]["common_mae"], 2) == 62.52
    )
    assert round(A["batch_scaling"]["32"]["requests_per_s"]["median"], 3) == 60.736
    assert round(B["batch_scaling"]["143"]["requests_per_s"]["median"], 3) == 160.969
    assert (
        A["variation"]["distinct_changed_conversations"] and B["variation"]["distinct_changed_conversations"]
    )
    assert len(res["examples"]) == 3


def test_real_mode_refuses_the_failed_v1_run():
    legacy = "r8-A-20261213T011618Z-37565c"
    if not (drv.BENCH_OUT / legacy / "raw.json").exists():
        pytest.skip("the N10 artifact is absent")
    with pytest.raises(ValueError, match="not a protocol-v2"):
        an.analyze(legacy, REAL["B"])


def test_committed_figure_matches_regeneration():
    out = Path(an.__file__).resolve().parent / "results" / "r8-figures"
    if not (out / fig.FIGURE).exists() or not _real_available():
        pytest.skip("the committed figure or the N10c runs are absent")
    assert fig.write_or_check(fig.figures(an.analyze(REAL["A"], REAL["B"])), out, check=True) == []


def test_change_classification_covers_every_kind():
    base = {
        "outcome": "ok",
        "pick": 1,
        "pick_description": "x",
        "portion": None,
        "grams": 180.0,
        "kcal": 241.2,
    }
    assert an._classify(base, dict(base)) == an.TEXT_ONLY
    assert an._classify(base, {**base, "outcome": "none", "pick": None}) == an.OUTCOME
    assert an._classify(base, {**base, "pick": 2}) == an.FOOD
    assert an._classify(base, {**base, "portion": "1 cup"}) == an.LABEL_ONLY
    assert an._classify(base, {**base, "portion": "1 cup", "grams": 240.0, "kcal": 321.6}) == an.PORTION
