"""R8 prefix-caching study, container side (serve/r8_cache_core.py, serve/r8_cache_modal.py).

An engine fake independent of the R8 core tests: its provider token ids differ from any local
encoding, its outputs can be reordered, and each call advances a simulated clock by a hand-checkable
cost that depends on the engine's *effective* cache flag (0.010 s + 0.001 s per conversation when on,
0.004 s when off). These are synthetic ticks, never hardware measurements. Nothing here touches Modal,
a GPU, the network, eval/cache or a sealed set.
"""

import ast
import hashlib
import json
import math
from pathlib import Path
from types import SimpleNamespace as NS

import pytest

from eval import r8_bench as rb
from eval.tests.test_r8_bench import ENTRIES, VOCAB, item, trace
from serve import r8_bench_core as core
from serve import r8_cache_core as cc

ROOT = Path(__file__).resolve().parents[2]
USE_KWARGS = object()
REPLY = '{"pick": 1, "portion": "a"}'
LOAD_S = 5.0


def synth_inputs():
    rows = [trace(f"p{i:03d}", [item(f"egg style {i}", 2.0, None, [2, 1])]) for i in range(143)]
    wl = rb.build_workload(rows, ENTRIES, VOCAB, few_shot=False)
    items = [
        {
            "id": f"p{i:03d}",
            "category": "count",
            "rule": "fdc20",
            "expect_status": "ok",
            "kcal_range": [113, 176],
            "kcal_ref": 143,
        }
        for i in range(143)
    ]
    expected = {**rb.R8_EXPECTED, "sha256": wl.digest(), "unique": 143}
    return wl, items, expected


WL, ITEMS, EXPECTED = synth_inputs()
INDEX = {rb.conversation_id(c): i for i, c in enumerate(WL.conversations)}


class SimClock:
    """Time moves only when the fake engine works or loads; ``fail_after`` reads return NaN."""

    def __init__(self, fail_after=None):
        self.t, self.reads, self.fail_after = 1000.0, 0, fail_after

    def __call__(self):
        self.reads += 1
        if self.fail_after is not None and self.reads > self.fail_after:
            return math.nan
        return self.t


class SimEngine:
    def __init__(self, kwargs, clock, effective=USE_KWARGS, reverse=False, collide=False, text=None):
        eff = kwargs.get("enable_prefix_caching") if effective is USE_KWARGS else effective
        self.kwargs, self.clock, self.reverse, self.collide = kwargs, clock, reverse, collide
        self.text = text or (lambda i: REPLY)
        self.per = 0.001 if eff is True else 0.004
        self.calls, self.next_id = 0, 0
        cache = NS(block_size=64, num_gpu_blocks=100, gpu_memory_utilization=0.85)
        if effective is not None:  # None: the engine does not expose the attribute at all
            cache.enable_prefix_caching = eff
        self.llm_engine = NS(
            vllm_config=NS(
                cache_config=cache,
                model_config=NS(dtype="bfloat16", max_model_len=4096, enforce_eager=False),
                scheduler_config=NS(
                    enable_chunked_prefill=True, max_num_seqs=256, max_num_batched_tokens=8192
                ),
            )
        )

    def tokens(self, conv):
        if self.collide:
            return [2, 7, 7]
        h = hashlib.sha256(json.dumps(conv, sort_keys=True).encode()).digest()
        return [2, *h[:6], 106]  # a BOS and an end-of-turn id no local encoder would predict

    def chat(self, batch, params, chat_template_kwargs=None, use_tqdm=True):
        assert chat_template_kwargs == {"enable_thinking": False} and use_tqdm is False
        self.calls += 1
        self.clock.t += 0.010 + self.per * len(batch)
        outs = []
        for c in batch:
            i = INDEX[rb.conversation_id(c)]
            outs.append(
                NS(
                    request_id=f"req-{self.next_id}",
                    prompt_token_ids=self.tokens(c),
                    outputs=[NS(text=self.text(i), finish_reason="stop", token_ids=[1, 2, 3])],
                )
            )
            self.next_id += 1
        return list(reversed(outs)) if self.reverse else outs


