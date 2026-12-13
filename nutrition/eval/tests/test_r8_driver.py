"""R8 local driver (eval/r8_driver.py): prepare, client result, recovery, scoring, comparison.

Synthetic workload, fake engine and fake NVML; timings are synthetic clock ticks. One test uses the
real frozen workload and is skipped when the local catalog is absent. Nothing reads or writes
eval/cache, and nothing calls Modal.
"""

import json
import pickle
from pathlib import Path

import pytest

from eval import r8_bench as rb
from eval import r8_driver as drv
from eval.tests.test_r8_bench import ENTRIES, VOCAB, item, trace
from eval.tests.test_r8_core import Clock, FakeLLM, FakeNVML, class_refs, encode, make_container_only
from serve import r8_bench_core as core


@pytest.fixture(scope="module")
def synth():
    """143 distinct one-food phrases (zero-shot builder: no retriever) and their scored items."""
    rows = [trace(f"p{i:03d}", [item(f"egg style {i}", 2.0, None, [2, 1])]) for i in range(143)]
    wl = rb.build_workload(rows, ENTRIES, VOCAB, few_shot=False)
    items = [{"id": f"p{i:03d}", "category": "count", "rule": "fdc20", "expect_status": "ok",
              "kcal_range": [113, 176], "kcal_ref": 143} for i in range(143)]  # fmt: skip
    expected = {**rb.R8_EXPECTED, "sha256": wl.digest(), "unique": 143}
    return wl, items, expected


def run_remote(wl, run_id, volume: Path, reply='{"pick": 1, "portion": "a"}', **kw):
    """The container side, simulated: run_arm writing to a fake Volume root."""
    llm = FakeLLM(reply=lambda c: reply, **kw)
    return core.run_arm("A" if "-A-" in run_id else "B", run_id, wl.conversations, wl.digest(), 143,
                        lambda spec: (llm, None), volume, nvml=FakeNVML(), clock=Clock(),
                        synthetic=True)  # fmt: skip


@pytest.fixture(autouse=True)
def no_cache_access(monkeypatch):
    from pipeline import llm

    monkeypatch.setattr(
        rb, "replay_from_cache", lambda *a, **k: pytest.fail("the driver must not read eval/cache")
    )
    monkeypatch.setattr(llm.Cached, "batch", lambda *a, **k: pytest.fail("no reply cache"))
    before = sorted((p.name, p.stat().st_size, p.stat().st_mtime_ns) for p in llm.CACHE_DIR.glob("*"))
    yield
    after = sorted((p.name, p.stat().st_size, p.stat().st_mtime_ns) for p in llm.CACHE_DIR.glob("*"))
    assert after == before


def test_prepare_writes_one_request_and_never_reuses_a_run_id(synth, tmp_path):
    wl, items, expected = synth
    path = drv.prepare("A", tmp_path, "r8-A-p1", inputs=(wl, items))
    req = json.loads(path.read_text(encoding="utf-8"))
    assert req["n"] == 143 and req["sha256"] == wl.digest() and req["spec"] == core.ARMS["A"]
    assert req["plan"] == core.PLAN
    assert drv.load_request("r8-A-p1", tmp_path, expected)["arm"] == "A"
    with pytest.raises(FileExistsError):
        drv.prepare("A", tmp_path, "r8-A-p1", inputs=(wl, items))
    with pytest.raises(ValueError, match="unknown arm"):
        drv.prepare("C", tmp_path, "r8-C-p1", inputs=(wl, items))


def test_load_request_rejects_a_changed_workload(synth, tmp_path):
    wl, items, expected = synth
    path = drv.prepare("A", tmp_path, "r8-A-p2", inputs=(wl, items))
    req = json.loads(path.read_text(encoding="utf-8"))
    req["conversations"][0][-1]["content"] += " "
    path.write_text(json.dumps(req), encoding="utf-8")
    with pytest.raises(ValueError, match="invalid R8 request: workload sha256"):
        drv.load_request("r8-A-p2", tmp_path, expected)
    with pytest.raises(ValueError, match="invalid R8 request"):
        drv.load_request("r8-A-p2", tmp_path)  # the real frozen digest never matches a synthetic set


