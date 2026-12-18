"""Offline contract checks for the isolated P6 Modal candidate."""

from __future__ import annotations

import asyncio
import hashlib
import io
import json
import logging
import subprocess
import sys
from pathlib import Path
from types import ModuleType, SimpleNamespace

import pytest

import serve.p6_modal as service


def _registered_function():
    return next(
        value
        for key, value in vars(service.predict_http).items()
        if key.startswith("_sync_original_")
    )


def _ok_result(**extra):
    return {
        "status": "ok",
        "calories": 123.0,
        "protein": 4.5,
        "carbs": 20.0,
        "fat": 3.0,
        **extra,
    }


def test_modal_endpoint_is_pinned_authenticated_and_source_is_allowlisted():
    from serve import bakeoff_modal

    function = _registered_function()
    webhook = function._webhook_config

    assert service.app.name == service.APP_NAME == "fitcore-nutrition-v2"
    assert webhook.method == "POST"
    assert webhook.requested_suffix == service.ENDPOINT_LABEL
    assert webhook.requires_proxy_auth is True
    assert webhook.web_endpoint_docs is False
    assert function._function_info.web_info.unauthenticated is False
    assert function._function_info.timeout == 300
    assert function._function_info.startup_timeout == 300
    assert function._function_info.gpus[0][0] == "L40S"
    assert function._spec.volumes["/vol-gemma"].name == "nutrition-hf-cache"
    assert service.RUNTIME_HF_HOME == "/vol-gemma/hf"

    assert service.VLLM_VERSION == bakeoff_modal.VLLM_VERSION == "0.34.0"
    assert (service.MODEL_REPO, service.MODEL_REVISION) == bakeoff_modal.MODELS["gemma-4-e4b"]
    assert service.GPU == bakeoff_modal.GPU_LARGE == "L40S"
    assert service.FASTEMBED_VERSION == "0.9.1"
    assert service.FASTEMBED_VENV == "/opt/embed-venv"
    assert service.FASTEMBED_CACHE_DIR == "/opt/fastembed-cache"
    assert service.FASTEMBED_INSTALL_COMMAND.endswith("fastembed==0.9.1")
    assert service.MAX_TOKENS == 200
    assert service.SCALEDOWN_WINDOW_SECONDS <= 120
    assert service.FASTEMBED_PREWARM_COMMAND.endswith("'")
    assert "_P6Retriever(diagnostic=True)" in service.P6_RETRIEVER_PROBE_COMMAND
    assert 'retriever.search("raw apple", 3)' in service.P6_RETRIEVER_PROBE_COMMAND
    assert "from pipeline.inference import predict" in service.P6_RETRIEVER_PROBE_COMMAND
    assert 'predict("raw apple", llm, retriever)' in service.P6_RETRIEVER_PROBE_COMMAND
    assert "retriever._p6_embedder.close()" in service.P6_RETRIEVER_PROBE_COMMAND

    assert service.RUNTIME_SOURCE_FILES.count("serve/p6_modal.py") == 1
    assert service.RUNTIME_SOURCE_FILES.count("serve/p6_embed.py") == 1
    assert all("eval" not in path and "tests" not in path for path in service.RUNTIME_SOURCE_FILES)
    assert set(service.CATALOG_ARTIFACTS) == {
        "catalog-r3.jsonl",
        "catalog-emb-32a1b79133c3.npy",
    }
    assert all(".env" not in path and "raw" not in path for path in service.RUNTIME_SOURCE_FILES)


def test_catalog_artifact_hashes_are_checked_using_synthetic_files(tmp_path, monkeypatch):
    content = {
        "catalog-r3.jsonl": b"synthetic catalog\n",
        "catalog-emb-32a1b79133c3.npy": b"synthetic vector bytes",
    }
    expected = {name: hashlib.sha256(data).hexdigest() for name, data in content.items()}
    for name, data in content.items():
        (tmp_path / name).write_bytes(data)
    monkeypatch.setattr(service, "CATALOG_ARTIFACTS", expected)

    service._verify_catalog_artifacts(tmp_path)

    (tmp_path / "catalog-r3.jsonl").write_bytes(b"changed")
    with pytest.raises(RuntimeError, match="integrity"):
        service._verify_catalog_artifacts(tmp_path)


@pytest.mark.skipif(
    not all((Path(service.BUILD_DIR) / name).is_file() for name in service.CATALOG_ARTIFACTS),
    reason="local catalog artifacts not present",
)
def test_local_catalog_artifacts_match_their_pinned_hashes():
    service._verify_catalog_artifacts()


