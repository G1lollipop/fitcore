"""Isolated production candidate for the P6 nutrition inference path.

This file defines one authenticated Modal POST endpoint. The endpoint accepts either
``{"meal": "..."}`` or the fixed ``{"warmup": true}`` marker. It never stores or logs
request text, model replies, or exception messages.
"""

from __future__ import annotations

import atexit
import hashlib
import json
import logging
import math
import os
import subprocess
import threading
from collections.abc import Mapping
from pathlib import Path, PurePosixPath
from typing import Any

import modal

from data.foods import BUILD_DIR
from pipeline.retrieve import Retriever

try:
    from fastapi import Request
except ImportError:
    # FastAPI is provided by the pinned vLLM image; keep imports and offline tests light.
    class Request:  # type: ignore[no-redef]
        pass

APP_NAME = "fitcore-nutrition-v2"
ENDPOINT_LABEL = "nutrition-v2"
ENDPOINT_METHOD = "POST"
REQUIRES_PROXY_AUTH = True
ENDPOINT_DOCS = False

VLLM_VERSION = "0.34.0"
GPU = "L40S"
MODEL_REPO = "google/gemma-4-E4B-it"
MODEL_REVISION = "4ecc2ba63bcac23ba4a767fc87025b1450f84c9c"
MAX_MODEL_LEN = 4096
GPU_MEMORY_UTILIZATION = 0.85
MAX_TOKENS = 200
MAX_MEAL_CHARS = 2000
SCALEDOWN_WINDOW_SECONDS = 60

EMBED_MODEL = "BAAI/bge-small-en-v1.5"
EMBEDDING_DIMENSION = 384
FASTEMBED_VERSION = "0.9.1"
FASTEMBED_VENV = "/opt/embed-venv"
FASTEMBED_PYTHON = f"{FASTEMBED_VENV}/bin/python"
FASTEMBED_CACHE_DIR = "/opt/fastembed-cache"
EMBED_WORKER_PATH = "/opt/fitcore/nutrition/serve/p6_embed.py"
EMBED_WORKER_PASSTHROUGH_ENV = ("LD_LIBRARY_PATH", "PATH", "HOME", "LANG")
EMBED_WORKER_THREAD_ENV = {
    "OMP_NUM_THREADS": "1",
    "OPENBLAS_NUM_THREADS": "1",
    "MKL_NUM_THREADS": "1",
    "NUMEXPR_NUM_THREADS": "1",
    "ORT_NUM_THREADS": "1",
    "RAYON_NUM_THREADS": "1",
    "TOKENIZERS_PARALLELISM": "false",
}
FASTEMBED_INSTALL_COMMAND = (
    f"{FASTEMBED_PYTHON} -m pip install --no-cache-dir fastembed=={FASTEMBED_VERSION}"
)
FASTEMBED_PREWARM_COMMAND = (
    f"{FASTEMBED_PYTHON} -c 'from fastembed import TextEmbedding; "
    f"TextEmbedding(\"{EMBED_MODEL}\", cache_dir=\"{FASTEMBED_CACHE_DIR}\")'"
)

IMAGE_ROOT = PurePosixPath("/opt/fitcore/nutrition")
IMAGE_BUILD_DIR = IMAGE_ROOT / "data" / "build"

# Explicit allowlist. In particular, no eval, tests, local datasets, environment files,
# or project-wide source directory is added to the production image.
RUNTIME_SOURCE_FILES = (
    "serve/__init__.py",
    "serve/p6_modal.py",
    "serve/p6_embed.py",
    "data/__init__.py",
    "data/foods.py",
    "pipeline/__init__.py",
    "pipeline/inference.py",
    "pipeline/prompts.py",
    "pipeline/compute.py",
    "pipeline/quantity.py",
    "pipeline/catalog.py",
    "pipeline/retrieve.py",
)

CATALOG_ARTIFACTS = {
    "catalog-r3.jsonl": "96e3b53dbb8d1e828ef772e45252e52cd97efa4b478f5c6e918dbb46b0cb57f4",
    "catalog-emb-32a1b79133c3.npy": "3cd32a8611085770cb61717ad26f1af117e9dcfe410b522e80a4987ea8234cec",
}

