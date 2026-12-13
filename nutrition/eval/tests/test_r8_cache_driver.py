"""R8 prefix-caching study, local driver (eval/r8_cache_driver.py), end to end with the simulated engine.

Synthetic ticks only (see test_r8_cache_core). Nothing reads or writes eval/cache, calls Modal or
touches a sealed set; every file goes to pytest temporary directories.
"""

import json
from pathlib import Path

import pytest

from eval import r8_cache_driver as cd
from eval import r8_driver as drv
from eval.tests.test_r8_bench import ENTRIES
from eval.tests.test_r8_cache_core import EXPECTED, ITEMS, WL, FakeNVML, SimClock, builder, snapshot
from serve import r8_bench_core as core
from serve import r8_cache_core as cc

INPUTS = (WL, ITEMS, ENTRIES)
RID = {"on": "r8-A-pcon-20261213T010000Z-aaaaaa", "off": "r8-A-pcoff-20261213T010000Z-bbbbbb"}


@pytest.fixture(autouse=True)
def no_cache_access(monkeypatch):
    from eval import r8_bench as rb
    from pipeline import llm

    monkeypatch.setattr(rb, "replay_from_cache", lambda *a, **k: pytest.fail("must not read eval/cache"))
    monkeypatch.setattr(llm.Cached, "batch", lambda *a, **k: pytest.fail("no reply cache"))
    before = sorted((p.name, p.stat().st_size, p.stat().st_mtime_ns) for p in llm.CACHE_DIR.glob("*"))
    yield
    assert sorted((p.name, p.stat().st_size, p.stat().st_mtime_ns) for p in llm.CACHE_DIR.glob("*")) == before


class Remote:
    """The Modal function, simulated: run_condition on a fake Volume, then (optionally) a lost client."""

    def __init__(self, volume, lose_client=False, synthetic=True, **engine_kw):
        self.volume, self.lose, self.synthetic, self.kw, self.n = volume, lose_client, synthetic, engine_kw, 0

    def __call__(self, creq):
        self.n += 1
        clock = SimClock()
        env = cc.run_condition(
            creq,
            builder(clock, **self.kw),
            self.volume,
            nvml=FakeNVML(),
            clock=clock,
            synthetic=self.synthetic,
            expected=EXPECTED,
        )
        if self.lose:
            raise ConnectionError("client lost")
        return json.loads(json.dumps(env))  # what crosses the RPC boundary


def prepared(tmp_path, *conds):
    bench = tmp_path / "bench"
    for c in conds:
        cd.prepare(c, bench, RID[c], inputs=(WL, ITEMS))
    return bench


def executed(tmp_path, synthetic=True):
    bench, volume = prepared(tmp_path, "on", "off"), tmp_path / "volume"
    for c in ("on", "off"):
        cd.dispatch(
            RID[c],
            Remote(volume, synthetic=synthetic),
            execute=True,
            out_root=bench,
            clock=SimClock(),
            expected=EXPECTED,
        )
    return bench, volume


def volume_files(volume, rid):
    d = cc.envelope_dir(volume, rid)
    return cc.inner_raw_path(volume, rid), d / cc.MANIFEST_FILE, d / cc.ENVELOPE_FILE


# ------------------------------------------------------------------ prepare and dry runs
def test_prepare_writes_both_requests_and_never_reuses_an_id(tmp_path):
    bench = prepared(tmp_path, "on")
    creq = cd.load_cache_request(RID["on"], bench, EXPECTED)
    assert creq["condition"] == "on" and creq["enable_prefix_caching"] is True and creq["inner"]["arm"] == "A"
    with pytest.raises(FileExistsError):
        cd.prepare("on", bench, RID["on"], inputs=(WL, ITEMS))
    with pytest.raises(ValueError, match="not bound"):
        cd.prepare("off", bench, "r8-A-pcon-20261213T020000Z-cccccc", inputs=(WL, ITEMS))
    with pytest.raises(ValueError, match="unknown cache condition"):
        cd.prepare("True", bench, inputs=(WL, ITEMS))
    assert cd.new_run_id("off", now=0, token="abcdef") == "r8-A-pcoff-19700101T000000Z-abcdef"