def test_lost_client_recovery_scoring_and_no_overwrite(synth, tmp_path):
    wl, items, expected = synth
    bench, volume = tmp_path / "bench", tmp_path / "volume"
    drv.prepare("A", bench, "r8-A-r1", inputs=(wl, items))
    run_remote(wl, "r8-A-r1", volume)  # the client "disconnects": no save_client_result
    remote_raw = core.raw_path(volume, "r8-A-r1")
    drv.recover("r8-A-r1", remote_raw, bench, expected)
    with pytest.raises(FileExistsError):
        drv.recover("r8-A-r1", remote_raw, bench, expected)
    s = drv.score_run("r8-A-r1", bench, inputs=(wl, items, ENTRIES), expected=expected)
    assert s["synthetic"] is True and s["client_wall_s"] == "unavailable"
    assert set(s["quality"]) == {"warmup", *(f"bs{b}-rep{r}" for r in (1, 2, 3) for b in (1, 8, 32, 143))}
    assert "first-singleton" not in s["quality"]
    q = s["quality"]["bs143-rep1"]
    assert (
        q["scored"] == 143
        and q["numeric_kcal"] == 143
        and q["in_range"] == 143
        and q["finish"] == {"stop": 143}
    )
    assert s["determinism"]["conversations_identical_across_all_measured"] == 143
    tl = s["throughput_and_latency"]
    assert set(tl) == {"1", "8", "32", "143"} and all(v["passes"] == 3 for v in tl.values())
    assert (
        "inprocess_chat_latency_s_by_pass" in tl["1"] and "inprocess_chat_latency_s_by_pass" not in tl["143"]
    )
    assert (bench / "r8-A-r1" / "summary.json").exists()
    with pytest.raises(FileExistsError):
        drv.score_run("r8-A-r1", bench, inputs=(wl, items, ENTRIES), expected=expected)


def test_client_result_keeps_wall_time_and_raw(synth, tmp_path):
    wl, items, expected = synth
    bench, volume = tmp_path / "bench", tmp_path / "volume"
    drv.prepare("B", bench, "r8-B-c1", inputs=(wl, items))
    raw = run_remote(wl, "r8-B-c1", volume)
    drv.save_client_result("r8-B-c1", raw, 321.5, None, bench, expected)
    assert json.loads((bench / "r8-B-c1" / "client.json").read_text())["client_wall_s"] == 321.5
    s = drv.score_run("r8-B-c1", bench, inputs=(wl, items, ENTRIES), expected=expected, write=False)
    assert s["client_wall_s"] == 321.5 and s["arm"] == "B"


def test_failed_remote_run_is_recorded_but_never_scored(synth, tmp_path):
    wl, items, expected = synth
    bench, volume = tmp_path / "bench", tmp_path / "volume"
    drv.prepare("A", bench, "r8-A-f1", inputs=(wl, items))
    with pytest.raises(RuntimeError):
        run_remote(wl, "r8-A-f1", volume, fail_at=3)
    drv.save_client_result("r8-A-f1", None, 12.0, "RuntimeError: engine died", bench, expected)
    drv.recover("r8-A-f1", core.raw_path(volume, "r8-A-f1"), bench, expected)
    with pytest.raises(ValueError, match="did not finish"):
        drv.score_run("r8-A-f1", bench, inputs=(wl, items, ENTRIES), expected=expected)


def test_raw_from_another_run_or_misaligned_replies_is_rejected(synth, tmp_path):
    wl, items, expected = synth
    bench, volume = tmp_path / "bench", tmp_path / "volume"
    drv.prepare("A", bench, "r8-A-m1", inputs=(wl, items))
    drv.prepare("A", bench, "r8-A-m2", inputs=(wl, items))
    run_remote(wl, "r8-A-m1", volume)
    with pytest.raises(ValueError, match="another run"):
        drv.recover("r8-A-m2", core.raw_path(volume, "r8-A-m1"), bench, expected)
    raw = json.loads(core.raw_path(volume, "r8-A-m1").read_text())
    p = next(x for x in raw["passes"] if x["label"] == "bs143-rep2")
    p["replies"][0], p["replies"][1] = p["replies"][1], p["replies"][0]
    tampered = tmp_path / "tampered.json"
    tampered.write_text(json.dumps(raw), encoding="utf-8")
    with pytest.raises(ValueError, match="not aligned with the workload"):  # rejected at adoption (N09b)
        drv.recover("r8-A-m1", tampered, bench, expected)
    assert not (bench / "r8-A-m1" / "raw.json").exists()


def test_invalid_timing_in_a_raw_result_is_rejected(synth, tmp_path):
    wl, items, expected = synth
    bench, volume = tmp_path / "bench", tmp_path / "volume"
    drv.prepare("A", bench, "r8-A-t1", inputs=(wl, items))
    run_remote(wl, "r8-A-t1", volume)
    raw = json.loads(core.raw_path(volume, "r8-A-t1").read_text())
    calls = next(x for x in raw["passes"] if x["label"] == "bs8-rep1")["calls"]
    calls[1]["start"] = calls[0]["start"]  # overlaps the previous call
    bad = tmp_path / "bad.json"
    bad.write_text(json.dumps(raw), encoding="utf-8")
    with pytest.raises(ValueError, match="regressed"):  # rejected at adoption (N09b)
        drv.recover("r8-A-t1", bad, bench, expected)
    assert not (bench / "r8-A-t1" / "raw.json").exists()


