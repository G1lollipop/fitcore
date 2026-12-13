"""R8 hardware core (serve/r8_bench_core.py) with a fake engine, fake NVML and a synthetic clock.

Nothing here touches Modal, a GPU, a model, the network or eval/cache. Every timing is a synthetic
clock tick, not a measurement.
"""

import ast
import hashlib
import importlib
import json
import pickle
import pickletools
import re
import sys
import threading
import uuid
from pathlib import Path
from types import SimpleNamespace as NS

import pytest

from eval import r8_bench as rb
from serve import r8_bench_core as core

ROOT = Path(__file__).resolve().parents[2]
CONVS = [[{"role": "user", "content": f"q{i}"}] for i in range(143)]
SHA = hashlib.sha256(rb.canonical_bytes(CONVS)).hexdigest()


def encode(conv):
    """Synthetic 'prompt token ids': unique per conversation."""
    cid = rb.conversation_id(conv)
    return [int(cid[i : i + 4], 16) for i in range(0, 32, 4)]


class Clock:
    """Thread-safe synthetic clock: +1 ms per read."""

    def __init__(self):
        self.t, self.lock = 0.0, threading.Lock()

    def __call__(self):
        with self.lock:
            self.t += 0.001
            return self.t


def engine_cfg():
    return NS(
        cache_config=NS(
            enable_prefix_caching=True, block_size=16, num_gpu_blocks=999, gpu_memory_utilization=0.85
        ),
        model_config=NS(dtype="torch.bfloat16", max_model_len=4096, enforce_eager=False),
        scheduler_config=NS(enable_chunked_prefill=True, max_num_seqs=256, max_num_batched_tokens=8192),
    )


class FakeLLM:
    def __init__(
        self, reply=lambda c: '{"pick": "none"}', reorder=False, mangle=None, fail_at=None, drop=False
    ):
        self.reply, self.reorder, self.mangle, self.fail_at, self.drop = reply, reorder, mangle, fail_at, drop
        self.calls, self.next_id = 0, 0
        self.llm_engine = NS(vllm_config=engine_cfg())

    def chat(self, batch, params, chat_template_kwargs=None, use_tqdm=True):
        assert chat_template_kwargs == {"enable_thinking": False} and use_tqdm is False
        self.calls += 1
        if self.fail_at == self.calls:
            raise RuntimeError("engine died")
        outs = []
        for c in batch:
            ids = encode(c) if self.mangle is None else self.mangle(c)
            outs.append(
                NS(
                    request_id=str(self.next_id),
                    prompt_token_ids=ids,
                    outputs=[]
                    if self.drop
                    else [NS(text=self.reply(c), finish_reason="stop", token_ids=[7] * 5)],
                )
            )
            self.next_id += 1
        return list(reversed(outs)) if self.reorder else outs


class FakeNVML:
    def __init__(self, fail_init=False):
        self.fail_init, self.inits, self.shutdowns = fail_init, 0, 0

    def nvmlInit(self):
        self.inits += 1
        if self.fail_init:
            raise OSError("NVML Shared Library Not Found")

    def nvmlShutdown(self):
        self.shutdowns += 1

    def nvmlDeviceGetHandleByIndex(self, i):
        return "h0"

    def nvmlDeviceGetName(self, h):
        return b"NVIDIA L40S"

    def nvmlDeviceGetUUID(self, h):
        return "GPU-fake"

    def nvmlSystemGetDriverVersion(self):
        return "570.00"

    def nvmlDeviceGetMemoryInfo(self, h):
        return NS(total=48 * 2**30, used=30 * 2**30)

    def nvmlDeviceGetUtilizationRates(self, h):
        return NS(gpu=87)


# ---------------------------------------------------------------- adapter binding (protocol v2: calibration)
def calibrated(llm, convs=CONVS[:5]):
    """Calibrate every conversation with one isolated call each, then freeze."""
    chat = core.VLLMChat(llm, None, convs, clock=Clock())
    chat.stage = "warmup"
    for c in convs:
        chat([c])
    chat.freeze()
    chat.stage = "bs5-rep1"
    return chat