def test_runtime_uses_pinned_vllm_settings_and_narrow_batch_adapter(monkeypatch):
    captured = {}

    class FakeEngine:
        def __init__(self, **kwargs):
            captured["engine"] = kwargs

        def chat(self, conversations, sampling, **kwargs):
            captured["chat"] = (conversations, sampling, kwargs)
            return [
                SimpleNamespace(outputs=[SimpleNamespace(text="ok", finish_reason="stop")]),
                SimpleNamespace(outputs=[SimpleNamespace(text="partial", finish_reason="length")]),
            ]

    class FakeSamplingParams:
        def __init__(self, **kwargs):
            captured["sampling"] = kwargs

    fake_vllm = ModuleType("vllm")
    fake_vllm.LLM = FakeEngine
    fake_vllm.SamplingParams = FakeSamplingParams
    monkeypatch.setitem(sys.modules, "vllm", fake_vllm)
    order = []
    retriever = object()

    def make_retriever():
        order.append("retriever")
        return retriever

    # The real artifacts are checked above (test_local_catalog_artifacts_match_their_pinned_hashes);
    # here only that the runtime checks them before it builds the retriever.
    monkeypatch.setattr(service, "_verify_catalog_artifacts", lambda: order.append("verify"))
    monkeypatch.setattr(service, "_P6Retriever", make_retriever)
    monkeypatch.setattr(service, "_RUNTIME", None)

    llm, actual_retriever = service._get_runtime()
    conversations = [[{"role": "user", "content": "synthetic test"}]]
    replies = llm.batch(conversations)

    assert actual_retriever is retriever
    assert order == ["verify", "retriever"]
    assert captured["engine"] == {
        "model": "google/gemma-4-E4B-it",
        "revision": "4ecc2ba63bcac23ba4a767fc87025b1450f84c9c",
        "max_model_len": 4096,
        "gpu_memory_utilization": 0.85,
        "limit_mm_per_prompt": {"image": 0, "video": 0, "audio": 0},
        "seed": 0,
    }
    assert captured["sampling"] == {"temperature": 0.0, "max_tokens": 200}
    assert captured["chat"] == (
        conversations,
        llm._sampling_params,
        {"chat_template_kwargs": {"enable_thinking": False}, "use_tqdm": False},
    )
    assert replies == ["ok", None]


def test_embedder_uses_persistent_offline_worker_and_validates_384d_vectors(monkeypatch):
    captured = {}
    monkeypatch.setenv("LD_LIBRARY_PATH", "/synthetic/lib")
    monkeypatch.setenv("PATH", "/synthetic/bin")
    monkeypatch.setenv("HOME", "/synthetic/home")
    monkeypatch.setenv("LANG", "C.UTF-8")
    monkeypatch.setenv("HF_TOKEN", "must-not-enter-child-environment")

    class FakeInput:
        def write(self, line):
            captured.setdefault("requests", []).append(line)

        def flush(self):
            pass

        def close(self):
            captured["input_closed"] = True

    class FakeOutput:
        def readline(self):
            return json.dumps([1.0, *([0.0] * (service.EMBEDDING_DIMENSION - 1))]) + "\n"

    class FakeProcess:
        stdin = FakeInput()
        stdout = FakeOutput()

        def poll(self):
            return None

        def wait(self, timeout=None):
            captured["waited"] = timeout
            return 0

        def terminate(self):
            captured["terminated"] = True

        def kill(self):
            captured["killed"] = True

    process = FakeProcess()

    def fake_popen(args, **kwargs):
        captured["args"] = args
        captured["kwargs"] = kwargs
        return process

    monkeypatch.setattr(service.subprocess, "Popen", fake_popen)
    embedder = service._P6Embedder()

    first = list(embedder.query_embed(["synthetic query"]))
    second = list(embedder.query_embed(["another synthetic query"]))

    assert first == second == [[1.0, *([0.0] * (service.EMBEDDING_DIMENSION - 1))]]
    assert captured["args"] == [service.FASTEMBED_PYTHON, service.EMBED_WORKER_PATH]
    assert captured["kwargs"]["env"]["HF_HUB_OFFLINE"] == "1"
    assert captured["kwargs"]["env"]["FASTEMBED_CACHE_PATH"] == service.FASTEMBED_CACHE_DIR
    child_env = captured["kwargs"]["env"]
    assert child_env["LD_LIBRARY_PATH"] == "/synthetic/lib"
    assert child_env["PATH"] == "/synthetic/bin"
    assert child_env["HOME"] == "/synthetic/home"
    assert child_env["LANG"] == "C.UTF-8"
    assert "HF_TOKEN" not in child_env
    assert child_env["OMP_NUM_THREADS"] == "1"
    assert child_env["OPENBLAS_NUM_THREADS"] == "1"
    assert child_env["ORT_NUM_THREADS"] == "1"
    assert captured["kwargs"]["stderr"] == subprocess.DEVNULL
    assert len(captured["requests"]) == 2
    assert service.FASTEMBED_PREWARM_COMMAND.endswith("'")
    embedder.close()