def test_compare_two_arms_on_one_pass(synth, tmp_path):
    wl, items, expected = synth
    bench, volume = tmp_path / "bench", tmp_path / "volume"
    for rid, reply in (("r8-A-x1", '{"pick": 1, "portion": "a"}'), ("r8-B-x1", '{"pick": "none"}')):
        drv.prepare(rid.split("-")[1], bench, rid, inputs=(wl, items))
        run_remote(wl, rid, volume, reply=reply)
        drv.recover(rid, core.raw_path(volume, rid), bench, expected)
    inp = (wl, items, ENTRIES)
    c = drv.compare_runs("r8-A-x1", "r8-B-x1", out_root=bench, inputs=inp, expected=expected)
    assert c["n"] == 143 and c["mcnemar"]["a_only"] == 143 and c["mcnemar"]["b_only"] == 0
    with pytest.raises(ValueError, match="no pass"):
        drv.compare_runs(
            "r8-A-x1", "r8-B-x1", label="bs7-rep1", out_root=bench, inputs=inp, expected=expected
        )
    with pytest.raises(ValueError, match="invalid R8 request"):  # trusted constants: synthetic rejected
        drv.compare_runs("r8-A-x1", "r8-B-x1", out_root=bench, inputs=inp)


def test_run_ids_are_unique_and_valid():
    a = drv.new_run_id("A", now=0, token="abc123")
    assert a == "r8-A-19700101T000000Z-abc123"
    core.raw_path(Path("."), a)  # valid
    assert drv.new_run_id("A") != drv.new_run_id("A")


@pytest.mark.skipif(not __import__("pipeline.catalog", fromlist=["x"]).CATALOG_PATH.exists(),
                    reason="local catalog r3 not present")  # fmt: skip
def test_real_frozen_workload_request_has_exact_counts(tmp_path):
    path = drv.prepare("A", tmp_path, "r8-A-real")
    req = drv.load_request("r8-A-real", tmp_path)
    assert path.exists() and req["n"] == 143 and req["sha256"] == rb.R8_EXPECTED["sha256"]
    assert len({rb.conversation_id(c) for c in req["conversations"]}) == 143


# ================================================================ N09b regression tests
def valid_run(synth, tmp_path, rid, reply='{"pick": 1, "portion": "a"}'):
    """A finished synthetic run: request in bench/, raw on the fake Volume (not yet adopted)."""
    wl, items, expected = synth
    bench, volume = tmp_path / "bench", tmp_path / "volume"
    drv.prepare(rid.split("-")[1], bench, rid, inputs=(wl, items))
    run_remote(wl, rid, volume, reply=reply)
    return bench, volume, json.loads(core.raw_path(volume, rid).read_text(encoding="utf-8"))


def put_raw(bench, rid, raw):
    """Place a raw.json directly (bypassing recover), as Codex's probes did."""
    (bench / rid / "raw.json").write_text(json.dumps(raw), encoding="utf-8")


# ---- probe 1: a run id can be claimed only once; the claim is persisted before the engine exists
def test_claim_run_twice_fails(tmp_path):
    core.claim_run(tmp_path, "r8-A-c1", "A")
    with pytest.raises(FileExistsError):
        core.claim_run(tmp_path, "r8-A-c1", "A")
    claim = json.loads((tmp_path / core.BENCH_DIR / "r8-A-c1" / core.CLAIM_FILE).read_text())
    assert claim["run_id"] == "r8-A-c1" and claim["arm"] == "A"


def test_claim_is_committed_before_the_engine_is_built(synth, tmp_path):
    wl, _, _ = synth
    events = []

    def make_engine(spec):
        claim = tmp_path / core.BENCH_DIR / "r8-A-o1" / core.CLAIM_FILE
        events.append(("engine", claim.exists(), events.count(("commit",))))
        return FakeLLM(reply=lambda c: '{"pick": "none"}'), None

    core.run_arm("A", "r8-A-o1", wl.conversations, wl.digest(), 143, make_engine, tmp_path,
                 commit=lambda: events.append(("commit",)), nvml=FakeNVML(), clock=Clock())  # fmt: skip
    assert events[0] == ("commit",) and events[1] == ("engine", True, 1) and events[-1] == ("commit",)


# ---- probe 2: the request is validated against trusted constants, not its own digest
REQ_MUTATIONS = [
    (lambda r: r.update(arm="B"), "not bound to arm B"),  # arm changed, run id still r8-A-
    (lambda r: r.update(n=1), "declared n=1"),  # n=1 with 143 conversations
    (lambda r: r["spec"].update(revision="0" * 40), "spec differs"),
    (lambda r: r["spec"].update(gpu="L4"), "spec differs"),
    (lambda r: r["plan"].update(repeats=2), "plan differs"),
    (lambda r: r.update(schema="r8-request-v0"), "not an R8 request"),
    (lambda r: r.update(run_id="r8-A-other"), "run id"),
    (lambda r: r.update(conversations=r["conversations"][:-1], n=142), "declared n=142"),
    (lambda r: r.update(sha256="f" * 64), "declared ffff"),
]


