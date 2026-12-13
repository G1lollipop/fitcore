"""R8 prefix-caching study, N12b: cross-condition validity, full envelope checks, resumable recovery
and the secondary outcomes, against the simulated engine of test_r8_cache_core.

Synthetic ticks and synthetic replies only. Nothing reads or writes eval/cache, calls Modal or the
network, or touches a sealed set; every file goes to pytest temporary directories.
"""

import hashlib
import json

import pytest

from eval import r8_cache_analysis as an
from eval import r8_cache_driver as cd
from eval import r8_driver as drv
from eval.tests.test_r8_cache_core import EXPECTED, REPLY, SimClock, snapshot
from eval.tests.test_r8_cache_driver import INPUTS, RID, Remote, executed, prepared, volume_files
from serve import r8_bench_core as core
from serve import r8_cache_core as cc

WALNUT_CUP = '{"pick": 2, "portion": "a"}'  # different food: walnuts, 2 cups -> out of range
WALNUT_OZ = '{"pick": 2, "portion": "b"}'  # walnuts, 2 oz: same food as WALNUT_CUP, other grams
TEXT_ONLY = '{"pick": 1, "portion": "x"}'  # parses to the same egg, grams and kcal as REPLY


@pytest.fixture(autouse=True)
def no_cache_access(monkeypatch):
    from eval import r8_bench as rb
    from pipeline import llm

    monkeypatch.setattr(rb, "replay_from_cache", lambda *a, **k: pytest.fail("must not read eval/cache"))
    monkeypatch.setattr(llm.Cached, "batch", lambda *a, **k: pytest.fail("no reply cache"))


def read(p):
    return json.loads(p.read_text(encoding="utf-8"))


def write(p, obj):
    p.write_text(json.dumps(obj, indent=1), encoding="utf-8")


# ------------------------------------------------------------------ 1. calibration across conditions
def forge_calibration(raw, k, sha=None, delta_len=0):
    """An internally valid raw result whose provider tokens for conversation k differ: the calibration
    digest (and length), every reply's evidence for k, and the affected call totals."""
    sha = sha or hashlib.sha256(f"forged-{k}".encode()).hexdigest()
    cal = raw["calibration"]
    cal["token_sha256"][k] = sha
    cal["lengths"][k] += delta_len
    for p in raw["passes"]:
        if k >= len(p["replies"]):
            continue
        p["replies"][k]["prompt_token_sha256"] = sha
        p["replies"][k]["prompt_tokens"] += delta_len
        for c in p["calls"]:
            if c["first"] <= k < c["first"] + c["n"]:
                c["prompt_tokens"] += delta_len
    return raw


def forge_off_run(bench, ks, delta_len=0):
    d = bench / RID["off"]
    raw = read(d / "raw.json")
    for k in ks:
        forge_calibration(raw, k, delta_len=delta_len)
    write(d / "raw.json", raw)
    ev = read(d / "condition_evidence.json")
    ev["inner_sha256"] = cc.payload_sha256(raw)  # the envelope evidence names the forged payload
    write(d / "condition_evidence.json", ev)


@pytest.mark.parametrize("k,delta_len", [(5, 0), (0, 0), (142, 3)])
def test_self_consistent_off_run_with_other_calibration_is_refused_before_any_ratio(tmp_path, k, delta_len):
    bench, volume = executed(tmp_path)
    forge_off_run(bench, [k], delta_len)
    creq, raw = cd.adopted(RID["off"], bench, EXPECTED)  # internally valid on its own
    assert cd.score(RID["off"], bench, inputs=INPUTS, write=False, expected=EXPECTED)["condition"] == "off"
    before = snapshot(bench, volume)
    with pytest.raises(ValueError, match="calibrations differ") as e:
        cd.compare(RID["on"], RID["off"], bench, inputs=INPUTS, expected=EXPECTED)
    diag = json.loads(str(e.value).split(": ", 1)[1])
    assert diag["differing_positions"] == 1 and diag["first"][0]["index"] == k and not diag["truncated"]
    assert diag["fields"] == (["token_sha256", "lengths"] if delta_len else ["token_sha256"])
    assert snapshot(bench, volume) == before