class FakeNVML:
    def __init__(self, fail=False):
        self.fail = fail

    def nvmlInit(self):
        if self.fail:
            raise OSError("NVML Shared Library Not Found")

    def nvmlShutdown(self):
        pass

    def nvmlDeviceGetHandleByIndex(self, i):
        return "h0"

    def nvmlDeviceGetName(self, h):
        return b"NVIDIA L40S"

    def nvmlDeviceGetUUID(self, h):
        return "GPU-sim"

    def nvmlSystemGetDriverVersion(self):
        return "0.0"

    def nvmlDeviceGetMemoryInfo(self, h):
        return NS(total=48 * 2**30, used=30 * 2**30)

    def nvmlDeviceGetUtilizationRates(self, h):
        return NS(gpu=90)


def builder(clock, engines=None, **kw):
    """``build(spec, engine_kwargs)`` for run_condition: records the kwargs it was given."""

    def build(spec, engine_kwargs):
        clock.t += LOAD_S
        eng = SimEngine(engine_kwargs, clock, **kw)
        if engines is not None:
            engines.append(eng)
        return eng, None

    return build


def cache_request(condition, run_id=None, wl=WL):
    rid = run_id or f"r8-A-pc{condition}-20261213T000000Z-abc123"
    inner = {
        "schema": core.REQUEST_SCHEMA,
        "run_id": rid,
        "arm": "A",
        "spec": core.ARMS["A"],
        "plan": core.PLAN,
        "n": len(wl.conversations),
        "sha256": wl.digest(),
        "conversations": wl.conversations,
        "created_unix": 1.0,
    }
    return {
        "schema": cc.CACHE_REQUEST_SCHEMA,
        "protocol": cc.CACHE_PROTOCOL,
        "run_id": rid,
        "condition": condition,
        "enable_prefix_caching": cc.CONDITIONS[condition],
        "inner": inner,
        "created_unix": 1.0,
    }


def run(condition, root, clock=None, nvml=None, synthetic=True, creq=None, **engine_kw):
    clock = clock or SimClock()
    return cc.run_condition(
        creq or cache_request(condition),
        builder(clock, **engine_kw),
        root,
        nvml=nvml or FakeNVML(),
        clock=clock,
        synthetic=synthetic,
        expected=EXPECTED,
    )


def snapshot(*roots):
    return {
        str(p): p.read_bytes()
        for r in roots
        if Path(r).exists()
        for p in sorted(Path(r).rglob("*"))
        if p.is_file()
    }


# ------------------------------------------------------------------ requests
@pytest.mark.parametrize("flag", ["true", "True", "false", 1, 0, None, "on"])
def test_flags_must_be_exact_bools(flag):
    for cond in ("on", "off"):
        creq = {**cache_request(cond), "enable_prefix_caching": flag}
        with pytest.raises(ValueError, match="as a bool"):
            cc.validate_cache_request(creq, expected=EXPECTED)


@pytest.mark.parametrize(
    "mutate,match",
    [
        (lambda r: r.update(condition="off"), "as a bool|not bound"),  # flag True says on
        (lambda r: r.update(condition="off", enable_prefix_caching=False), "not bound to condition"),
        (lambda r: r.update(condition="maybe"), "unknown condition"),
        (lambda r: r.update(schema="r8-request-v2"), "not an R8 cache request"),
        (lambda r: r.update(protocol="r8-cache-v0"), "protocol"),
        (lambda r: r.update(extra=1), "keys"),
        (lambda r: r["inner"].update(arm="B"), "arm-A request"),
        (lambda r: r["inner"].update(run_id="r8-A-pcon-20261213T000000Z-ffffff"), "arm-A request"),
        (lambda r: r.update(run_id="r8-A-20261213T000000Z-abc123"), "invalid cache run id"),
        (lambda r: r["inner"]["spec"].update(revision="0" * 40), "spec differs"),
        (lambda r: r["inner"]["conversations"][0][-1].update(content="changed"), "workload sha256"),
    ],
)
def test_requests_that_lie_about_their_condition_or_inputs_are_rejected(mutate, match):
    creq = json.loads(json.dumps(cache_request("on")))
    mutate(creq)
    with pytest.raises(ValueError, match=match):
        cc.validate_cache_request(creq, expected=EXPECTED)