@pytest.mark.parametrize("mutate,match", REQ_MUTATIONS)
def test_tampered_requests_are_rejected(synth, tmp_path, mutate, match):
    wl, items, expected = synth
    path = drv.prepare("A", tmp_path, "r8-A-q1", inputs=(wl, items))
    req = json.loads(path.read_text(encoding="utf-8"))
    mutate(req)
    path.write_text(json.dumps(req), encoding="utf-8")
    with pytest.raises(ValueError, match=match):
        drv.load_request("r8-A-q1", tmp_path, expected)
    with pytest.raises(ValueError):  # the remote entry runs the same check
        core.validate_request(req, "r8-A-q1", expected)


def test_remote_entry_validates_with_trusted_constants_only():
    import ast

    src = (Path(__file__).resolve().parents[2] / "serve" / "r8_bench_modal.py").read_text(encoding="utf-8")
    tree = ast.parse(src)
    calls = [n for n in ast.walk(tree) if isinstance(n, ast.Call) and getattr(n.func, "attr", None) in
             ("validate_request", "dispatch", "run_arm")]  # fmt: skip
    assert {c.func.attr for c in calls} == {"validate_request", "dispatch", "run_arm"}
    for c in calls:  # no synthetic override reaches the paid path
        assert "expected" not in {k.arg for k in c.keywords}
    vr = next(c for c in calls if c.func.attr == "validate_request")
    assert len(vr.args) == 1
    assert 'R8_EXPECTED["sha256"]' in src and 'R8_EXPECTED["unique"]' in src


# ---- probe 3: a successful raw result must be complete and consistent
def _first(raw, label):
    return next(p for p in raw["passes"] if p["label"] == label)


RAW_MUTATIONS = [
    (lambda r: r["spec"].update(revision="0" * 40), "pins or plan"),  # wrong model revision
    (lambda r: r["passes"].pop(), "14 expected"),  # missing final pass
    (lambda r: r["passes"].append(dict(r["passes"][-1])), "14 expected"),  # extra pass
    (lambda r: r["passes"].insert(2, r["passes"].pop(3)), "14 expected"),  # order swapped
    (lambda r: _first(r, "bs8-rep1").update(batch_size=16), "batch size"),
    (lambda r: _first(r, "warmup").update(warmup=False), "exclusion flag"),
    (lambda r: _first(r, "bs1-rep1").update(warmup=True), "exclusion flag"),
    (lambda r: _first(r, "bs32-rep2")["calls"][-1].update(n=14), "call ranges"),  # partial batch altered
    (lambda r: _first(r, "first-singleton")["replies"][0].update(conv_id="x" * 64), "not aligned"),
    (lambda r: _first(r, "bs143-rep3")["replies"].pop(), "not aligned"),
    (lambda r: _first(r, "bs8-rep2")["calls"][0].update(prompt_tokens=1), "prompt_tokens total"),
    (lambda r: _first(r, "bs8-rep2")["replies"][0].update(completion_tokens=-1), "completion_tokens invalid"),
    (lambda r: _first(r, "bs1-rep1")["replies"][0].update(text=None), "malformed"),
    (lambda r: _first(r, "bs143-rep1")["calls"][0].update(provider_s=99.0), "provider time"),
    (lambda r: _first(r, "bs143-rep1")["calls"][0].update(provider_s=None), "not a finite number"),
    (lambda r: _first(r, "bs32-rep1")["calls"][0].update(start=None), "not a finite number"),
    (lambda r: r.update(engine_init_s=r["engine_init_s"] + 5), "engine init"),
    (lambda r: _first(r, "warmup")["calls"][0].update(start=0.0), "starts before"),  # overlaps the singleton
    (lambda r: r["workload"].update(n=142), "workload differs"),
    (lambda r: r.update(synthetic="yes"), "synthetic flag"),
]


@pytest.mark.parametrize("mutate,match", RAW_MUTATIONS)
def test_malformed_raw_results_are_never_adopted_or_scored(synth, tmp_path, mutate, match):
    wl, items, expected = synth
    bench, volume, raw = valid_run(synth, tmp_path, "r8-A-w1")
    mutate(raw)
    bad = tmp_path / "bad.json"
    bad.write_text(json.dumps(raw), encoding="utf-8")
    with pytest.raises(ValueError, match=match):
        drv.recover("r8-A-w1", bad, bench, expected)
    put_raw(bench, "r8-A-w1", raw)  # even if placed by hand, scoring refuses it
    with pytest.raises(ValueError, match=match):
        drv.score_run("r8-A-w1", bench, inputs=(wl, items, ENTRIES), expected=expected, write=False)