def test_calibration_diagnostic_is_bounded(tmp_path):
    bench, _ = executed(tmp_path)
    forge_off_run(bench, range(20, 60))
    with pytest.raises(ValueError, match="calibrations differ") as e:
        cd.compare(RID["on"], RID["off"], bench, inputs=INPUTS, expected=EXPECTED)
    diag = json.loads(str(e.value).split(": ", 1)[1])
    assert diag["differing_positions"] == 40 and diag["truncated"] is True
    assert [r["index"] for r in diag["first"]] == [20, 21, 22, 23, 24] and len(str(e.value)) < 2000
    assert all(len(r["sha_on"]) == 12 and len(r["sha_off"]) == 12 for r in diag["first"])


def test_calibration_mismatch_on_ids_or_length_is_reported():
    a = {"conv_ids": ["x", "y"], "token_sha256": ["a" * 64, "b" * 64], "lengths": [3, 4]}
    assert cc.calibration_mismatch(a, json.loads(json.dumps(a))) is None
    b = {"conv_ids": ["x"], "token_sha256": ["a" * 64], "lengths": [3]}
    d = cc.calibration_mismatch(a, b)
    assert d["n_on"] == 2 and d["n_off"] == 1 and d["differing_positions"] == 1
    assert d["first"][0] == {
        "index": 1, "conv_id_on": "y", "conv_id_off": None, "sha_on": "b" * 12, "sha_off": None,
        "len_on": 4, "len_off": None,
    }  # fmt: skip
    assert set(d["fields"]) == {"conv_ids", "token_sha256", "lengths"}


# ------------------------------------------------------------------ 1b. runtime against the planned pins
def real_pair(tmp_path, monkeypatch, versions_on, versions_off=None):
    bench, volume = prepared(tmp_path, "on", "off"), tmp_path / "volume"
    for c, v in (("on", versions_on), ("off", versions_off or versions_on)):
        monkeypatch.setattr(core, "versions", lambda v=v: dict(v))
        cd.dispatch(RID[c], Remote(volume, synthetic=False), execute=True, out_root=bench, expected=EXPECTED)
    return bench


def test_real_runs_on_the_planned_runtime_compare(tmp_path, monkeypatch):
    bench = real_pair(tmp_path, monkeypatch, cc.N10C_RUNTIME)
    res = cd.compare(RID["on"], RID["off"], bench, inputs=INPUTS, expected=EXPECTED)
    assert res["validity"]["runtime_checked_against_pins"] is True
    assert res["environment"]["deviations_from_n10c_arm_a"] == {"on": {}, "off": {}}
    assert res["environment"]["on"]["nvml_device_uuid"] == "GPU-sim"
    assert res["environment"]["off"]["effective_settings"]["num_gpu_blocks"] == 100


@pytest.mark.parametrize(
    "versions,match",
    [
        ({k: "unavailable" for k in cc.RUNTIME_KEYS}, "vllm 'unavailable' is not reported"),
        ({"vllm": "0.34.0", "device_name": "NVIDIA L40S"}, "torch None is not reported"),
        ({**cc.N10C_RUNTIME, "device_name": "NVIDIA L4"}, "device_name 'NVIDIA L4' != planned"),
        ({**cc.N10C_RUNTIME, "vllm": "0.35.0"}, "vllm '0.35.0' != planned"),
    ],
)
def test_equal_but_missing_or_off_pin_runtimes_are_never_scored_or_compared(
    tmp_path, monkeypatch, versions, match
):
    bench = real_pair(tmp_path, monkeypatch, versions)  # both runs carry the same (bad) values
    with pytest.raises(ValueError, match=match):
        cd.score(RID["on"], bench, inputs=INPUTS, write=False, expected=EXPECTED)
    with pytest.raises(ValueError, match=match):
        cd.compare(RID["on"], RID["off"], bench, inputs=INPUTS, expected=EXPECTED)
    assert (bench / RID["on"] / "raw.json").exists()  # kept for diagnosis