def test_dry_run_dispatches_nothing_and_writes_nothing(tmp_path):
    bench = prepared(tmp_path, "off")
    remote = Remote(tmp_path / "volume")
    before = snapshot(bench)
    assert cd.dispatch(RID["off"], remote, execute=False, out_root=bench, expected=EXPECTED) is None
    assert remote.n == 0 and snapshot(bench) == before and not (tmp_path / "volume").exists()


def test_historical_runs_and_tampered_requests_are_refused(tmp_path):
    bench = tmp_path / "bench"
    drv.prepare("A", bench, "r8-A-20261213T000000Z-dddddd", inputs=(WL, ITEMS))
    with pytest.raises(ValueError, match="not a cache-study run"):
        cd.load_cache_request("r8-A-20261213T000000Z-dddddd", bench, EXPECTED)
    bench = prepared(tmp_path, "on")
    p = bench / RID["on"] / "cache_request.json"
    creq = json.loads(p.read_text(encoding="utf-8"))
    for mutate, match in [
        (lambda r: r.update(enable_prefix_caching="true"), "as a bool"),
        (lambda r: r.update(condition="off", enable_prefix_caching=False), "not bound"),
        (lambda r: r["inner"].update(created_unix=2.0), "disagree"),
        (lambda r: r["inner"]["conversations"].reverse(), "workload sha256"),
    ]:
        bad = json.loads(json.dumps(creq))
        mutate(bad)
        p.write_text(json.dumps(bad), encoding="utf-8")
        with pytest.raises(ValueError, match=match):
            cd.load_cache_request(RID["on"], bench, EXPECTED)


# ------------------------------------------------------------------ the full synthetic ON/OFF exercise
def test_full_synthetic_on_off_dispatch_score_and_compare(tmp_path):
    bench, volume = executed(tmp_path)
    for c in ("on", "off"):
        d = bench / RID[c]
        assert {x.name for x in d.iterdir()} == {
            "request.json",
            "cache_request.json",
            "dispatch.json",
            "client.json",
            "raw.json",
            "condition_evidence.json",
        }
        ev = json.loads((d / "condition_evidence.json").read_text(encoding="utf-8"))
        assert ev["condition"] == c and "inner" not in ev
        assert json.loads((d / "raw.json").read_text(encoding="utf-8")) == json.loads(
            cc.inner_raw_path(volume, RID[c]).read_text(encoding="utf-8")
        )
        s = cd.score(RID[c], bench, inputs=INPUTS, expected=EXPECTED)
        assert s["condition"] == c and s["quality"]["bs143-rep1"]["in_range"] == 143
    before = snapshot(bench, volume)
    res = cd.compare(RID["on"], RID["off"], bench, inputs=INPUTS, expected=EXPECTED)
    assert snapshot(bench, volume) == before  # compare writes nothing
    # hand-checkable synthetic ratios: wall = calls * 0.010 + 143 * (0.001 on | 0.004 off)
    want = {"1": (1.573, 2.002), "8": (0.323, 0.752), "32": (0.193, 0.622), "143": (0.153, 0.582)}
    for bs, (w_on, w_off) in want.items():
        assert res["secondary"]["ratio_on_over_off_by_batch"][bs] == pytest.approx(w_off / w_on, rel=1e-9)
    assert res["primary"]["ratio_on_over_off"] == pytest.approx(0.622 / 0.193, rel=1e-9)
    assert res["primary"]["on_requests_per_s"]["median"] == pytest.approx(143 / 0.193, rel=1e-9)
    sing = res["secondary"]["singleton_s"]
    assert sing["on"]["measured_by_pass"]["bs1-rep2"]["p95"] == pytest.approx(0.011)
    assert set(sing["on"]["measured_by_pass"]) == {"bs1-rep1", "bs1-rep2", "bs1-rep3"}
    assert sing["off"]["excluded_calibration_by_pass"]["warmup"]["p95"] == pytest.approx(0.014)
    assert sing["off"]["measured_median_of_pass_p50"] == pytest.approx(0.014)
    assert res["secondary"]["provider_s_median_by_batch"]["off"]["32"] == pytest.approx(0.622)
    between = res["secondary"]["stability"]["between_conditions_on_vs_off"]
    assert {v["identical"] for v in between["by_pass"].values()} == {143} and len(between["by_pass"]) == 12
    assert "warmup" not in between["by_pass"]  # calibration is never a measured pass
    assert res["secondary"]["paired_off_minus_on"]["n"] == 143  # every synthetic item is scored
    assert res["secondary"]["paired_off_minus_on"]["diff"] == 0.0
    load = res["load_reported_separately"]
    assert load["on"]["engine_init_s"] == 5.0 and load["off"]["engine_init_s"] == 5.0
    assert load["on"]["first_singleton_s"] == pytest.approx(0.011)
    assert load["off"]["first_singleton_s"] == pytest.approx(0.014)
    assert res["effective_enable_prefix_caching"] == {"on": True, "off": False}
    with pytest.raises(ValueError, match="run_on = on"):
        cd.compare(RID["off"], RID["on"], bench, inputs=INPUTS, expected=EXPECTED)
    with pytest.raises(ValueError, match="two different runs"):
        cd.compare(RID["on"], RID["on"], bench, inputs=INPUTS, expected=EXPECTED)