def test_existing_retriever_embedding_rank_uses_injected_vector_unchanged():
    import numpy as np

    from pipeline.retrieve import Retriever

    class FakeEmbedder:
        def query_embed(self, queries):
            assert queries == ["synthetic query"]
            return iter([[1.0, 0.0]])

    retriever = object.__new__(service._P6Retriever)
    retriever.pool = 2
    retriever._p6_embedder = FakeEmbedder()
    retriever._doc_vectors = np.array([[1, 0], [0, 1], [-1, 0]], dtype=np.float32)

    assert Retriever._embed_ranked(retriever, "synthetic query") == [0, 1]


def test_invalid_embedding_dimensions_release_the_worker(monkeypatch):
    class FakeInput:
        closed = False

        def write(self, _line):
            pass

        def flush(self):
            pass

        def close(self):
            self.closed = True

    class FakeOutput:
        def readline(self):
            return json.dumps([1.0] * (service.EMBEDDING_DIMENSION - 1)) + "\n"

    class FakeProcess:
        stdin = FakeInput()
        stdout = FakeOutput()
        terminated = False

        def poll(self):
            return None

        def terminate(self):
            self.terminated = True

        def wait(self, timeout=None):
            return 0

        def kill(self):
            raise AssertionError("worker should terminate cleanly")

    process = FakeProcess()
    monkeypatch.setattr(service.subprocess, "Popen", lambda *_args, **_kwargs: process)
    embedder = service._P6Embedder()

    with pytest.raises(RuntimeError, match="embedding worker is unavailable"):
        list(embedder.query_embed(["synthetic query"]))

    assert embedder._process is None
    assert process.terminated
    assert process.stdin.closed


def test_fastembed_child_uses_cached_model_and_emits_only_vectors(monkeypatch):
    import serve.p6_embed as worker

    captured = {}
    vector = [0.25, *([0.0] * (worker.EMBEDDING_DIMENSION - 1))]

    class FakeTextEmbedding:
        def __init__(self, model_name, cache_dir):
            captured["model"] = model_name
            captured["cache_dir"] = cache_dir

        def query_embed(self, queries):
            captured["queries"] = queries
            return iter([vector])

    monkeypatch.setitem(sys.modules, "fastembed", SimpleNamespace(TextEmbedding=FakeTextEmbedding))
    monkeypatch.setattr(worker.os, "environ", {})
    monkeypatch.setattr(worker.sys, "stdin", io.StringIO('"synthetic query"\n'))
    output = io.StringIO()
    monkeypatch.setattr(worker.sys, "stdout", output)

    worker.main()

    assert captured == {
        "model": service.EMBED_MODEL,
        "cache_dir": service.FASTEMBED_CACHE_DIR,
        "queries": ["synthetic query"],
    }
    assert json.loads(output.getvalue()) == vector
    assert worker.os.environ["HF_HUB_OFFLINE"] == "1"
    assert worker.os.environ["FASTEMBED_CACHE_PATH"] == service.FASTEMBED_CACHE_DIR


def test_meal_validation_and_success_response_do_not_reflect_input(monkeypatch):
    import pipeline.inference

    sensitive_meal = "private special dinner"
    captured = []
    monkeypatch.setattr(service, "_get_runtime", lambda: (object(), object()))

    def predict(meal, llm, retriever):
        captured.append(meal)
        return _ok_result(debug=sensitive_meal, raw_reply=sensitive_meal)

    monkeypatch.setattr(pipeline.inference, "predict", predict)

    result = service.handle_payload({"meal": f"  {sensitive_meal}  "})
    assert captured == [sensitive_meal]
    assert result == {
        "status": "ok",
        "calories": 123.0,
        "protein": 4.5,
        "carbs": 20.0,
        "fat": 3.0,
    }
    assert sensitive_meal not in repr(result)