def test_unpinned_versions_must_still_match_across_conditions(tmp_path, monkeypatch):
    bench = real_pair(tmp_path, monkeypatch, cc.N10C_RUNTIME, {**cc.N10C_RUNTIME, "torch": "2.15.0"})
    cd.score(RID["off"], bench, inputs=INPUTS, write=False, expected=EXPECTED)  # torch is not pinned
    with pytest.raises(ValueError, match="differ in software or device versions"):
        cd.compare(RID["on"], RID["off"], bench, inputs=INPUTS, expected=EXPECTED)


def test_nvml_device_must_agree_with_the_torch_device():
    raw = {"versions": dict(cc.N10C_RUNTIME), "nvml": {"available": True, "device": {"name": "NVIDIA A100"}}}
    with pytest.raises(ValueError, match="NVML device 'NVIDIA A100'"):
        cc.check_runtime(raw)
    raw["nvml"] = {"available": False}
    assert cc.check_runtime(raw) == cc.N10C_RUNTIME


# ------------------------------------------------------------------ 2. whole envelope: dispatch, recovery
ENVELOPE_TAMPERING = [
    (lambda e: e["engine_kwargs"].update(max_model_len=8192), "engine_kwargs differ"),
    (lambda e: e["engine_kwargs"].pop("enable_prefix_caching"), "engine_kwargs differ"),
    (lambda e: e["engine_kwargs"].update(enable_prefix_caching=1), "engine_kwargs differ"),
    (lambda e: e.update(protocol="r8-cache-v0"), "protocol"),
    (lambda e: e.update(schema="r8-cache-envelope-v0"), "not an R8 cache envelope"),
    (lambda e: e.update(extra=1), "keys differ"),
    (lambda e: e.pop("finished_unix"), "keys differ"),
    (lambda e: e.update(finished_unix="soon"), "finished_unix"),
    (lambda e: e.update(inner_sha256="A" * 64), "malformed"),
    (lambda e: e.update(status="failed"), "did not finish"),
]


@pytest.mark.parametrize("mutate,match", ENVELOPE_TAMPERING)
def test_dispatch_refuses_any_envelope_field_that_differs(tmp_path, mutate, match):
    bench, volume = prepared(tmp_path, "on"), tmp_path / "volume"

    def tampered(creq):
        env = Remote(volume)(creq)
        mutate(env)
        return env

    with pytest.raises((ValueError, cc.CacheSettingError), match=match):
        cd.dispatch(RID["on"], tampered, execute=True, out_root=bench, clock=SimClock(), expected=EXPECTED)
    d = bench / RID["on"]
    assert not (d / "raw.json").exists() and not (d / "condition_evidence.json").exists()
    assert (d / "dispatch.json").exists() and read(d / "client.json")["error"]


@pytest.mark.parametrize("mutate,match", ENVELOPE_TAMPERING)
def test_recovery_refuses_any_envelope_field_that_differs_before_writing(tmp_path, mutate, match):
    bench, volume = prepared(tmp_path, "on"), tmp_path / "volume"
    with pytest.raises(ConnectionError):
        cd.dispatch(
            RID["on"], Remote(volume, lose_client=True), execute=True, out_root=bench, expected=EXPECTED
        )
    raw, man, env = volume_files(volume, RID["on"])
    bad = read(env)
    mutate(bad)
    forged = tmp_path / "envelope.json"
    write(forged, bad)
    before = snapshot(bench)
    with pytest.raises((ValueError, cc.CacheSettingError), match=match):
        cd.recover(RID["on"], raw, man, forged, bench, EXPECTED)
    assert snapshot(bench) == before


@pytest.mark.parametrize(
    "mutate,match",
    [
        (lambda m: m.update(enable_prefix_caching=1), "manifest does not match"),
        (lambda m: m.update(spec={**m["spec"], "gpu": "L4"}), "manifest does not match"),
        (lambda m: m.pop("written_unix"), "written_unix"),
        (lambda m: m.update(extra=True), "manifest does not match"),
    ],
)
def test_manifests_are_checked_in_full(tmp_path, mutate, match):
    bench, volume = prepared(tmp_path, "on"), tmp_path / "volume"
    with pytest.raises(ConnectionError):
        cd.dispatch(
            RID["on"], Remote(volume, lose_client=True), execute=True, out_root=bench, expected=EXPECTED
        )
    raw, man, env = volume_files(volume, RID["on"])
    bad = read(man)
    mutate(bad)
    write(tmp_path / "m.json", bad)
    before = snapshot(bench)
    with pytest.raises(ValueError, match=match):
        cd.recover(RID["on"], raw, tmp_path / "m.json", env, bench, EXPECTED)
    assert snapshot(bench) == before