def with_bos(c):
    return [2, *encode(c), 235]  # systematic extra <bos> and a trailing whitespace token


def test_provider_tokens_with_extra_bos_and_whitespace_are_learned_not_predicted():
    llm = FakeLLM(reply=lambda c: "r-" + c[0]["content"], mangle=with_bos)
    chat = calibrated(llm)
    assert all(
        chat.tokens[rb.conversation_id(c)] != tuple(encode(c)) for c in CONVS[:5]
    )  # an encoder would fail
    out = chat(CONVS[:5])
    assert [r["text"] for r in out] == [f"r-q{i}" for i in range(5)]
    assert all(r["prompt_tokens"] == 10 and r["prompt_token_sha256"] == core.token_digest(with_bos(c))
               for r, c in zip(out, CONVS[:5], strict=True))  # fmt: skip
    rec = chat.calibration_record()
    assert rec["distinct"] == 5 and rec["lengths"] == [10] * 5
    assert rec["token_sha256"] == [core.token_digest(with_bos(c)) for c in CONVS[:5]]


def test_reordered_measured_outputs_are_restored_to_input_order():
    llm = FakeLLM(reply=lambda c: "r-" + c[0]["content"], reorder=True)
    chat = calibrated(llm)
    out = chat(CONVS[:5])
    assert [r["text"] for r in out] == [f"r-q{i}" for i in range(5)]
    assert [r["conv_id"] for r in out] == [rb.conversation_id(c) for c in CONVS[:5]]
    assert [r["request_id"] for r in out] == ["5", "6", "7", "8", "9"]  # provider ids kept for audit
    assert len(rb.run_pass(CONVS[:5], chat, Clock(), 5, conv_ids=None).replies) == 5


def test_measured_passes_never_learn():
    chat = calibrated(FakeLLM())
    before = dict(chat.tokens)
    chat(CONVS[:5])
    chat([CONVS[2]])
    assert chat.tokens == before and chat.frozen


@pytest.mark.parametrize(
    "mangle,kind",
    [
        (lambda c: [1, 2, 3], "collision"),  # two conversations, identical provider tokens
        (lambda c: [], "absent-provider-ids"),
        (lambda c: None, "absent-provider-ids"),
        (lambda c: [1, -2], "invalid-provider-ids"),
        (lambda c: [1, True], "invalid-provider-ids"),
        (lambda c: ["7"], "invalid-provider-ids"),
    ],
)
def test_bad_provider_tokens_fail_calibration(mangle, kind):
    chat = core.VLLMChat(FakeLLM(mangle=mangle), None, CONVS[:3], clock=Clock())
    with pytest.raises(core.BindingError) as e:
        chat([CONVS[0]])
        chat([CONVS[1]])
    assert e.value.kind == kind and e.value.diag["kind"] == kind


def test_changing_tokens_between_isolated_calls_fail_with_first_difference():
    seen = {}

    def drifting(c):
        k = rb.conversation_id(c)
        seen[k] = seen.get(k, 0) + 1
        return [*encode(c), 100 + seen[k]]  # the last token changes on the second call

    chat = core.VLLMChat(FakeLLM(mangle=drifting), None, CONVS[:3], clock=Clock())
    chat.stage = "first-singleton"
    chat([CONVS[0]])
    chat.stage = "warmup"
    with pytest.raises(core.BindingError) as e:
        chat([CONVS[0]])  # conversation 0 seen again: must match
    d = e.value.diag
    assert e.value.kind == "changed-tokens" and d["stage"] == "warmup" and d["conversation"] == 0
    assert d["first_difference"] == 8 and d["expected_length"] == d["observed_length"] == 9
    assert d["expected_sha256"] != d["observed_sha256"]