def test_failed_raw_is_kept_for_diagnosis_but_unscoreable(synth, tmp_path):
    wl, items, expected = synth
    bench, volume = tmp_path / "bench", tmp_path / "volume"
    drv.prepare("A", bench, "r8-A-d1", inputs=(wl, items))
    with pytest.raises(RuntimeError):
        run_remote(wl, "r8-A-d1", volume, fail_at=4)
    drv.recover("r8-A-d1", core.raw_path(volume, "r8-A-d1"), bench, expected)
    assert json.loads((bench / "r8-A-d1" / "raw.json").read_text())["status"] == "failed"
    with pytest.raises(ValueError, match="did not finish"):
        drv.score_run("r8-A-d1", bench, inputs=(wl, items, ENTRIES), expected=expected)
    drv.prepare("B", bench, "r8-B-d1", inputs=(wl, items))
    run_remote(wl, "r8-B-d1", volume)
    drv.recover("r8-B-d1", core.raw_path(volume, "r8-B-d1"), bench, expected)
    with pytest.raises(ValueError, match="did not finish"):
        drv.compare_runs("r8-A-d1", "r8-B-d1", out_root=bench, inputs=(wl, items, ENTRIES), expected=expected)


# ---- probe 4: comparisons need two different, valid runs: arm A then arm B, same kind of data
@pytest.fixture
def two_arms(synth, tmp_path):
    wl, items, expected = synth
    bench, volume = tmp_path / "bench", tmp_path / "volume"
    for rid in ("r8-A-v1", "r8-A-v2", "r8-B-v1"):
        drv.prepare(rid.split("-")[1], bench, rid, inputs=(wl, items))
        run_remote(wl, rid, volume)
        drv.recover(rid, core.raw_path(volume, rid), bench, expected)
    return bench, (wl, items, ENTRIES), expected


@pytest.mark.parametrize(
    "a,b,match",
    [
        ("r8-A-v1", "r8-A-v1", "two different runs"),  # Codex's probe: the same run twice
        ("r8-A-v1", "r8-A-v2", "run_b = arm B"),  # same arm
        ("r8-B-v1", "r8-A-v1", "run_a = arm A"),  # swapped
    ],
)
def test_invalid_comparisons_are_rejected(two_arms, a, b, match):
    bench, inp, expected = two_arms
    with pytest.raises(ValueError, match=match):
        drv.compare_runs(a, b, out_root=bench, inputs=inp, expected=expected)


def test_mixed_synthetic_and_real_runs_are_not_compared(two_arms):
    bench, inp, expected = two_arms
    raw = json.loads((bench / "r8-B-v1" / "raw.json").read_text())
    raw["synthetic"] = False
    put_raw(bench, "r8-B-v1", raw)
    with pytest.raises(ValueError, match="synthetic run with a real one"):
        drv.compare_runs("r8-A-v1", "r8-B-v1", out_root=bench, inputs=inp, expected=expected)


def test_compare_validates_raws_even_if_score_never_ran(two_arms):
    bench, inp, expected = two_arms
    raw = json.loads((bench / "r8-B-v1" / "raw.json").read_text())
    raw["passes"].pop()
    put_raw(bench, "r8-B-v1", raw)
    assert not (bench / "r8-B-v1" / "summary.json").exists()
    with pytest.raises(ValueError, match="14 expected"):
        drv.compare_runs("r8-A-v1", "r8-B-v1", out_root=bench, inputs=inp, expected=expected)


def test_valid_a_b_comparison(two_arms):
    bench, inp, expected = two_arms
    c = drv.compare_runs("r8-A-v1", "r8-B-v1", out_root=bench, inputs=inp, expected=expected)
    assert c["n"] == 143 and c["mcnemar"]["a_only"] == c["mcnemar"]["b_only"] == 0


# ---- duplicate dispatch: a local exclusive marker before the remote call
class Counter:
    def __init__(self, synth, volume, bench, interrupt=False):
        self.n, self.synth, self.volume, self.bench, self.interrupt = 0, synth, volume, bench, interrupt

    def __call__(self, req):
        self.n += 1
        assert (self.bench / req["run_id"] / "dispatch.json").exists()  # marker before the remote call
        raw = run_remote(self.synth[0], req["run_id"], self.volume)
        if self.interrupt:
            raise KeyboardInterrupt("client lost")
        return raw


def test_dry_run_dispatches_nothing_and_leaves_no_marker(synth, tmp_path):
    wl, items, expected = synth
    bench = tmp_path / "bench"
    drv.prepare("A", bench, "r8-A-y1", inputs=(wl, items))
    remote = Counter(synth, tmp_path / "volume", bench)
    assert drv.dispatch("r8-A-y1", remote, execute=False, out_root=bench, expected=expected) is None
    assert remote.n == 0 and sorted(x.name for x in (bench / "r8-A-y1").iterdir()) == ["request.json"]