P6_RETRIEVER_PROBE_COMMAND = r"""python - <<'PY'
import sys
import types

modal = types.ModuleType("modal")

class _Image:
    @classmethod
    def debian_slim(cls, **kwargs):
        return cls()
    def uv_pip_install(self, *args):
        return self
    def env(self, *args):
        return self
    def run_commands(self, *args):
        return self
    def add_local_file(self, *args, **kwargs):
        return self

class _App:
    def __init__(self, name):
        self.name = name
    def function(self, **kwargs):
        return lambda function: function

class _Volume:
    @staticmethod
    def from_name(name, **kwargs):
        return types.SimpleNamespace(name=name)

modal.Image = _Image
modal.App = _App
modal.Volume = _Volume
modal.fastapi_endpoint = lambda **kwargs: (lambda function: function)
sys.modules["modal"] = modal

import serve.p6_modal as service
retriever = service._P6Retriever(diagnostic=True)
try:
    assert retriever.search("raw apple", 3)
    from pipeline.inference import predict

    class _SyntheticLLM:
        def __init__(self):
            self.calls = 0
        def batch(self, conversations):
            self.calls += 1
            if self.calls == 1:
                return ['{"status":"ok","items":[{"mention":"apple","qty":1,"unit":null}]}']
            if self.calls == 2:
                return ['{"pick":1,"portion":"a"}' for _ in conversations]
            raise AssertionError("unexpected model batch")

    llm = _SyntheticLLM()
    result = predict("raw apple", llm, retriever)
    assert result.get("status") == "ok"
    assert all(key in result for key in ("calories", "protein", "carbs", "fat"))
    assert llm.calls == 2
finally:
    retriever._p6_embedder.close()
PY"""

_NUTRITION_ROOT = Path(__file__).resolve().parents[1]

app = modal.App(APP_NAME)
hf_cache = modal.Volume.from_name("nutrition-hf-cache", create_if_missing=False)

image = (
    modal.Image.debian_slim(python_version="3.12")
    .uv_pip_install(f"vllm=={VLLM_VERSION}")
    .uv_pip_install("pandas>=2.2")
    .env(
        {
            "HF_HOME": "/cache/hf",
            "HF_HUB_ENABLE_HF_TRANSFER": "0",
            "FASTEMBED_CACHE_PATH": "/opt/fastembed-cache",
            "VLLM_LOGGING_LEVEL": "ERROR",
            "PYTHONPATH": str(IMAGE_ROOT),
        }
    )
    # Keep fastembed's older huggingface-hub requirement out of vLLM's environment. Bake its
    # model cache before runtime workers are forced offline.
    .run_commands(
        f"python -m venv {FASTEMBED_VENV}",
        FASTEMBED_INSTALL_COMMAND,
        FASTEMBED_PREWARM_COMMAND,
    )
)

for _relative_path in RUNTIME_SOURCE_FILES:
    image = image.add_local_file(
        _NUTRITION_ROOT / _relative_path,
        str(IMAGE_ROOT / _relative_path),
        copy=True,
    )

for _artifact_name in CATALOG_ARTIFACTS:
    image = image.add_local_file(
        Path(BUILD_DIR) / _artifact_name,
        str(IMAGE_BUILD_DIR / _artifact_name),
        copy=True,
    )

RUNTIME_HF_HOME = "/vol-gemma/hf"
image = image.env({"PYTHONPATH": str(IMAGE_ROOT), "HF_HOME": RUNTIME_HF_HOME})
image = image.run_commands(P6_RETRIEVER_PROBE_COMMAND)

VOLUMES = {"/vol-gemma": hf_cache}


class ServiceHTTPError(Exception):
    """Local fallback used only when FastAPI is absent from the development venv."""

    def __init__(self, status_code: int, detail: str):
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


class InvalidRequest(ValueError):
    pass