@pytest.mark.parametrize(
    "mutate,match",
    [
        (lambda e: e.update(engine_kwargs={**e["engine_kwargs"], "enforce_eager": True}), "engine_kwargs"),
        (lambda e: e.update(inner_sha256="0" * 64), "differs from the envelope's payload"),
        (lambda e: e.update(effective_enable_prefix_caching="False"), "requires False"),
        (lambda e: e.update(status="failed"), "did not finish"),
        (lambda e: e.update(inner={}), "keys differ"),  # a local copy never carries the payload
    ],
)
def test_scoring_requires_consistent_successful_envelope_evidence(tmp_path, mutate, match):
    bench, _ = executed(tmp_path)
    p = bench / RID["off"] / "condition_evidence.json"
    ev = read(p)
    mutate(ev)
    write(p, ev)
    with pytest.raises((ValueError, cc.CacheSettingError), match=match):
        cd.score(RID["off"], bench, inputs=INPUTS, write=False, expected=EXPECTED)
    with pytest.raises((ValueError, cc.CacheSettingError), match=match):
        cd.compare(RID["on"], RID["off"], bench, inputs=INPUTS, expected=EXPECTED)


def test_a_manifest_never_replaces_missing_envelope_evidence(tmp_path):
    bench, volume = executed(tmp_path)
    d = bench / RID["off"]
    (d / "condition_evidence.json").unlink()
    _, man, _ = volume_files(volume, RID["off"])
    write(d / "remote_condition.json", read(man))
    with pytest.raises(ValueError, match="manifest alone is not enough"):
        cd.score(RID["off"], bench, inputs=INPUTS, write=False, expected=EXPECTED)
    with pytest.raises(ValueError, match="manifest alone is not enough"):
        cd.compare(RID["on"], RID["off"], bench, inputs=INPUTS, expected=EXPECTED)


def test_failed_runs_are_recovered_with_their_failed_envelope_and_never_scored(tmp_path):
    bench, volume = prepared(tmp_path, "off"), tmp_path / "volume"
    with pytest.raises(cc.CacheSettingError):
        cd.dispatch(
            RID["off"], Remote(volume, effective=True), execute=True, out_root=bench, expected=EXPECTED
        )
    raw, man, env = volume_files(volume, RID["off"])
    for mutate, match in [
        (lambda e: e.update(inner_raw_sha256="0" * 64), "does not name this raw file"),
        (lambda e: e.update(inner_raw_sha256=None), "does not name this raw file"),
        (lambda e: e.update(error="boom"), "error record"),
        (lambda e: e.update(engine_kwargs={}), "engine_kwargs"),
        (lambda e: e.update(condition="on", enable_prefix_caching=True), "condition"),
    ]:
        bad = read(env)
        mutate(bad)
        write(tmp_path / "e.json", bad)
        before = snapshot(bench)
        with pytest.raises(ValueError, match=match):
            cd.recover(RID["off"], raw, man, tmp_path / "e.json", bench, EXPECTED)
        assert snapshot(bench) == before
    first = cd.recover(RID["off"], raw, man, env, bench, EXPECTED)
    assert first["status"] == "failed" and first["written"] == list(cd.RECOVER_FILES)
    assert cd.recover(RID["off"], raw, man, env, bench, EXPECTED)["written"] == []
    assert cd.recover(RID["off"], raw, man, None, bench, EXPECTED)["written"] == []  # evidence re-checked
    assert read(bench / RID["off"] / "condition_evidence.json")["status"] == "failed"
    with pytest.raises(ValueError, match="did not finish"):
        cd.score(RID["off"], bench, inputs=INPUTS, write=False, expected=EXPECTED)


# ------------------------------------------------------------------ 3. resumable recovery
class Crash(BaseException):
    """The local process dies: this write and every later one never happen."""