def test_valid_requests_and_engine_kwargs_leave_the_frozen_constants_untouched():
    before = json.dumps(core.ENGINE_KW, sort_keys=True)
    for cond, flag in (("on", True), ("off", False)):
        assert cc.validate_cache_request(cache_request(cond), expected=EXPECTED)["condition"] == cond
        assert cc.engine_kwargs(cond) == {**core.ENGINE_KW, "enable_prefix_caching": flag}
    assert (
        json.dumps(core.ENGINE_KW, sort_keys=True) == before and "enable_prefix_caching" not in core.ENGINE_KW
    )
    with pytest.raises(ValueError):
        cc.validate_cache_request(cache_request("on"))  # the trusted real digest never matches synthetic data


# ------------------------------------------------------------------ end to end, container side
def test_on_and_off_runs_persist_manifest_raw_and_envelope_with_hand_checkable_timing(tmp_path):
    engines = []
    env_on = run("on", tmp_path, engines=engines)
    env_off = run("off", tmp_path, engines=engines, creq=cache_request("off"))
    assert [e.kwargs["enable_prefix_caching"] for e in engines] == [True, False]
    for env, cond, flag in ((env_on, "on", True), (env_off, "off", False)):
        rid = env["run_id"]
        core.assert_plain_json(env)
        assert (
            env["status"] == "ok"
            and env["condition"] == cond
            and env["effective_enable_prefix_caching"] is flag
        )
        assert env["engine_kwargs"] == {**core.ENGINE_KW, "enable_prefix_caching": flag}
        inner = env["inner"]
        assert inner["arm"] == "A" and inner["schema"] == core.R8_RAW_SCHEMA and len(inner["passes"]) == 14
        assert inner["settings"]["effective"]["enable_prefix_caching"] is flag
        assert inner["settings"]["requested_engine_kw"] == core.ENGINE_KW  # the inner payload is unmodified
        on_disk = json.loads(cc.inner_raw_path(tmp_path, rid).read_text(encoding="utf-8"))
        assert on_disk == inner and env["inner_sha256"] == cc.payload_sha256(on_disk)
        d = cc.envelope_dir(tmp_path, rid)
        man = json.loads((d / cc.MANIFEST_FILE).read_text(encoding="utf-8"))
        cc.validate_manifest(man, cache_request(cond))
        assert json.loads((d / cc.ENVELOPE_FILE).read_text(encoding="utf-8")) == env
        assert inner["engine_init_s"] == pytest.approx(LOAD_S)
        cc.validate_envelope(env, cache_request(cond), EXPECTED)
    # the paths are apart from the historical r8-bench tree
    assert not (tmp_path / core.BENCH_DIR).exists()
    # hand-checkable: bs32 = 4 calls of 32 + 1 of 15 -> 5 * 0.010 + 143 * per
    walls = {}
    for env in (env_on, env_off):
        p = next(p for p in env["inner"]["passes"] if p["label"] == "bs32-rep1")
        assert [c["n"] for c in p["calls"]] == [32, 32, 32, 32, 15]
        walls[env["condition"]] = p["calls"][-1]["end"] - p["calls"][0]["start"]
    assert walls["on"] == pytest.approx(0.05 + 0.143) and walls["off"] == pytest.approx(0.05 + 0.572)


def test_reordered_outputs_are_restored_and_provider_tokens_are_learned(tmp_path):
    env = run("on", tmp_path, reverse=True, text=lambda i: f'{{"pick": 1, "portion": "a", "i": {i}}}')
    for p in env["inner"]["passes"]:
        for k, r in enumerate(p["replies"]):
            assert json.loads(r["text"])["i"] == k and r["conv_id"] == WL.conv_ids[k]
    assert env["inner"]["calibration"]["distinct"] == 143
    assert env["inner"]["calibration"]["lengths"] == [8] * 143