class _P6Embedder:
    """Proxy query vectors from one long-lived fastembed process in the isolated venv."""

    def __init__(self, *, diagnostic: bool = False):
        self._process: subprocess.Popen | None = None
        self._diagnostic = diagnostic
        self._lock = threading.Lock()
        atexit.register(self.close)

    def query_embed(self, queries):
        for query in queries:
            yield self._query(query)

    def _start(self) -> subprocess.Popen:
        child_env = {key: os.environ[key] for key in EMBED_WORKER_PASSTHROUGH_ENV if key in os.environ}
        child_env.update(
            {
                "HF_HOME": "/cache/hf",
                "HF_HUB_OFFLINE": "1",
                "FASTEMBED_CACHE_PATH": FASTEMBED_CACHE_DIR,
                "PYTHONUNBUFFERED": "1",
                **EMBED_WORKER_THREAD_ENV,
            }
        )
        process = subprocess.Popen(
            [FASTEMBED_PYTHON, EMBED_WORKER_PATH],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=None if self._diagnostic else subprocess.DEVNULL,
            text=True,
            encoding="utf-8",
            bufsize=1,
            env=child_env,
        )
        self._process = process
        return process

    def _query(self, query: str) -> list[float]:
        if not isinstance(query, str):
            raise RuntimeError("embedding worker received invalid input")
        with self._lock:
            process = self._process
            if process is None or process.poll() is not None:
                process = self._start()
            if process.stdin is None or process.stdout is None:
                self._process = None
                raise RuntimeError("embedding worker is unavailable")
            try:
                process.stdin.write(json.dumps(query, ensure_ascii=False) + "\n")
                process.stdin.flush()
                line = process.stdout.readline()
                response = json.loads(line) if line else None
            except Exception:
                self._release(process)
                raise RuntimeError("embedding worker is unavailable") from None
            if not isinstance(response, list) or len(response) != EMBEDDING_DIMENSION:
                self._release(process)
                raise RuntimeError("embedding worker is unavailable")
            if any(
                isinstance(value, bool)
                or not isinstance(value, (int, float))
                or not math.isfinite(value)
                for value in response
            ):
                self._release(process)
                raise RuntimeError("embedding worker returned an invalid vector")
            vector = [float(value) for value in response]
            if not any(value != 0 for value in vector):
                self._release(process)
                raise RuntimeError("embedding worker returned an invalid vector")
            return vector

    def _release(self, process: subprocess.Popen) -> None:
        if self._process is process:
            self._process = None
        try:
            if process.stdin is not None:
                process.stdin.close()
        except Exception:
            pass
        try:
            if process.poll() is None:
                process.terminate()
            process.wait(timeout=2)
        except Exception:
            try:
                process.kill()
            except Exception:
                pass

    def close(self) -> None:
        process, self._process = self._process, None
        if process is None:
            return
        self._release(process)


class _P6Retriever(Retriever):
    """Injected embedding transport; inherited retrieval and RRF stay unchanged."""

    def __init__(self, *, diagnostic: bool = False):
        super().__init__()
        self._p6_embedder = _P6Embedder(diagnostic=diagnostic)

    @property
    def _embedder(self):
        return self._p6_embedder


def _http_error(status_code: int, detail: str) -> Exception:
    """Create the FastAPI error in the Modal image without requiring it for local imports."""
    try:
        from fastapi import HTTPException
    except ImportError:
        return ServiceHTTPError(status_code, detail)
    return HTTPException(status_code=status_code, detail=detail)


def _validate_payload(payload: object) -> tuple[bool, str | None]:
    """Return (is_warmup, meal), rejecting unknown fields without reflecting their values."""
    if not isinstance(payload, dict):
        raise InvalidRequest
    if set(payload) == {"warmup"} and payload.get("warmup") is True:
        return True, None
    if set(payload) != {"meal"}:
        raise InvalidRequest

    meal = payload["meal"]
    if not isinstance(meal, str) or not meal.strip() or len(meal) > MAX_MEAL_CHARS:
        raise InvalidRequest
    return False, meal.strip()


def _verify_catalog_artifacts(build_dir: Path | str = BUILD_DIR) -> None:
    """Verify the two baked runtime artifacts before constructing a Retriever."""
    base = Path(build_dir)
    for filename, expected_sha256 in CATALOG_ARTIFACTS.items():
        path = base / filename
        if not path.is_file():
            raise RuntimeError("required catalog artifact is missing")
        with path.open("rb") as artifact:
            actual_sha256 = hashlib.file_digest(artifact, "sha256").hexdigest()
        if actual_sha256 != expected_sha256:
            raise RuntimeError("required catalog artifact failed integrity verification")


class _VllmChat:
    """Expose the narrow ``batch(conversations) -> list[str | None]`` pipeline interface."""

    def __init__(self, engine: Any, sampling_params: Any):
        self._engine = engine
        self._sampling_params = sampling_params

    def batch(self, conversations: list[list[dict[str, str]]]) -> list[str | None]:
        outputs = self._engine.chat(
            conversations,
            self._sampling_params,
            chat_template_kwargs={"enable_thinking": False},
            use_tqdm=False,
        )
        replies: list[str | None] = []
        for output in outputs:
            candidates = getattr(output, "outputs", None)
            if not candidates or getattr(candidates[0], "finish_reason", None) != "stop":
                replies.append(None)
            else:
                replies.append(candidates[0].text)
        return replies