def crash_at(monkeypatch, k):
    real, n = drv._write_new, {"writes": 0}

    def w(path, obj):
        n["writes"] += 1
        if n["writes"] >= k:
            raise Crash(path.name)
        return real(path, obj)

    monkeypatch.setattr(drv, "_write_new", w)


DISPATCH_WRITES = ["dispatch.json", "condition_evidence.json", "client.json", "raw.json"]


@pytest.mark.parametrize("k", [2, 3, 4])
def test_a_crash_between_any_two_dispatch_writes_is_completed_by_recovery(tmp_path, monkeypatch, k):
    bench, volume = prepared(tmp_path, "on"), tmp_path / "volume"
    remote = Remote(volume)
    with monkeypatch.context() as m:
        crash_at(m, k)
        with pytest.raises(Crash):
            cd.dispatch(RID["on"], remote, execute=True, out_root=bench, clock=SimClock(), expected=EXPECTED)
    d = bench / RID["on"]
    have = {p.name for p in d.iterdir()} - {"request.json", "cache_request.json"}
    assert have == set(DISPATCH_WRITES[: k - 1]) and remote.n == 1
    marker = (d / "dispatch.json").read_bytes()
    with pytest.raises(FileExistsError):  # never launched again from this checkout
        cd.dispatch(RID["on"], remote, execute=True, out_root=bench, expected=EXPECTED)
    with pytest.raises(ValueError, match="no raw.json|manifest alone"):
        cd.score(RID["on"], bench, inputs=INPUTS, write=False, expected=EXPECTED)
    raw, man, env = volume_files(volume, RID["on"])
    res = cd.recover(RID["on"], raw, man, env, bench, EXPECTED)
    assert res["written"] == [n for n in cd.RECOVER_FILES if n not in have]
    assert res["present"] == [n for n in cd.RECOVER_FILES if n in have]
    assert read(d / "raw.json") == read(raw) and read(d / "condition_evidence.json") == cc.evidence_of(
        read(env)
    )
    assert cd.score(RID["on"], bench, inputs=INPUTS, write=False, expected=EXPECTED)["condition"] == "on"
    before = snapshot(bench)
    assert cd.recover(RID["on"], raw, man, env, bench, EXPECTED)["written"] == []
    assert snapshot(bench) == before and remote.n == 1 and (d / "dispatch.json").read_bytes() == marker


def test_a_crash_before_the_marker_launches_nothing(tmp_path, monkeypatch):
    bench, volume = prepared(tmp_path, "on"), tmp_path / "volume"
    remote = Remote(volume)
    with monkeypatch.context() as m:
        crash_at(m, 1)
        with pytest.raises(Crash):
            cd.dispatch(RID["on"], remote, execute=True, out_root=bench, expected=EXPECTED)
    assert remote.n == 0 and not volume.exists() and not (bench / RID["on"] / "dispatch.json").exists()


@pytest.mark.parametrize("k", [1, 2, 3])
def test_a_crash_between_any_two_recovery_writes_resumes_without_overwrite(tmp_path, monkeypatch, k):
    bench, volume = prepared(tmp_path, "on"), tmp_path / "volume"
    lost = Remote(volume, lose_client=True)
    with pytest.raises(ConnectionError):
        cd.dispatch(RID["on"], lost, execute=True, out_root=bench, expected=EXPECTED)
    raw, man, env = volume_files(volume, RID["on"])
    d = bench / RID["on"]
    with monkeypatch.context() as m:
        crash_at(m, k)
        with pytest.raises(Crash):
            cd.recover(RID["on"], raw, man, env, bench, EXPECTED)
    partial = [n for n in cd.RECOVER_FILES if (d / n).exists()]
    assert partial == list(cd.RECOVER_FILES[: k - 1])  # e.g. only remote_condition.json, or both without raw
    kept = {n: (d / n).read_bytes() for n in partial + ["dispatch.json", "client.json"]}
    res = cd.recover(RID["on"], raw, man, env, bench, EXPECTED)
    assert res["present"] == partial and res["written"] == list(cd.RECOVER_FILES[k - 1 :])
    assert all((d / n).read_bytes() == b for n, b in kept.items())  # nothing present was rewritten
    assert cd.recover(RID["on"], raw, man, env, bench, EXPECTED)["written"] == [] and lost.n == 1
    cd.adopted(RID["on"], bench, EXPECTED)