def test_unknown_tokens_in_a_measured_call_are_rejected_with_bounded_diagnostics():
    llm = FakeLLM()
    chat = calibrated(llm)
    llm.mangle = lambda c: [*encode(c), 9]  # the provider changes its tokens after calibration
    with pytest.raises(core.BindingError) as e:
        chat([CONVS[1]])
    d = e.value.diag
    assert e.value.kind == "unknown-tokens" and d["stage"] == "bs5-rep1" and d["first_difference"] == 8
    assert d["expected_length"] == 8 and d["observed_length"] == 9 and d["known_elsewhere"] is False
    with pytest.raises(core.BindingError) as e2:
        chat(CONVS[:3])
    assert e2.value.kind == "unknown-tokens" and "first_difference" not in e2.value.diag  # not meaningful
    text = json.dumps(e.value.diag) + json.dumps(e2.value.diag)
    assert "q1" not in text and str(encode(CONVS[1])[0]) not in text.replace(d["observed_sha256"], "")


def test_foreign_and_duplicate_bindings_fail():
    llm = FakeLLM()
    chat = calibrated(llm)
    with pytest.raises(core.BindingError) as e:
        chat([[{"role": "user", "content": "foreign"}]])
    assert e.value.kind == "foreign-conversation"
    with pytest.raises(core.BindingError) as e:
        chat([CONVS[0], CONVS[0]])
    assert e.value.kind == "duplicate-binding"
    llm.mangle = lambda c: encode(CONVS[0])  # every output claims conversation 0's tokens
    with pytest.raises(core.BindingError) as e:
        chat(CONVS[:2])
    assert e.value.kind == "duplicate-binding"
    llm.mangle = lambda c: encode(CONVS[3])  # a reply for a calibrated conversation not in this batch
    with pytest.raises(core.BindingError) as e:
        chat(CONVS[:1])
    assert e.value.kind == "unknown-tokens" and e.value.diag["known_elsewhere"] is True


def test_calibration_requires_one_input_and_one_output():
    chat = core.VLLMChat(FakeLLM(), None, CONVS[:3], clock=Clock())
    with pytest.raises(core.BindingError) as e:
        chat(CONVS[:2])
    assert e.value.kind == "calibration-batch"

    class Extra(FakeLLM):
        def chat(self, batch, *a, **k):
            return super().chat(batch + batch, *a, **k)

    with pytest.raises(core.BindingError) as e:
        core.VLLMChat(Extra(), None, CONVS[:3], clock=Clock())([CONVS[0]])
    assert e.value.kind == "output-count"
    with pytest.raises(core.BindingError) as e:
        core.VLLMChat(FakeLLM(drop=True), None, CONVS[:3], clock=Clock())([CONVS[0]])
    assert e.value.kind == "no-completion"


def test_output_count_mismatch_in_a_measured_batch_fails():
    llm = FakeLLM()
    chat = calibrated(llm)

    def short(batch, *a, **k):
        return FakeLLM.chat(llm, batch, *a, **k)[:-1]

    llm.chat = short
    with pytest.raises(core.BindingError) as e:
        chat(CONVS[:3])
    assert e.value.kind == "output-count"


def test_incomplete_calibration_cannot_be_frozen_or_recorded():
    chat = core.VLLMChat(FakeLLM(), None, CONVS[:5], clock=Clock())
    for c in CONVS[:4]:
        chat([c])
    with pytest.raises(RuntimeError, match="not frozen"):
        chat.calibration_record()
    with pytest.raises(core.BindingError) as e:
        chat.freeze()
    assert e.value.kind == "incomplete-calibration" and e.value.diag["missing"] == 1
    assert e.value.diag["first_missing"] == [4] and not chat.frozen


def test_token_digest_and_first_difference():
    assert core.token_digest([1, 2]) == core.token_digest((1, 2)) != core.token_digest([2, 1])
    assert core.first_difference([1, 2, 3], [1, 2, 3]) is None
    assert core.first_difference([1, 2, 3], [1, 9, 3]) == 1
    assert core.first_difference([1, 2], [1, 2, 3]) == 2