@pytest.mark.parametrize("effective", [True, "False", "false", 0, None])
def test_off_engine_whose_effective_setting_disagrees_fails_before_measurement(tmp_path, effective):
    engines = []
    with pytest.raises(cc.CacheSettingError):
        run("off", tmp_path, creq=cache_request("off"), engines=engines, effective=effective)
    rid = cache_request("off")["run_id"]
    raw = json.loads(cc.inner_raw_path(tmp_path, rid).read_text(encoding="utf-8"))
    assert raw["status"] == "failed" and raw["error"]["type"] == "CacheSettingError" and "passes" not in raw
    assert engines[0].calls == 0  # no calibration or measured call ran under the wrong setting
    env = json.loads((cc.envelope_dir(tmp_path, rid) / cc.ENVELOPE_FILE).read_text(encoding="utf-8"))
    assert env["status"] == "failed" and env["condition"] == "off" and "inner" not in env
    assert (
        env["inner_raw_sha256"] == hashlib.sha256(cc.inner_raw_path(tmp_path, rid).read_bytes()).hexdigest()
    )


def test_on_engine_reporting_off_also_fails(tmp_path):
    with pytest.raises(cc.CacheSettingError, match="requires True"):
        run("on", tmp_path, effective=False)


def test_missing_effective_attribute_fails(tmp_path):
    with pytest.raises(cc.CacheSettingError, match="unavailable"):
        run("on", tmp_path, effective=None)


def test_incomplete_calibration_fails_before_measurement_with_envelope(tmp_path):
    with pytest.raises(core.BindingError):
        run("on", tmp_path, collide=True)
    rid = cache_request("on")["run_id"]
    raw = json.loads(cc.inner_raw_path(tmp_path, rid).read_text(encoding="utf-8"))
    assert raw["error"]["diagnostics"]["kind"] == "collision" and raw["error"]["frozen"] is False
    env = json.loads((cc.envelope_dir(tmp_path, rid) / cc.ENVELOPE_FILE).read_text(encoding="utf-8"))
    assert env["status"] == "failed" and env["error"]["type"] == "BindingError"


def test_clock_failure_is_persisted_and_reraised(tmp_path):
    with pytest.raises(ValueError, match="non-finite"):
        run("on", tmp_path, clock=SimClock(fail_after=40))
    rid = cache_request("on")["run_id"]
    assert json.loads(cc.inner_raw_path(tmp_path, rid).read_text(encoding="utf-8"))["status"] == "failed"
    env = json.loads((cc.envelope_dir(tmp_path, rid) / cc.ENVELOPE_FILE).read_text(encoding="utf-8"))
    assert env["status"] == "failed" and "non-finite" in env["error"]["message"]


def test_missing_nvml_is_reported_unavailable_and_the_run_still_validates(tmp_path):
    env = run("on", tmp_path, nvml=FakeNVML(fail=True))
    assert env["inner"]["nvml"]["available"] is False and "NVML" in env["inner"]["nvml"]["reason"]
    cc.validate_envelope(env, cache_request("on"), EXPECTED)


def test_a_run_id_is_dispatched_once_per_volume_view(tmp_path):
    run("on", tmp_path)
    before = snapshot(tmp_path)
    engines = []
    with pytest.raises(FileExistsError):
        run("on", tmp_path, engines=engines)
    assert engines == [] and snapshot(tmp_path) == before


def test_the_manifest_is_committed_before_any_engine_exists(tmp_path):
    events = []
    clock = SimClock()
    creq = cache_request("on")
    d = cc.envelope_dir(tmp_path, creq["run_id"])

    def commit():
        events.append(
            (
                "commit",
                (d / cc.MANIFEST_FILE).exists(),
                core.raw_path(cc.inner_root(tmp_path), creq["run_id"]).parent.exists(),
            )
        )

    def build(spec, kw):
        events.append(("build",))
        return builder(clock)(spec, kw)

    cc.run_condition(
        creq, build, tmp_path, commit=commit, nvml=FakeNVML(), clock=clock, synthetic=True, expected=EXPECTED
    )
    assert events[0] == ("commit", True, False)  # manifest durable, inner run not yet claimed
    assert events.index(("build",)) > 1  # manifest commit, then the inner claim commit, then the engine