def test_existing_envelope_evidence_alone_is_verified_and_completed_without_the_envelope(
    tmp_path, monkeypatch
):
    bench, volume = prepared(tmp_path, "on"), tmp_path / "volume"
    with monkeypatch.context() as m:
        crash_at(m, 3)  # dispatch.json and condition_evidence.json only
        with pytest.raises(Crash):
            cd.dispatch(RID["on"], Remote(volume), execute=True, out_root=bench, expected=EXPECTED)
    raw, man, _ = volume_files(volume, RID["on"])
    res = cd.recover(RID["on"], raw, man, None, bench, EXPECTED)
    assert res == {
        "run_id": RID["on"], "status": "ok", "written": ["remote_condition.json", "raw.json"],
        "present": ["condition_evidence.json"],
    }  # fmt: skip
    cd.adopted(RID["on"], bench, EXPECTED)


def conflict_cases():
    def edit_raw(d, raw):
        x = read(raw)
        x["passes"][4]["replies"][2]["text"] = "edited"
        write(d / "raw.json", x)

    def other_evidence(d, raw):
        ev = read(d / "condition_evidence.json")
        ev["finished_unix"] += 1  # still a well-formed record, but not the fetched one
        write(d / "condition_evidence.json", ev)

    def stale_evidence(d, raw):  # evidence present, envelope not fetched: must name the fetched raw
        ev = read(d / "condition_evidence.json")
        ev["inner_sha256"] = "0" * 64
        write(d / "condition_evidence.json", ev)

    def other_manifest(d, raw):
        write(d / "remote_condition.json", {"schema": "r8-cache-condition-v1"})

    def truncated(d, raw):
        (d / "raw.json").write_text('{"schema": "r8-raw', encoding="utf-8")

    def foreign_marker(d, raw):
        write(d / "dispatch.json", {"run_id": RID["on"], "arm": "A"})

    return [
        (edit_raw, True, "existing raw.json differs"),
        (other_evidence, True, "existing condition_evidence.json differs"),
        (stale_evidence, False, "does not match the fetched raw result"),
        (other_manifest, True, "existing remote_condition.json differs"),
        (truncated, True, "raw.json is unreadable"),
        (foreign_marker, True, "dispatch.json belongs to another run"),
    ]


@pytest.mark.parametrize("damage,with_envelope,match", conflict_cases())
def test_conflicting_local_files_are_refused_without_mutation(tmp_path, damage, with_envelope, match):
    bench, volume = executed(tmp_path)
    d = bench / RID["off"]
    raw, man, env = volume_files(volume, RID["off"])
    damage(d, raw)
    before = snapshot(bench, volume)
    with pytest.raises(ValueError, match=match):
        cd.recover(RID["off"], raw, man, env if with_envelope else None, bench, EXPECTED)
    assert snapshot(bench, volume) == before


def test_recovery_never_calls_a_remote_and_leaves_markers_intact(tmp_path, monkeypatch):
    bench, volume = prepared(tmp_path, "off"), tmp_path / "volume"
    lost = Remote(volume, lose_client=True)
    with pytest.raises(ConnectionError):
        cd.dispatch(RID["off"], lost, execute=True, out_root=bench, expected=EXPECTED)
    d = bench / RID["off"]
    markers = {n: (d / n).read_bytes() for n in ("dispatch.json", "client.json")}
    monkeypatch.setattr(drv, "dispatch", lambda *a, **k: pytest.fail("recovery must never dispatch"))
    monkeypatch.setattr(cc, "run_condition", lambda *a, **k: pytest.fail("recovery must never run"))
    raw, man, env = volume_files(volume, RID["off"])
    for _ in range(3):
        cd.recover(RID["off"], raw, man, env, bench, EXPECTED)
    assert lost.n == 1 and {n: (d / n).read_bytes() for n in markers} == markers