# ---------------------------------------------------------------- frozen settings and pins
def _bakeoff_ast():
    return ast.parse((ROOT / "serve" / "bakeoff_modal.py").read_text(encoding="utf-8"))


def test_engine_and_sampling_settings_equal_the_bakeoff_generate():
    tree = _bakeoff_ast()
    llm_kw, sp_kw, chat_kw = {}, {}, None
    for node in ast.walk(tree):
        if isinstance(node, ast.Call) and getattr(node.func, "id", None) == "LLM":
            llm_kw = {
                k.arg: ast.literal_eval(k.value) for k in node.keywords if k.arg not in ("model", "revision")
            }
        if isinstance(node, ast.Call) and getattr(node.func, "id", None) == "SamplingParams":
            sp_kw = {k.arg: k.value for k in node.keywords}
        if isinstance(node, ast.keyword) and node.arg == "chat_template_kwargs":
            chat_kw = ast.literal_eval(node.value)
    assert llm_kw == core.ENGINE_KW
    assert ast.literal_eval(sp_kw["temperature"]) == core.SAMPLING["temperature"]
    assert chat_kw == core.CHAT_TEMPLATE_KW
    llm_src = (ROOT / "pipeline" / "llm.py").read_text(encoding="utf-8")
    assert f"max_tokens={core.SAMPLING['max_tokens']}" in llm_src  # what pipeline.llm.VLLM sends


def test_arm_pins_equal_the_bakeoff_models_and_both_arms_use_the_l40s():
    tree = _bakeoff_ast()
    models = next(
        ast.literal_eval(n.value)
        for n in ast.walk(tree)
        if isinstance(n, ast.Assign) and getattr(n.targets[0], "id", None) == "MODELS"
    )
    gpu_large = next(
        ast.literal_eval(n.value)
        for n in ast.walk(tree)
        if isinstance(n, ast.Assign) and getattr(n.targets[0], "id", None) == "GPU_LARGE"
    )
    for spec in core.ARMS.values():
        assert (
            models[spec["alias"]] == (spec["repo"], spec["revision"]) and spec["gpu"] == gpu_large == "L40S"
        )


def test_modal_wrapper_is_ephemeral_paid_only_on_execute_and_never_retries():
    src = (ROOT / "serve" / "r8_bench_modal.py").read_text(encoding="utf-8")
    tree = ast.parse(src)
    main = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == "main")
    defaults = {
        a.arg: ast.literal_eval(d)
        for a, d in zip(main.args.args[-len(main.args.defaults) :], main.args.defaults, strict=True)
    }
    assert defaults == {"execute": False}
    assert "retries=0" in src and "gpu=GPU_LARGE" in src and ".deploy(" not in src
    assert 'APP_NAME = "fitcore-nutrition-r8-bench"' in src
    assert "r8_bench_core.run_arm" in src or "core.run_arm" in src


def test_effective_settings_are_captured_or_marked_unavailable():
    s = core.effective_settings(FakeLLM())
    assert s["effective"]["enable_prefix_caching"] is True and s["effective"]["max_num_seqs"] == 256
    assert s["requested_engine_kw"] == core.ENGINE_KW
    bare = core.effective_settings(object())
    assert set(bare["effective"].values()) == {"unavailable"}


# ---------------------------------------------------------------- NVML
def test_nvml_sampler_samples_and_reports_device():
    nv = FakeNVML()
    s = core.NvmlSampler(nvml=nv, interval_s=0.001, clock=Clock())
    with s:
        while len(s.samples) < 3:
            pass
    assert nv.inits == 1 and nv.shutdowns == 1 and s._thread is None
    rep = s.report()
    assert rep["available"] and rep["device"]["name"] == "NVIDIA L40S" and rep["n_samples"] >= 3
    w = s.window(0, 1e9)
    assert w["available"] and w["gpu_util_pct_max"] == 87 and w["mem_used_bytes_max"] == 30 * 2**30
    assert s.window(-2, -1) == {"available": False, "reason": "no samples in this window"}


