"""Offline contract checks for the isolated P6 Modal candidate."""

from __future__ import annotations

import asyncio
import hashlib
import logging
import sys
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
    assert function._spec.volumes["/cache"].name == "nutrition-hf-cache"

    assert service.VLLM_VERSION == bakeoff_modal.VLLM_VERSION == "0.34.0"
    assert (service.MODEL_REPO, service.MODEL_REVISION) == bakeoff_modal.MODELS["gemma-4-e4b"]
    assert service.GPU == bakeoff_modal.GPU_LARGE == "L40S"
    assert service.FASTEMBED_VERSION == "0.9.1"
    assert service.MAX_TOKENS == 200
    assert service.SCALEDOWN_WINDOW_SECONDS <= 120
    assert service.FASTEMBED_PREWARM_COMMAND.endswith("'")

    assert service.RUNTIME_SOURCE_FILES.count("serve/p6_modal.py") == 1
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


def test_runtime_uses_pinned_vllm_settings_and_narrow_batch_adapter(monkeypatch):
    import pipeline.retrieve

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
    retriever = object()
    monkeypatch.setattr(pipeline.retrieve, "Retriever", lambda: retriever)
    monkeypatch.setattr(service, "_RUNTIME", None)

    llm, actual_retriever = service._get_runtime()
    conversations = [[{"role": "user", "content": "synthetic test"}]]
    replies = llm.batch(conversations)

    assert actual_retriever is retriever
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
    assert sensitive_meal not in str(error.value)
    assert sensitive_meal not in caplog.text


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