# ------------------------------------------------------------------ 4. secondary outcomes
class Texts:
    """Per-conversation replies; ``late`` changes conversation 5 only at its 3rd appearance (bs8-rep1)."""

    def __init__(self, fixed, late=None):
        self.fixed, self.late, self.seen = fixed, late, {}

    def __call__(self, i):
        self.seen[i] = self.seen.get(i, 0) + 1
        if self.late is not None and i == 5 and self.seen[i] == 3:
            return self.late
        return self.fixed.get(i, REPLY)


def varied_pair(tmp_path):
    bench, volume = prepared(tmp_path, "on", "off"), tmp_path / "volume"
    on = Texts({1: WALNUT_OZ})
    off = Texts({1: WALNUT_CUP, 2: WALNUT_CUP, 3: TEXT_ONLY, 4: "garbage"}, late=WALNUT_CUP)
    for c, t in (("on", on), ("off", off)):
        cd.dispatch(RID[c], Remote(volume, text=t), execute=True, out_root=bench, expected=EXPECTED)
    return bench


def test_secondary_outcomes_have_explicit_denominators_classes_and_common_subset_mae(tmp_path):
    bench = varied_pair(tmp_path)
    res = cd.compare(RID["on"], RID["off"], bench, inputs=INPUTS, expected=EXPECTED)
    assert res["denominators"] == {
        "conversations": 143, "scored_ids": 143, "measured_passes": 12,
        "passes_per_batch_size": {"1": 3, "8": 3, "32": 3, "143": 3},
    }  # fmt: skip
    st = res["secondary"]["stability"]
    assert st["measured_passes"][0] == "bs1-rep1" and "warmup" not in st["measured_passes"]
    # between conditions, every measured pass: conv 1 portion, 2 food, 3 text only, 4 outcome
    b = st["between_conditions_on_vs_off"]
    assert b["by_pass"]["bs1-rep1"] == {
        "identical": 139, "changed_conversations": [1, 2, 3, 4],
        "change_kinds": {an.FOOD: 1, an.OUTCOME: 1, an.PORTION: 1, an.TEXT_ONLY: 1},
        "in_range_flips": ["p002", "p004"],
    }  # fmt: skip
    assert b["by_pass"]["bs8-rep1"]["changed_conversations"] == [1, 2, 3, 4, 5]
    assert b["conversations_identical_in_every_measured_pass"] == 138
    assert b["distinct_changed_conversations"] == [1, 2, 3, 4, 5]
    # within OFF: conversation 5 changes in bs8-rep1 only (food, flips p005); ON never changes
    w = st["within_condition"]
    assert (
        w["on"]["distinct_changed_conversations"] == []
        and w["on"]["conversations_identical_across_all_measured"] == 143
    )
    assert w["off"]["by_pass"]["bs8-rep1"] == {
        "identical": 142, "changed_conversations": [5], "change_kinds": {an.FOOD: 1},
        "in_range_flips": ["p005"],
    }  # fmt: skip
    assert w["off"]["conversations_identical_across_all_measured"] == 142
    assert "bs1-rep1" not in w["off"]["by_pass"] and len(w["off"]["by_pass"]) == 11
    # quality on bs143-rep1: partial numeric coverage (OFF's garbage reply has no kcal)
    q = res["secondary"]["quality"]
    assert (q["on"]["scored"], q["on"]["in_range"], q["on"]["numeric_kcal"]) == (143, 142, 143)
    assert (q["off"]["scored"], q["off"]["in_range"], q["off"]["numeric_kcal"]) == (143, 140, 142)
    cm = q["common_subset_mae"]
    oz, cup = abs(370.8 - 143), 1308.0 - 143
    assert cm["n_common"] == 142 and cm["only_on"] == ["p004"] and cm["only_off"] == []
    assert cm["on"]["own_n"] == 143 and cm["on"]["own_mae"] == pytest.approx(oz / 143, abs=1e-6)
    assert cm["on"]["common_mae"] == pytest.approx(oz / 142, abs=1e-6)
    assert cm["off"]["own_n"] == 142 and cm["off"]["common_mae"] == pytest.approx(2 * cup / 142, abs=1e-6)
    assert q["off"]["tail_over_100"] == 2 and q["off"]["abs_err_max"] == pytest.approx(cup)
    p = res["secondary"]["paired_off_minus_on"]
    assert p["n"] == 143 and p["diff"] == pytest.approx(-2 / 143)