def test_partial_batches_are_measured_as_partial_calls(tmp_path):
    from eval import r8_cache_analysis as an

    bench, _ = executed(tmp_path)
    _, raw = cd.adopted(RID["on"], bench, EXPECTED)
    fills = {r["label"]: r["call_fills"] for r in an.pass_rows(raw)}
    assert fills["bs8-rep1"] == [7, 8] and fills["bs32-rep2"] == [15, 32] and fills["bs143-rep3"] == [143]


def test_duplicate_dispatch_is_refused_locally_and_remotely(tmp_path):
    bench, volume = executed(tmp_path)
    remote = Remote(volume)
    with pytest.raises(FileExistsError):
        cd.dispatch(RID["on"], remote, execute=True, out_root=bench, expected=EXPECTED)
    assert remote.n == 0
    with pytest.raises(FileExistsError):  # even a second launch from another checkout stops at the manifest
        remote(cd.load_cache_request(RID["on"], bench, EXPECTED))
    assert not (bench / RID["on"] / "summary.json").exists()


def test_a_remote_that_returns_the_wrong_condition_is_not_adopted(tmp_path):
    bench = prepared(tmp_path, "on")
    volume = tmp_path / "volume"

    def lying(creq):
        env = Remote(volume)(creq)
        env["condition"] = "off"
        return env

    with pytest.raises(ValueError, match="condition"):
        cd.dispatch(RID["on"], lying, execute=True, out_root=bench, clock=SimClock(), expected=EXPECTED)
    d = bench / RID["on"]
    assert not (d / "raw.json").exists() and not (d / "condition_evidence.json").exists()
    assert "condition" in json.loads((d / "client.json").read_text(encoding="utf-8"))["error"]


# ------------------------------------------------------------------ interrupted client and recovery
def test_interrupted_client_recovers_from_the_volume_without_relaunch(tmp_path):
    bench, volume = prepared(tmp_path, "on", "off"), tmp_path / "volume"
    lost = Remote(volume, lose_client=True)
    with pytest.raises(ConnectionError):
        cd.dispatch(RID["off"], lost, execute=True, out_root=bench, clock=SimClock(), expected=EXPECTED)
    with pytest.raises(FileExistsError):
        cd.dispatch(RID["off"], lost, execute=True, out_root=bench, expected=EXPECTED)
    assert lost.n == 1
    with pytest.raises(ValueError, match="no raw.json"):
        cd.score(RID["off"], bench, inputs=INPUTS, write=False, expected=EXPECTED)
    raw, man, env = volume_files(volume, RID["off"])
    assert cd.recover(RID["off"], raw, man, env, bench, EXPECTED)["written"] == list(cd.RECOVER_FILES)
    before = snapshot(bench)
    again = cd.recover(RID["off"], raw, man, env, bench, EXPECTED)  # idempotent: nothing to fill
    assert again["written"] == [] and again["present"] == list(cd.RECOVER_FILES)
    assert snapshot(bench) == before and lost.n == 1
    assert cd.score(RID["off"], bench, inputs=INPUTS, write=False, expected=EXPECTED)["condition"] == "off"
    cd.dispatch(RID["on"], Remote(volume), execute=True, out_root=bench, clock=SimClock(), expected=EXPECTED)
    assert (
        cd.compare(RID["on"], RID["off"], bench, inputs=INPUTS, expected=EXPECTED)["primary"][
            "ratio_on_over_off"
        ]
        > 1
    )