def test_a_run_is_dispatched_at_most_once_from_this_checkout(synth, tmp_path):
    wl, items, expected = synth
    bench = tmp_path / "bench"
    drv.prepare("A", bench, "r8-A-y2", inputs=(wl, items))
    remote = Counter(synth, tmp_path / "volume", bench)
    raw = drv.dispatch("r8-A-y2", remote, execute=True, out_root=bench, clock=Clock(), expected=expected)
    assert raw["status"] == "ok" and remote.n == 1
    assert {x.name for x in (bench / "r8-A-y2").iterdir()} == {
        "request.json",
        "dispatch.json",
        "client.json",
        "raw.json",
    }
    with pytest.raises(FileExistsError, match="never dispatched again"):
        drv.dispatch("r8-A-y2", remote, execute=True, out_root=bench, expected=expected)
    assert remote.n == 1


def test_interrupted_client_cannot_relaunch_and_recovers_from_the_volume(synth, tmp_path):
    wl, items, expected = synth
    bench, volume = tmp_path / "bench", tmp_path / "volume"
    drv.prepare("B", bench, "r8-B-y3", inputs=(wl, items))
    remote = Counter(synth, volume, bench, interrupt=True)
    with pytest.raises(KeyboardInterrupt):
        drv.dispatch("r8-B-y3", remote, execute=True, out_root=bench, clock=Clock(), expected=expected)
    client = json.loads((bench / "r8-B-y3" / "client.json").read_text())
    assert "KeyboardInterrupt" in client["error"] and not (bench / "r8-B-y3" / "raw.json").exists()
    with pytest.raises(FileExistsError):
        drv.dispatch("r8-B-y3", remote, execute=True, out_root=bench, expected=expected)
    assert remote.n == 1
    drv.recover("r8-B-y3", core.raw_path(volume, "r8-B-y3"), bench, expected)  # no new inference
    s = drv.score_run("r8-B-y3", bench, inputs=(wl, items, ENTRIES), expected=expected, write=False)
    assert s["quality"]["bs143-rep1"]["scored"] == 143 and remote.n == 1


def test_marker_left_by_a_crash_before_the_call_still_blocks_relaunch(synth, tmp_path):
    wl, items, expected = synth
    bench = tmp_path / "bench"
    drv.prepare("A", bench, "r8-A-y4", inputs=(wl, items))
    (bench / "r8-A-y4" / "dispatch.json").write_text("{}", encoding="utf-8")  # crashed after the marker
    remote = Counter(synth, tmp_path / "volume", bench)
    with pytest.raises(FileExistsError, match="already dispatched"):
        drv.dispatch("r8-A-y4", remote, execute=True, out_root=bench, expected=expected)
    assert remote.n == 0


# ================================================================ N10b: calibration evidence, legacy, A/B
def _cal(r):
    return r["calibration"]


CAL_MUTATIONS = [
    (lambda r: r.pop("calibration"), "calibration record missing"),
    (lambda r: _cal(r).update(protocol="r8-protocol-v1"), "calibration record missing"),
    (lambda r: _cal(r)["conv_ids"].reverse(), "calibration record missing"),
    (lambda r: _cal(r)["token_sha256"].pop(), "incomplete"),
    (lambda r: _cal(r)["token_sha256"].__setitem__(3, "z" * 64), "malformed"),
    (lambda r: _cal(r)["token_sha256"].__setitem__(3, _cal(r)["token_sha256"][4]), "not distinct"),
    (lambda r: _cal(r).update(distinct=142), "not distinct"),
    (lambda r: _cal(r)["lengths"].__setitem__(0, 0), "lengths are invalid"),
    (lambda r: _cal(r)["token_sha256"].__setitem__(7, "0" * 64), "token evidence"),  # replies disagree
    (lambda r: _first(r, "bs8-rep3")["replies"][7].update(prompt_token_sha256="0" * 64), "token evidence"),
    (lambda r: _first(r, "first-singleton")["replies"][0].pop("prompt_token_sha256"), "token evidence"),
    (lambda r: _first(r, "warmup")["replies"][9].update(prompt_tokens=7), "token evidence"),
]


@pytest.mark.parametrize("mutate,match", CAL_MUTATIONS)
def test_tampered_calibration_evidence_is_never_adopted_or_scored(synth, tmp_path, mutate, match):
    wl, items, expected = synth
    bench, volume, raw = valid_run(synth, tmp_path, "r8-A-cal1")
    mutate(raw)
    bad = tmp_path / "bad.json"
    bad.write_text(json.dumps(raw), encoding="utf-8")
    with pytest.raises(ValueError, match=match):
        drv.recover("r8-A-cal1", bad, bench, expected)
    put_raw(bench, "r8-A-cal1", raw)
    with pytest.raises(ValueError, match=match):
        drv.score_run("r8-A-cal1", bench, inputs=(wl, items, ENTRIES), expected=expected, write=False)