def test_common_mae_with_partial_and_empty_intersections():
    def s(rows):
        return {"L": {"scored_rows": [{"id": i, "abs_err": e} for i, e in rows]}}

    res = an.common_mae(
        {"on": s([("a", 10), ("b", None)]), "off": s([("a", None), ("b", 4)])}, "L", ("on", "off")
    )
    assert res["n_common"] == 0 and res["only_on"] == ["a"] and res["only_off"] == ["b"]
    assert res["on"] == {"own_n": 1, "own_mae": 10, "common_mae": None}
    assert res["off"] == {"own_n": 1, "own_mae": 4, "common_mae": None}
    res = an.common_mae({"on": s([("a", None)]), "off": s([("a", None)])}, "L", ("on", "off"))
    assert res["on"] == {"own_n": 0, "own_mae": None, "common_mae": None} and res["n_common"] == 0
    ab = an.common_mae({"A": s([("a", 1)]), "B": s([("a", 3)])}, "L")  # the N10c key names are unchanged
    assert set(ab) == {"label", "n_common", "only_A", "only_B", "A", "B"} and ab["B"]["common_mae"] == 3


def test_measured_singleton_summaries_exclude_the_calibration(tmp_path):
    bench, _ = executed(tmp_path)
    res = cd.compare(RID["on"], RID["off"], bench, inputs=INPUTS, expected=EXPECTED)
    for k, per in (("on", 0.011), ("off", 0.014)):
        s = res["secondary"]["singleton_s"][k]
        assert set(s["measured_by_pass"]) == {"bs1-rep1", "bs1-rep2", "bs1-rep3"}
        assert set(s["excluded_calibration_by_pass"]) == {"first-singleton", "warmup"}
        assert all(v["n"] == 143 for v in s["measured_by_pass"].values())
        assert s["excluded_calibration_by_pass"]["first-singleton"]["n"] == 1
        assert s["measured_median_of_pass_p50"] == pytest.approx(per)
        assert s["measured_median_of_pass_p95"] == pytest.approx(per)


def test_score_cli_and_compare_cli_print_the_advertised_outputs(tmp_path, monkeypatch, capsys):
    bench, _ = executed(tmp_path)
    real_compare = cd.compare
    monkeypatch.setattr(cd, "score", lambda rid: _score(rid, bench))
    monkeypatch.setattr(
        cd, "compare", lambda a, b: real_compare(a, b, bench, inputs=INPUTS, expected=EXPECTED)
    )
    assert cd.main(["score", "--run-id", RID["on"]]) == 0
    out = json.loads(capsys.readouterr().out)
    assert {"engine_init_s", "first_singleton_s", "bs143-rep1", "determinism"} <= set(out)
    assert out["bs143-rep1"] == {"in_range": 143, "scored": 143}
    assert cd.main(["compare", "--run-on", RID["on"], "--run-off", RID["off"]]) == 0
    res = json.loads(capsys.readouterr().out)
    sec = res["secondary"]
    want = {"ratio_on_over_off_by_batch", "singleton_s", "provider_s_median_by_batch", "stability",
            "output_tokens_per_s_median", "quality", "paired_off_minus_on"}  # fmt: skip
    assert want <= set(sec)
    assert {"common_subset_mae", "on", "off", "label"} <= set(sec["quality"])
    assert set(res["load_reported_separately"]["on"]) == {"engine_init_s", "first_singleton_s"}


def _score(rid, bench):
    return {"condition": cd.adopted(rid, bench, EXPECTED)[0]["condition"],
            **drv.score_run(rid, bench, inputs=INPUTS, write=False, expected=EXPECTED)}  # fmt: skip


def test_compare_is_read_only_and_deterministic(tmp_path):
    bench = varied_pair(tmp_path)
    before = snapshot(bench)
    a = cd.compare(RID["on"], RID["off"], bench, inputs=INPUTS, expected=EXPECTED)
    b = cd.compare(RID["on"], RID["off"], bench, inputs=INPUTS, expected=EXPECTED)
    assert a == b and snapshot(bench) == before and a["schema"] == "r8-cache-compare-v2"