def test_nvml_unavailable_is_reported_not_zero():
    s = core.NvmlSampler(nvml=FakeNVML(fail_init=True))
    with s:
        pass
    assert s.report()["available"] is False and "NVML Shared Library" in s.report()["reason"]
    assert s.window(0, 1)["available"] is False and s.samples == []


def test_nvml_is_shut_down_when_the_body_raises():
    nv = FakeNVML()
    s = core.NvmlSampler(nvml=nv, interval_s=0.001)
    with pytest.raises(RuntimeError), s:
        raise RuntimeError("boom")
    assert nv.shutdowns == 1 and s._thread is None


# ---------------------------------------------------------------- one arm, end to end (synthetic)
def make_engine_for(llm, built):
    def make_engine(spec):
        built.append(spec)
        return llm, NS()

    return make_engine


def test_run_arm_sequence_counts_and_persisted_raw(tmp_path):
    built, nv = [], FakeNVML()
    raw = core.run_arm(
        "A",
        "r8-A-t1",
        CONVS,
        SHA,
        143,
        make_engine_for(FakeLLM(), built),
        tmp_path,
        nvml=nv,
        clock=Clock(),
        synthetic=True,
    )
    assert raw["status"] == "ok" and built == [core.ARMS["A"]] and raw["synthetic"] is True
    labels = [p["label"] for p in raw["passes"]]
    assert labels[:2] == ["first-singleton", "warmup"]
    assert labels[2:] == [f"bs{b}-rep{r}" for r in (1, 2, 3) for b in (1, 8, 32, 143)]
    by = {p["label"]: p for p in raw["passes"]}
    assert len(by["first-singleton"]["calls"]) == 1 and by["first-singleton"]["warmup"] is True
    assert (
        by["warmup"]["warmup"] is True
        and len(by["warmup"]["calls"]) == 143
        and by["warmup"]["batch_size"] == 1
    )
    assert [len(by[f"bs{b}-rep2"]["calls"]) for b in (1, 8, 32, 143)] == [143, 18, 5, 1]
    assert all("provider_s" in c for p in raw["passes"] for c in p["calls"])
    assert (
        "143 isolated singleton calls" in raw["notes"]["warmup"]
        and raw["plan"]["protocol"] == "r8-protocol-v2"
    )
    assert raw["engine_init_s"] > 0 and raw["workload"] == {"n": 143, "sha256": SHA}
    assert raw["nvml"]["available"] and nv.shutdowns == 1
    on_disk = json.loads(core.raw_path(tmp_path, "r8-A-t1").read_text(encoding="utf-8"))
    assert on_disk["status"] == "ok" and len(on_disk["passes"]) == 14
    # warm-up and first singleton excluded from the runner's summaries
    passes = [
        rb.PassResult(
            p["label"],
            p["batch_size"],
            p["warmup"],
            [
                rb.Call(c["first"], c["n"], c["start"], c["end"], c["prompt_tokens"], c["completion_tokens"])
                for c in p["calls"]
            ],
            p["replies"],
        )
        for p in on_disk["passes"]
    ]
    s = rb.summarize(passes)
    assert {k: v["passes"] for k, v in s.items()} == {1: 3, 8: 3, 32: 3, 143: 3}


def test_workload_mismatch_fails_before_the_engine_is_built(tmp_path):
    built = []
    with pytest.raises(ValueError, match="sha256"):
        core.run_arm(
            "B",
            "r8-B-bad",
            CONVS,
            "0" * 64,
            143,
            make_engine_for(FakeLLM(), built),
            tmp_path,
            nvml=FakeNVML(),
            clock=Clock(),
        )
    assert built == []
    raw = json.loads(core.raw_path(tmp_path, "r8-B-bad").read_text(encoding="utf-8"))
    assert raw["status"] == "failed" and "sha256" in raw["error"]["message"]
    with pytest.raises(ValueError, match="143"):
        core.run_arm(
            "B",
            "r8-B-short",
            CONVS[:-1],
            SHA,
            143,
            make_engine_for(FakeLLM(), built),
            tmp_path,
            nvml=FakeNVML(),
            clock=Clock(),
        )
    assert built == []