def test_recovery_with_only_the_manifest_and_raw(tmp_path):
    bench, volume = prepared(tmp_path, "on"), tmp_path / "volume"
    with pytest.raises(ConnectionError):
        cd.dispatch(
            RID["on"], Remote(volume, lose_client=True), execute=True, out_root=bench, expected=EXPECTED
        )
    raw, man, env = volume_files(volume, RID["on"])
    assert cd.recover(RID["on"], raw, man, None, bench, EXPECTED)["written"] == [
        "remote_condition.json",
        "raw.json",
    ]
    with pytest.raises(ValueError, match="manifest alone is not enough"):  # partial: kept, never scored
        cd.adopted(RID["on"], bench, EXPECTED)
    assert cd.recover(RID["on"], raw, man, env, bench, EXPECTED)["written"] == ["condition_evidence.json"]
    creq, adopted = cd.adopted(RID["on"], bench, EXPECTED)
    assert adopted["settings"]["effective"]["enable_prefix_caching"] is True


def test_cross_condition_and_tampered_recovery_is_rejected_before_any_write(tmp_path):
    bench, volume = prepared(tmp_path, "on", "off"), tmp_path / "volume"
    for c in ("on", "off"):
        with pytest.raises(ConnectionError):
            cd.dispatch(
                RID[c], Remote(volume, lose_client=True), execute=True, out_root=bench, expected=EXPECTED
            )
    on, off = volume_files(volume, RID["on"]), volume_files(volume, RID["off"])
    before = snapshot(bench)
    cases = [
        ((off[0], on[1], on[2]), "another run"),  # the OFF raw for the ON run
        ((on[0], off[1], on[2]), "manifest"),  # the OFF manifest
        ((on[0], on[1], off[2]), "differs from the request"),  # the OFF envelope
    ]
    for files, match in cases:
        with pytest.raises(ValueError, match=match):
            cd.recover(RID["on"], *files, bench, EXPECTED)
    raw = json.loads(on[0].read_text(encoding="utf-8"))
    raw["settings"]["effective"]["enable_prefix_caching"] = False  # an ON raw that claims OFF
    flipped = tmp_path / "flipped.json"
    flipped.write_text(json.dumps(raw), encoding="utf-8")
    with pytest.raises(ValueError, match="persisted evidence"):
        cd.recover(RID["on"], flipped, on[1], None, bench, EXPECTED)
    raw["settings"]["effective"]["enable_prefix_caching"] = "True"  # a string boolean
    flipped.write_text(json.dumps(raw), encoding="utf-8")
    with pytest.raises(ValueError, match="persisted evidence"):
        cd.recover(RID["on"], flipped, on[1], None, bench, EXPECTED)
    raw["settings"]["effective"]["enable_prefix_caching"] = True
    raw["passes"][5]["replies"][3]["text"] = "edited"
    flipped.write_text(json.dumps(raw), encoding="utf-8")
    with pytest.raises(ValueError, match="payload differs"):
        cd.recover(RID["on"], flipped, on[1], on[2], bench, EXPECTED)
    assert snapshot(bench) == before  # nothing was written by any rejected recovery