def test_legacy_v1_artifact_is_inspectable_but_never_dispatched_reused_or_scored(synth, tmp_path):
    wl, items, expected = synth
    bench = tmp_path / "bench"
    rid = "r8-A-20261213T011618Z-legacy"
    d = bench / rid
    d.mkdir(parents=True)
    req = {
        "schema": "r8-request-v1",
        "run_id": rid,
        "arm": "A",
        "spec": core.ARMS["A"],
        "n": 143,
        "sha256": wl.digest(),
        "conversations": wl.conversations,
        "plan": {
            "first_singleton_index": 0,
            "warmup_batch_size": 143,
            "batch_sizes": [1, 8, 32, 143],
            "repeats": 3,
        },
    }
    raw = {
        "schema": "r8-raw-v1",
        "run_id": rid,
        "arm": "A",
        "status": "failed",
        "engine_init_s": 170.1,
        "error": {"type": "BindingError", "message": "output 0 matches no submitted prompt"},
    }
    for name, obj in (("request.json", req), ("raw.json", raw), ("dispatch.json", {}), ("client.json", {})):
        (d / name).write_text(json.dumps(obj), encoding="utf-8")
    before = {p.name: p.read_bytes() for p in d.iterdir()}
    info = drv.inspect_run(rid, bench)
    assert info["request_protocol"] == "r8-protocol-v1" and info["raw"]["legacy"] is True
    assert info["raw"]["scoreable_schema"] is False and info["raw"]["error"]["type"] == "BindingError"
    with pytest.raises(ValueError, match="not an R8 request"):
        drv.load_request(rid, bench, expected)
    with pytest.raises(ValueError):
        drv.dispatch(rid, lambda r: pytest.fail("never"), execute=True, out_root=bench, expected=expected)
    with pytest.raises(ValueError):
        drv.score_run(rid, bench, inputs=(wl, items, ENTRIES), expected=expected)
    with pytest.raises(FileExistsError):
        drv.prepare("A", bench, rid, inputs=(wl, items))
    assert {p.name: p.read_bytes() for p in d.iterdir()} == before  # untouched


def test_failed_v2_run_keeps_bounded_diagnostics_through_recovery(synth, tmp_path):
    wl, items, expected = synth
    bench, volume = tmp_path / "bench", tmp_path / "volume"
    drv.prepare("B", bench, "r8-B-diag", inputs=(wl, items))
    with pytest.raises(core.BindingError):
        run_remote(wl, "r8-B-diag", volume, mangle=lambda c: [])
    drv.recover("r8-B-diag", core.raw_path(volume, "r8-B-diag"), bench, expected)
    info = drv.inspect_run("r8-B-diag", bench)
    assert (
        info["raw"]["status"] == "failed"
        and info["raw"]["error"]["diagnostics"]["kind"] == "absent-provider-ids"
    )
    assert info["raw"]["error"]["diagnostics"]["stage"] == "first-singleton"
    with pytest.raises(ValueError, match="did not finish"):
        drv.score_run("r8-B-diag", bench, inputs=(wl, items, ENTRIES), expected=expected)


def test_full_synthetic_a_b_dry_run_then_execution(synth, tmp_path):
    """Both arms end to end with a provider whose tokens differ systematically from any local encoder."""
    wl, items, expected = synth
    bench, volume = tmp_path / "bench", tmp_path / "volume"
    rids = {"A": "r8-A-ab1", "B": "r8-B-ab1"}
    calls = {"n": 0}
    replies = {"A": '{"pick": 1, "portion": "a"}', "B": '{"pick": "none"}'}

    def remote(req):
        calls["n"] += 1
        llm = FakeLLM(
            reply=lambda c: replies[req["arm"]], mangle=lambda c: [2, *encode(c), 235], reorder=True
        )
        return core.run_arm(
            req["arm"],
            req["run_id"],
            req["conversations"],
            expected["sha256"],
            143,
            lambda spec: (llm, None),
            volume,
            nvml=FakeNVML(),
            clock=Clock(),
            synthetic=True,
        )

    for arm, rid in rids.items():
        drv.prepare(arm, bench, rid, inputs=(wl, items))
        assert drv.dispatch(rid, remote, execute=False, out_root=bench, expected=expected) is None
    assert calls["n"] == 0 and not any((bench / r / "dispatch.json").exists() for r in rids.values())
    for rid in rids.values():
        raw = drv.dispatch(rid, remote, execute=True, out_root=bench, clock=Clock(), expected=expected)
        assert raw["status"] == "ok" and raw["calibration"]["distinct"] == 143
    assert calls["n"] == 2
    s = {
        arm: drv.score_run(rid, bench, inputs=(wl, items, ENTRIES), expected=expected)
        for arm, rid in rids.items()
    }
    for arm in "AB":
        assert set(s[arm]["throughput_and_latency"]) == {"1", "8", "32", "143"}
        assert all(v["passes"] == 3 for v in s[arm]["throughput_and_latency"].values())
        assert "warmup" in s[arm]["quality"] and "first-singleton" not in s[arm]["quality"]
        assert s[arm]["determinism"]["conversations_identical_across_all_measured"] == 143
    assert (
        s["A"]["quality"]["bs143-rep1"]["in_range"] == 143
        and s["B"]["quality"]["bs143-rep1"]["in_range"] == 0
    )
    c = drv.compare_runs(rids["A"], rids["B"], out_root=bench, inputs=(wl, items, ENTRIES), expected=expected)
    assert (
        c["n"] == 143
        and c["mcnemar"] == {"a_only": 143, "b_only": 0, "p": c["mcnemar"]["p"]}
        and c["diff"] == -1.0
    )
    with pytest.raises(FileExistsError):
        drv.dispatch(rids["A"], remote, execute=True, out_root=bench, expected=expected)
    assert calls["n"] == 2