def test_failed_run_is_persisted_and_telemetry_is_cleaned_up(tmp_path):
    nv = FakeNVML()
    with pytest.raises(RuntimeError, match="engine died"):
        core.run_arm(
            "A",
            "r8-A-fail",
            CONVS,
            SHA,
            143,
            make_engine_for(FakeLLM(fail_at=5), []),
            tmp_path,
            nvml=nv,
            clock=Clock(),
        )
    raw = json.loads(core.raw_path(tmp_path, "r8-A-fail").read_text(encoding="utf-8"))
    assert raw["status"] == "failed" and raw["error"]["type"] == "RuntimeError" and "passes" not in raw
    assert nv.shutdowns == 1


def test_binding_failure_inside_a_run_fails_closed_and_is_persisted(tmp_path):
    with pytest.raises(core.BindingError):
        core.run_arm(
            "A",
            "r8-A-bind",
            CONVS,
            SHA,
            143,
            make_engine_for(FakeLLM(mangle=lambda c: [0]), []),
            tmp_path,
            nvml=FakeNVML(),
            clock=Clock(),
        )
    assert json.loads(core.raw_path(tmp_path, "r8-A-bind").read_text())["error"]["type"] == "BindingError"


def test_run_ids_are_never_reused_and_raw_is_never_overwritten(tmp_path):
    core.run_arm(
        "A",
        "r8-A-once",
        CONVS,
        SHA,
        143,
        make_engine_for(FakeLLM(), []),
        tmp_path,
        nvml=FakeNVML(),
        clock=Clock(),
    )
    path = core.raw_path(tmp_path, "r8-A-once")
    before = path.read_bytes()
    built = []
    with pytest.raises(FileExistsError):
        core.run_arm(
            "A",
            "r8-A-once",
            CONVS,
            SHA,
            143,
            make_engine_for(FakeLLM(), built),
            tmp_path,
            nvml=FakeNVML(),
            clock=Clock(),
        )
    assert built == [] and path.read_bytes() == before
    with pytest.raises(FileExistsError):
        core.persist_raw({"run_id": "r8-A-once"}, tmp_path)


@pytest.mark.parametrize("bad", ["", "../x", "a/b", "a\\b", "r8.A", " r8-A"])
def test_invalid_run_ids_are_rejected(bad, tmp_path):
    with pytest.raises(ValueError):
        core.raw_path(tmp_path, bad)


def test_unknown_arm_is_rejected(tmp_path):
    with pytest.raises(ValueError, match="unknown arm"):
        core.run_arm("C", "r8-C-x", CONVS, SHA, 143, make_engine_for(FakeLLM(), []), tmp_path)


# ================================================================ N10b: protocol v2 runs
def test_run_with_systematic_provider_token_differences_succeeds(tmp_path):
    raw = core.run_arm(
        "A",
        "r8-A-bos",
        CONVS,
        SHA,
        143,
        make_engine_for(FakeLLM(mangle=with_bos), []),
        tmp_path,
        nvml=FakeNVML(),
        clock=Clock(),
        synthetic=True,
    )
    assert raw["status"] == "ok" and raw["calibration"]["distinct"] == 143
    assert raw["calibration"]["token_sha256"] == [core.token_digest(with_bos(c)) for c in CONVS]
    assert all(
        r["prompt_token_sha256"] == raw["calibration"]["token_sha256"][i]
        for p in raw["passes"]
        if p["label"] != "first-singleton"
        for i, r in enumerate(p["replies"])
    )