_RUNTIME: tuple[_VllmChat, Any] | None = None


def _get_runtime() -> tuple[_VllmChat, Any]:
    """Load one pinned model and one retriever lazily in each isolated container."""
    global _RUNTIME
    if _RUNTIME is not None:
        return _RUNTIME

    _verify_catalog_artifacts()

    from vllm import LLM, SamplingParams

    engine = LLM(
        model=MODEL_REPO,
        revision=MODEL_REVISION,
        max_model_len=MAX_MODEL_LEN,
        gpu_memory_utilization=GPU_MEMORY_UTILIZATION,
        limit_mm_per_prompt={"image": 0, "video": 0, "audio": 0},
        seed=0,
    )
    llm = _VllmChat(engine, SamplingParams(temperature=0.0, max_tokens=MAX_TOKENS))
    retriever = _P6Retriever()
    _RUNTIME = llm, retriever
    return _RUNTIME


def _public_result(result: object) -> dict[str, Any]:
    """Allowlist only the stable inference contract; never return model text or debug fields."""
    if not isinstance(result, Mapping):
        raise RuntimeError("invalid inference result")
    if result.get("status") == "unknown":
        return {"status": "unknown"}
    if result.get("status") != "ok":
        raise RuntimeError("invalid inference result")

    macros: dict[str, float] = {}
    for key in ("calories", "protein", "carbs", "fat"):
        value = result.get(key)
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise RuntimeError("invalid inference result")
        numeric = float(value)
        if not math.isfinite(numeric) or numeric < 0:
            raise RuntimeError("invalid inference result")
        macros[key] = numeric
    return {"status": "ok", **macros}


def _safe_frame_summary(exc: BaseException) -> str:
    frames = []
    current = exc.__traceback__
    while current is not None:
        filename = Path(current.tb_frame.f_code.co_filename).name
        frames.append(f"{filename}:{current.tb_lineno}")
        current = current.tb_next
    return ",".join(frames[-8:]) or "none"


def _log_internal_failure(stage: str, exc: BaseException) -> None:
    logging.getLogger("fitcore.p6").error(
        "P6 internal failure stage=%s exception_type=%s frames=%s",
        stage,
        type(exc).__name__,
        _safe_frame_summary(exc),
    )


def _raise_unavailable(stage: str, exc: BaseException) -> None:
    _log_internal_failure(stage, exc)
    raise _http_error(503, "temporarily_unavailable") from None


def handle_payload(payload: object) -> dict[str, Any]:
    """Validate and run one request, returning only a sanitized public result."""
    try:
        is_warmup, meal = _validate_payload(payload)
    except InvalidRequest:
        raise _http_error(400, "invalid_request") from None

    try:
        llm, retriever = _get_runtime()
    except Exception as exc:
        _raise_unavailable("runtime", exc)

    try:
        from pipeline.inference import predict

        # A warmup always uses this fixed synthetic phrase, never a caller-supplied meal.
        result = predict("one banana", llm, retriever) if is_warmup else predict(meal, llm, retriever)
    except Exception as exc:
        _raise_unavailable("inference", exc)

    try:
        public_result = _public_result(result)
        if is_warmup:
            if public_result.get("status") != "ok":
                raise RuntimeError("warmup inference did not resolve")
            return {"status": "ready"}
        return public_result
    except Exception as exc:
        _raise_unavailable("validation", exc)


async def _handle_http_request(request: Request) -> dict[str, Any]:
    """Read raw JSON through Request so FastAPI cannot echo invalid body contents."""
    try:
        payload = await request.json()
    except Exception:
        raise _http_error(400, "invalid_request") from None
    return handle_payload(payload)


@app.function(
    image=image,
    gpu=GPU,
    volumes=VOLUMES,
    timeout=5 * 60,
    startup_timeout=5 * 60,
    min_containers=0,
    max_containers=1,
    scaledown_window=SCALEDOWN_WINDOW_SECONDS,
    include_source=False,
)
@modal.fastapi_endpoint(
    method=ENDPOINT_METHOD,
    label=ENDPOINT_LABEL,
    docs=ENDPOINT_DOCS,
    requires_proxy_auth=REQUIRES_PROXY_AUTH,
)
async def predict_http(request: Request) -> dict[str, Any]:
    """Authenticated HTTPS POST entry point with non-reflecting raw-body validation."""
    return await _handle_http_request(request)