# ================================================================ N11: result transport through the client
@pytest.fixture
def container_only(tmp_path, monkeypatch):
    return make_container_only(tmp_path, monkeypatch)


def leaky_remote(synth, volume, container_only, monkeypatch, lose_client=False):
    """Container side with container-only str subclasses in versions and settings, then the RPC boundary:
    the client unpickles the returned value without the container module (or the client is lost)."""
    fv = container_only.FakeVersion
    monkeypatch.setattr(core, "versions", lambda: {"vllm": fv("0.34.0"), "torch": fv("2.14.0+cu130")})
    calls = {"n": 0}

    def remote(req):
        calls["n"] += 1
        llm = FakeLLM(reply=lambda c: '{"pick": 1, "portion": "a"}')
        llm.llm_engine.vllm_config.model_config.dtype = fv("torch.bfloat16")
        out = core.run_arm(req["arm"], req["run_id"], req["conversations"], synth[2]["sha256"], 143,
                           lambda spec: (llm, None), volume, nvml=FakeNVML(), clock=Clock())  # fmt: skip
        if lose_client:
            raise ConnectionError("client lost")
        data = pickle.dumps(out)
        assert class_refs(data) == []
        return container_only.client_unpickle(data)

    return remote, calls


def test_direct_client_result_crosses_the_boundary_and_is_scored(
    synth, tmp_path, monkeypatch, container_only
):
    wl, items, expected = synth
    bench, volume, rid = tmp_path / "bench", tmp_path / "volume", "r8-A-t11"
    drv.prepare("A", bench, rid, inputs=(wl, items))
    remote, calls = leaky_remote(synth, volume, container_only, monkeypatch)
    raw = drv.dispatch(rid, remote, execute=True, out_root=bench, clock=Clock(), expected=expected)
    assert calls["n"] == 1 and json.loads((bench / rid / "client.json").read_text())["error"] is None
    local = json.loads((bench / rid / "raw.json").read_text(encoding="utf-8"))
    on_volume = json.loads(core.raw_path(volume, rid).read_text(encoding="utf-8"))
    assert raw == local == on_volume and raw["versions"]["torch"] == "2.14.0+cu130"
    s = drv.score_run(rid, bench, inputs=(wl, items, ENTRIES), expected=expected)
    assert s["synthetic"] is False and s["quality"]["bs143-rep1"]["in_range"] == 143
    assert s["client_wall_s"] != "unavailable"


def test_interrupted_client_recovers_the_same_payload_from_the_volume(
    synth, tmp_path, monkeypatch, container_only
):
    wl, items, expected = synth
    bench, volume, rid = tmp_path / "bench", tmp_path / "volume", "r8-B-t11"
    drv.prepare("B", bench, rid, inputs=(wl, items))
    remote, calls = leaky_remote(synth, volume, container_only, monkeypatch, lose_client=True)
    with pytest.raises(ConnectionError):
        drv.dispatch(rid, remote, execute=True, out_root=bench, clock=Clock(), expected=expected)
    assert "ConnectionError" in json.loads((bench / rid / "client.json").read_text())["error"]
    with pytest.raises(FileExistsError):
        drv.dispatch(rid, remote, execute=True, out_root=bench, expected=expected)
    drv.recover(rid, core.raw_path(volume, rid), bench, expected)
    assert calls["n"] == 1
    local = json.loads((bench / rid / "raw.json").read_text(encoding="utf-8"))
    assert local == json.loads(core.raw_path(volume, rid).read_text(encoding="utf-8"))
    s = drv.score_run(rid, bench, inputs=(wl, items, ENTRIES), expected=expected, write=False)
    assert s["quality"]["bs143-rep1"]["in_range"] == 143