def test_transport_subclasses_never_reach_the_client(tmp_path, monkeypatch):
    import pickle

    from eval.tests.test_r8_core import class_refs, make_container_only

    co = make_container_only(tmp_path, monkeypatch)
    monkeypatch.setattr(
        core, "versions", lambda: {"vllm": co.FakeVersion("0.34.0"), "torch": co.FakeVersion("2.14")}
    )
    env = run("on", tmp_path / "vol", synthetic=False)
    data = pickle.dumps(env)
    assert class_refs(data) == [] and co.client_unpickle(data) == env
    assert type(env["inner"]["versions"]["torch"]) is str


@pytest.mark.parametrize(
    "mutate,match",
    [
        (lambda e: e.update(condition="off"), "condition"),
        (lambda e: e.update(enable_prefix_caching=1), "enable_prefix_caching"),
        (lambda e: e.update(effective_enable_prefix_caching="True"), "requires True"),
        (lambda e: e.update(inner_sha256="0" * 64), "SHA-256"),
        (lambda e: e["inner"]["settings"]["effective"].update(enable_prefix_caching=False), "SHA-256"),
        (lambda e: e["inner"]["passes"][3]["replies"][0].update(text="x"), "SHA-256"),
        (lambda e: e.update(status="failed"), "did not finish"),
        (lambda e: e.update(schema="r8-raw-v2"), "not an R8 cache envelope"),
    ],
)
def test_corrupted_envelopes_are_rejected(tmp_path, mutate, match):
    env = json.loads(json.dumps(run("on", tmp_path)))
    mutate(env)
    with pytest.raises((ValueError, cc.CacheSettingError), match=match):
        cc.validate_envelope(env, cache_request("on"), EXPECTED)


def test_inner_effective_flag_tampering_is_caught_even_with_a_recomputed_digest(tmp_path):
    env = json.loads(json.dumps(run("off", tmp_path, creq=cache_request("off"))))
    env["inner"]["settings"]["effective"]["enable_prefix_caching"] = True
    env["inner_sha256"] = cc.payload_sha256(env["inner"])
    with pytest.raises(ValueError, match="persisted evidence"):
        cc.validate_envelope(env, cache_request("off"), EXPECTED)


# ------------------------------------------------------------------ Modal entry (source checks only)
def test_modal_entry_is_ephemeral_opt_in_single_attempt_and_uses_trusted_constants():
    src = (ROOT / "serve" / "r8_cache_modal.py").read_text(encoding="utf-8")
    tree = ast.parse(src)
    main = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == "main")
    defaults = {
        a.arg: ast.literal_eval(d)
        for a, d in zip(main.args.args[-len(main.args.defaults) :], main.args.defaults, strict=True)
    }
    assert defaults == {"execute": False}
    assert "retries=0" in src and "gpu=GPU_LARGE" in src and ".deploy(" not in src
    assert 'APP_NAME = "fitcore-nutrition-r8-cache"' in src
    calls = [
        n
        for n in ast.walk(tree)
        if isinstance(n, ast.Call)
        and getattr(n.func, "attr", None) in ("validate_cache_request", "run_condition", "dispatch")
    ]
    assert {c.func.attr for c in calls} == {"validate_cache_request", "run_condition", "dispatch"}
    for c in calls:
        assert "expected" not in {k.arg for k in c.keywords} and "synthetic" not in {
            k.arg for k in c.keywords
        }
    vr = next(c for c in calls if c.func.attr == "validate_cache_request")
    assert len(vr.args) == 1 and not vr.keywords
    # the engine kwargs come from the condition, never from a constant edited at import time
    assert "**engine_kwargs" in src and "ENGINE_KW" not in src.replace("core.ENGINE_KW", "")


def test_modal_entry_imports_offline_without_side_effects(monkeypatch):
    import importlib
    import socket
    import sys

    def blocked(*a, **k):
        raise OSError("network blocked in tests")

    monkeypatch.setattr(socket.socket, "connect", blocked)
    monkeypatch.setattr(socket, "create_connection", blocked)
    sys.modules.pop("serve.r8_cache_modal", None)
    mod = importlib.import_module("serve.r8_cache_modal")
    assert mod.APP_NAME == "fitcore-nutrition-r8-cache" and mod.GPU_LARGE == core.ARMS["A"]["gpu"]