def test_collision_stops_the_run_before_measurement_with_persisted_diagnostics(tmp_path):
    with pytest.raises(core.BindingError):
        core.run_arm(
            "B",
            "r8-B-col",
            CONVS,
            SHA,
            143,
            make_engine_for(FakeLLM(mangle=lambda c: [5, 6]), []),
            tmp_path,
            nvml=FakeNVML(),
            clock=Clock(),
        )
    raw = json.loads(core.raw_path(tmp_path, "r8-B-col").read_text(encoding="utf-8"))
    err = raw["error"]
    assert raw["status"] == "failed" and "passes" not in raw and "calibration" not in raw
    assert err["diagnostics"]["kind"] == "collision" and err["diagnostics"]["stage"] == "warmup"
    assert err["diagnostics"]["conversations"] == [0, 1] and err["calibrated"] == 1 and err["frozen"] is False
    assert "q0" not in json.dumps(err["diagnostics"])


def test_token_drift_during_measurement_fails_with_its_stage(tmp_path):
    llm = FakeLLM()
    calls = {"n": 0}

    def drift_after_calibration(c):
        calls["n"] += 1
        return (
            encode(c) if calls["n"] <= 144 + 143 else [*encode(c), 1]
        )  # first singleton + warm-up + bs1-rep1

    llm.mangle = drift_after_calibration
    with pytest.raises(core.BindingError):
        core.run_arm(
            "A",
            "r8-A-drift",
            CONVS,
            SHA,
            143,
            make_engine_for(llm, []),
            tmp_path,
            nvml=FakeNVML(),
            clock=Clock(),
        )
    err = json.loads(core.raw_path(tmp_path, "r8-A-drift").read_text(encoding="utf-8"))["error"]
    assert err["diagnostics"]["kind"] == "unknown-tokens" and err["diagnostics"]["stage"] == "bs8-rep1"
    assert err["frozen"] is True and err["calibrated"] == 143


# ================================================================ N11: result transport
def make_container_only(tmp_path, monkeypatch):
    """A module that exists only inside the container, defining a str subclass the way
    ``torch.torch_version.TorchVersion`` does. ``client_unpickle`` unpickles as a local client that
    lacks the module would. The module is removed again when ``monkeypatch`` is undone."""
    name = f"r8_container_only_{uuid.uuid4().hex[:8]}"
    site = tmp_path / "container_site"
    site.mkdir()
    (site / f"{name}.py").write_text("class FakeVersion(str):\n    pass\n", encoding="utf-8")
    monkeypatch.syspath_prepend(str(site))
    mod = importlib.import_module(name)
    monkeypatch.setitem(sys.modules, name, mod)

    def client_unpickle(data: bytes):
        saved = sys.modules.pop(name)
        sys.path.remove(str(site))
        importlib.invalidate_caches()
        try:
            return pickle.loads(data)
        finally:
            sys.path.insert(0, str(site))
            sys.modules[name] = saved

    return NS(name=name, FakeVersion=mod.FakeVersion, client_unpickle=client_unpickle)


@pytest.fixture
def container_only(tmp_path, monkeypatch):
    return make_container_only(tmp_path, monkeypatch)


def class_refs(data: bytes) -> list[str]:
    """Pickle opcodes that import or construct a class; plain built-in JSON values need none."""
    ops = {"GLOBAL", "STACK_GLOBAL", "INST", "OBJ", "NEWOBJ", "NEWOBJ_EX", "REDUCE"}
    return [op.name for op, _, _ in pickletools.genops(data) if op.name in ops]


def leaky_run(container_only, monkeypatch, root, run_id, llm=None, **extra):
    """A real-mode run (versions() called) whose version values and dtype are container-only str
    subclasses, as torch's version object is."""
    fv = container_only.FakeVersion
    monkeypatch.setattr(core, "versions", lambda: {"vllm": fv("0.34.0"), "torch": fv("2.14.0+cu130"),
                                                   "transformers": "5.22.2", "cuda": "13.0",
                                                   "device_name": "NVIDIA L40S", **extra})  # fmt: skip
    llm = llm or FakeLLM()
    llm.llm_engine.vllm_config.model_config.dtype = fv("torch.bfloat16")
    return core.run_arm("A", run_id, CONVS, SHA, 143, make_engine_for(llm, []), root, nvml=FakeNVML(),
                        clock=Clock())  # fmt: skip