def test_adopted_runs_are_rechecked_at_score_and_compare(tmp_path):
    bench, _ = executed(tmp_path)
    p = bench / RID["off"] / "raw.json"
    raw = json.loads(p.read_text(encoding="utf-8"))
    raw["settings"]["effective"]["enable_prefix_caching"] = True
    p.write_text(json.dumps(raw), encoding="utf-8")
    with pytest.raises(ValueError, match="persisted evidence"):
        cd.score(RID["off"], bench, inputs=INPUTS, write=False, expected=EXPECTED)
    with pytest.raises(ValueError, match="persisted evidence"):
        cd.compare(RID["on"], RID["off"], bench, inputs=INPUTS, expected=EXPECTED)
    q = bench / RID["on"] / "condition_evidence.json"
    ev = json.loads(q.read_text(encoding="utf-8"))
    ev["condition"] = "off"
    q.write_text(json.dumps(ev), encoding="utf-8")
    with pytest.raises(ValueError, match="condition_evidence.json: condition evidence condition"):
        cd.adopted(RID["on"], bench, EXPECTED)


def test_failed_remote_run_is_kept_for_diagnosis_but_never_scored(tmp_path):
    bench, volume = prepared(tmp_path, "off"), tmp_path / "volume"
    with pytest.raises(cc.CacheSettingError):
        cd.dispatch(
            RID["off"], Remote(volume, effective=True), execute=True, out_root=bench, expected=EXPECTED
        )
    raw, man, env = volume_files(volume, RID["off"])
    cd.recover(RID["off"], raw, man, env, bench, EXPECTED)
    assert json.loads((bench / RID["off"] / "raw.json").read_text(encoding="utf-8"))["status"] == "failed"
    with pytest.raises(ValueError, match="did not finish"):
        cd.score(RID["off"], bench, inputs=INPUTS, write=False, expected=EXPECTED)


def test_synthetic_and_real_runs_are_never_compared(tmp_path, monkeypatch):
    monkeypatch.setattr(core, "versions", lambda: dict(cc.N10C_RUNTIME))
    bench, volume = prepared(tmp_path, "on", "off"), tmp_path / "volume"
    cd.dispatch(RID["on"], Remote(volume, synthetic=True), execute=True, out_root=bench, expected=EXPECTED)
    cd.dispatch(RID["off"], Remote(volume, synthetic=False), execute=True, out_root=bench, expected=EXPECTED)
    with pytest.raises(ValueError, match="synthetic run with a real one"):
        cd.compare(RID["on"], RID["off"], bench, inputs=INPUTS, expected=EXPECTED)


def test_real_runs_with_different_versions_are_not_compared(tmp_path, monkeypatch):
    bench, volume = prepared(tmp_path, "on", "off"), tmp_path / "volume"
    for c, v in (("on", "0.34.0"), ("off", "0.35.0")):
        monkeypatch.setattr(core, "versions", lambda v=v: {**cc.N10C_RUNTIME, "vllm": v})
        cd.dispatch(RID[c], Remote(volume, synthetic=False), execute=True, out_root=bench, expected=EXPECTED)
    with pytest.raises(ValueError, match="versions"):
        cd.compare(RID["on"], RID["off"], bench, inputs=INPUTS, expected=EXPECTED)


def test_cache_out_root_is_apart_from_the_historical_bench_root():
    assert cd.CACHE_OUT != drv.BENCH_OUT and cd.CACHE_OUT.name == "r8-cache-runs"
    assert Path(cc.inner_root(Path("/runs"))).as_posix() == "/runs/r8-cache"


def test_incomplete_or_repinned_results_are_never_adopted(tmp_path):
    bench, volume = prepared(tmp_path, "on"), tmp_path / "volume"
    with pytest.raises(ConnectionError):
        cd.dispatch(
            RID["on"], Remote(volume, lose_client=True), execute=True, out_root=bench, expected=EXPECTED
        )
    raw_p, man, _ = volume_files(volume, RID["on"])
    for mutate, match in [
        (lambda r: r.update(passes=r["passes"][:-1]), "14 expected"),
        (lambda r: r["spec"].update(revision="0" * 40), "pins or plan"),
        (lambda r: r["calibration"]["token_sha256"].pop(), "incomplete"),
    ]:
        raw = json.loads(raw_p.read_text(encoding="utf-8"))
        mutate(raw)
        bad = tmp_path / "bad.json"
        bad.write_text(json.dumps(raw), encoding="utf-8")
        with pytest.raises(ValueError, match=match):
            cd.recover(RID["on"], bad, man, None, bench, EXPECTED)
    assert not (bench / RID["on"] / "raw.json").exists()