@pytest.mark.parametrize(
    "payload",
    [
        None,
        [],
        {"meal": "   "},
        {"meal": "x" * (service.MAX_MEAL_CHARS + 1)},
        {"meal": "sensitive phrase", "extra": "sensitive phrase"},
        {"warmup": 1},
        {"warmup": True, "meal": "sensitive phrase"},
    ],
)
def test_invalid_payloads_return_generic_400_without_reflection(payload):
    with pytest.raises(service.ServiceHTTPError) as error:
        service.handle_payload(payload)

    assert error.value.status_code == 400
    assert error.value.detail == "invalid_request"
    assert "sensitive phrase" not in str(error.value)


def test_warmup_uses_only_fixed_phrase_and_requires_valid_prediction(monkeypatch):
    import pipeline.inference

    captured = []
    monkeypatch.setattr(service, "_get_runtime", lambda: (object(), object()))
    monkeypatch.setattr(
        pipeline.inference,
        "predict",
        lambda meal, llm, retriever: captured.append(meal) or _ok_result(),
    )

    assert service.handle_payload({"warmup": True}) == {"status": "ready"}
    assert captured == ["one banana"]

    monkeypatch.setattr(pipeline.inference, "predict", lambda meal, llm, retriever: {"status": "unknown"})
    with pytest.raises(service.ServiceHTTPError) as error:
        service.handle_payload({"warmup": True})
    assert error.value.status_code == 503
    assert error.value.detail == "temporarily_unavailable"


def test_operational_error_is_generic_and_not_logged(monkeypatch, caplog):
    import pipeline.inference

    sensitive_meal = "never log this private meal"
    monkeypatch.setattr(service, "_get_runtime", lambda: (object(), object()))

    def fail(meal, llm, retriever):
        raise RuntimeError(f"vLLM failed while handling {meal}")

    monkeypatch.setattr(pipeline.inference, "predict", fail)
    with caplog.at_level(logging.DEBUG):
        with pytest.raises(service.ServiceHTTPError) as error:
            service.handle_payload({"meal": sensitive_meal})

    assert error.value.status_code == 503
    assert error.value.detail == "temporarily_unavailable"
    assert "stage=inference" in caplog.text
    assert "exception_type=RuntimeError" in caplog.text
    assert "p6_modal.py:" in caplog.text
    assert sensitive_meal not in str(error.value)
    assert sensitive_meal not in caplog.text
    assert "vLLM failed while handling" not in caplog.text
    assert str(Path(service.__file__).resolve().parent) not in caplog.text


@pytest.mark.parametrize("stage", ["runtime", "validation"])
def test_runtime_and_validation_failures_log_only_sanitized_diagnostics(stage, monkeypatch, caplog):
    import pipeline.inference

    private_text = "private runtime details"
    if stage == "runtime":
        def fail_runtime():
            raise RuntimeError(private_text)

        monkeypatch.setattr(service, "_get_runtime", fail_runtime)
    else:
        monkeypatch.setattr(service, "_get_runtime", lambda: (object(), object()))
        monkeypatch.setattr(
            pipeline.inference,
            "predict",
            lambda *_args: {"status": "ok", "calories": private_text},
        )

    with caplog.at_level(logging.ERROR):
        with pytest.raises(service.ServiceHTTPError) as error:
            service.handle_payload({"meal": "synthetic private meal"})

    assert error.value.status_code == 503
    assert error.value.detail == "temporarily_unavailable"
    assert f"stage={stage}" in caplog.text
    assert "exception_type=RuntimeError" in caplog.text
    assert "p6_modal.py:" in caplog.text
    assert private_text not in caplog.text
    assert "synthetic private meal" not in caplog.text
    assert str(Path(service.__file__).resolve().parent) not in caplog.text


def test_raw_http_json_errors_are_generic_and_do_not_echo_body():
    sensitive_body = b'{"meal": "private body phrase"'

    class InvalidJsonRequest:
        async def json(self):
            raise ValueError(sensitive_body.decode("utf-8"))

    with pytest.raises(service.ServiceHTTPError) as error:
        asyncio.run(service._handle_http_request(InvalidJsonRequest()))

    assert error.value.status_code == 400
    assert error.value.detail == "invalid_request"
    assert "private body phrase" not in str(error.value)