def test_prior_transport_leaked_a_container_only_str_subclass(container_only):
    fv = container_only.FakeVersion
    legacy = core._finite({"versions": {"torch": fv("2.14.0+cu130")}})  # the old return path
    assert type(legacy["versions"]["torch"]) is fv  # _finite keeps str subclasses
    llm = FakeLLM()
    llm.llm_engine.vllm_config.model_config.dtype = fv("torch.bfloat16")
    assert type(core.effective_settings(llm)["effective"]["dtype"]) is fv  # isinstance(str) keeps it
    data = pickle.dumps(legacy)
    assert class_refs(data)
    with pytest.raises(ModuleNotFoundError, match=container_only.name):
        container_only.client_unpickle(data)  # the client-side failure mode
    # ...while JSON hides the problem: dumps succeeds and the file looks plain
    assert json.loads(json.dumps(legacy)) == {"versions": {"torch": "2.14.0+cu130"}}


def test_returned_payload_is_plain_json_equal_to_the_file_and_crosses_a_pickle_boundary(
    container_only, monkeypatch, tmp_path
):
    raw = leaky_run(container_only, monkeypatch, tmp_path, "r8-A-n11")
    core.assert_plain_json(raw)
    on_disk = json.loads(core.raw_path(tmp_path, "r8-A-n11").read_text(encoding="utf-8"))
    assert raw == on_disk and raw["status"] == "ok" and len(raw["passes"]) == 14
    assert type(raw["versions"]["torch"]) is str and raw["versions"]["torch"] == "2.14.0+cu130"
    assert type(raw["settings"]["effective"]["dtype"]) is str
    assert raw["started_unix"] <= raw["finished_unix"]
    data = pickle.dumps(raw)
    assert class_refs(data) == []
    assert container_only.client_unpickle(data) == on_disk


def test_failed_run_payload_is_plain_json_too(container_only, monkeypatch, tmp_path):
    with pytest.raises(RuntimeError, match="engine died"):
        leaky_run(container_only, monkeypatch, tmp_path, "r8-A-n11f", llm=FakeLLM(fail_at=5))
    text = core.raw_path(tmp_path, "r8-A-n11f").read_text(encoding="utf-8")
    raw = json.loads(text)
    assert raw["status"] == "failed" and raw["versions"]["torch"] == "2.14.0+cu130"
    assert "serialization" not in raw["error"] and container_only.name not in text


@pytest.mark.parametrize("odd", [object(), {1, 2}, b"bytes"])
def test_unknown_objects_fail_closed_instead_of_being_stringified(container_only, monkeypatch, tmp_path, odd):
    with pytest.raises(TypeError, match="not JSON serializable"):
        leaky_run(container_only, monkeypatch, tmp_path, "r8-A-odd", odd=odd)
    raw = json.loads(core.raw_path(tmp_path, "r8-A-odd").read_text(encoding="utf-8"))
    assert raw["status"] == "failed" and raw["error"]["type"] == "TypeError"
    assert raw["error"]["serialization"].startswith("TypeError: Object of type")
    assert "versions" not in raw and "passes" not in raw and raw["run_id"] == "r8-A-odd"
    with pytest.raises(FileExistsError):  # the claim still protects the id
        leaky_run(container_only, monkeypatch, tmp_path, "r8-A-odd")


def test_assert_plain_json_rejects_subclasses_tuples_and_non_str_keys(container_only):
    core.assert_plain_json({"a": [1, 2.5, True, None, "x", {"b": []}]})
    for bad, where in [
        ({"v": container_only.FakeVersion("1")}, "$.v"),
        ({"t": (1, 2)}, "$.t"),
        ({1: "a"}, "key 1"),
        ([{"n": float}], "$[0].n"),
    ]:
        with pytest.raises(TypeError, match=re.escape(where)):
            core.assert_plain_json(bad)
    assert core.to_plain_json({"x": float("nan"), "y": (1, 2)}) == {"x": None, "y": [1, 2]}
