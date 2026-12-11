"""Phase 2 bake-off: run untuned open models over a batch of chat prompts with vLLM on Modal.

Offline batch generation (``LLM.chat``), not a server: one container loads one model,
answers every prompt in one batch, and exits. That is the cheapest way to score a set.
Called from ``eval/run.py --backend vllm``; it can also be smoke-tested directly:

    modal run serve/bakeoff_modal.py --model qwen3.5-0.8b

Pinned: the vLLM version, every model revision, and the GPU: L4 (24 GB) by default, L40S (48 GB)
for the R6.2 models whose bf16 weights leave the L4 no room (``LARGE``). Weights are cached in the
``nutrition-hf-cache`` Volume so only the first run downloads them.
"""

from __future__ import annotations

import time

import modal

VLLM_VERSION = "0.34.0"
GPU = "L4"
GPU_LARGE = "L40S"

# alias -> (Hugging Face repo, pinned revision). All Apache 2.0, ungated.
MODELS = {
    "qwen3.5-0.8b": ("Qwen/Qwen3.5-0.8B", "2fc06364715b967f1860aea9cf38778875588b17"),
    "qwen3.5-2b": ("Qwen/Qwen3.5-2B", "15852e8c16360a2fea060d615a32b45270f8a8fc"),
    "qwen3.5-4b": ("Qwen/Qwen3.5-4B", "851bf6e806efd8d0a36b00ddf55e13ccb7b8cd0a"),
    "gemma-4-e2b": ("google/gemma-4-E2B-it", "4adf15748de9e1a0097b6274cee9c15836c41c37"),
    # R6.2 size ladder: 8.0B and 9.7B parameters, ~16 and ~19 GB in bf16.
    "gemma-4-e4b": ("google/gemma-4-E4B-it", "4ecc2ba63bcac23ba4a767fc87025b1450f84c9c"),
    "qwen3.5-9b": ("Qwen/Qwen3.5-9B", "c202236235762e1c871ad0ccb60c8ee5ba337b9a"),
}
LARGE = {"gemma-4-e4b", "qwen3.5-9b"}


def function_name(alias: str) -> str:
    """The Modal function that serves this alias: ``generate`` (L4) or ``generate_large`` (L40S)."""
    large = alias in LARGE or alias.startswith("run:gemma4-e4b")  # fine-tuned E4B runs (R6.4)
    return "generate_large" if large else "generate"


app = modal.App("fitcore-nutrition-bakeoff")
hf_cache = modal.Volume.from_name("nutrition-hf-cache", create_if_missing=True)
runs_vol = modal.Volume.from_name("nutrition-runs", create_if_missing=True)
image = (
    modal.Image.debian_slim(python_version="3.12")
    .uv_pip_install(f"vllm=={VLLM_VERSION}")
    .env({"HF_HOME": "/cache/hf", "HF_HUB_ENABLE_HF_TRANSFER": "0", "VLLM_LOGGING_LEVEL": "WARNING"})
)


VOLUMES = {"/cache": hf_cache, "/runs": runs_vol}


@app.function(image=image, gpu=GPU, volumes=VOLUMES, timeout=40 * 60)
def generate(alias: str, conversations: list[list[dict]], max_tokens: int = 512) -> dict:
    """Greedy-decode one reply per conversation. Returns texts plus load and generation timings."""
    return _generate(alias, conversations, max_tokens, GPU)


@app.function(image=image, gpu=GPU_LARGE, volumes=VOLUMES, timeout=40 * 60)
def generate_large(alias: str, conversations: list[list[dict]], max_tokens: int = 512) -> dict:
    """``generate`` on an L40S, for the models in ``LARGE``."""
    return _generate(alias, conversations, max_tokens, GPU_LARGE)


def _generate(alias: str, conversations: list[list[dict]], max_tokens: int, gpu: str) -> dict:
    from vllm import LLM, SamplingParams

    if alias.startswith("run:"):  # a fine-tuned run's merged weights (train/sft_modal.py)
        repo, revision = f"/runs/{alias[4:]}/merged", None
    else:
        repo, revision = MODELS[alias]
    t0 = time.perf_counter()
    llm = LLM(
        model=repo,
        revision=revision,
        max_model_len=4096,
        gpu_memory_utilization=0.85,
        limit_mm_per_prompt={
            "image": 0,
            "video": 0,
            "audio": 0,
        },  # text only: skip the media encoders' memory
        seed=0,
    )
    load_s = time.perf_counter() - t0
    params = SamplingParams(temperature=0.0, max_tokens=max_tokens)
    t1 = time.perf_counter()
    outputs = llm.chat(
        conversations,
        params,
        chat_template_kwargs={"enable_thinking": False},  # answer directly; both templates honor this
        use_tqdm=False,
    )
    gen_s = time.perf_counter() - t1
    hf_cache.commit()
    replies = [
        {
            "text": o.outputs[0].text,
            "finish": o.outputs[0].finish_reason,
            "prompt_tokens": len(o.prompt_token_ids),
            "completion_tokens": len(o.outputs[0].token_ids),
        }
        for o in outputs
    ]
    return {
        "alias": alias,
        "repo": repo,
        "revision": revision,
        "vllm": VLLM_VERSION,
        "gpu": gpu,
        "load_s": round(load_s, 1),
        "generate_s": round(gen_s, 2),
        "replies": replies,
    }


@app.local_entrypoint()
def smoke(model: str = "qwen3.5-0.8b"):
    from common.fewshot import messages

    fn = generate_large if function_name(model) == "generate_large" else generate
    out = fn.remote(model, [messages("two eggs"), messages("lunch")])
    print({k: v for k, v in out.items() if k != "replies"})
    for r in out["replies"]:
        print(repr(r["text"][:300]), r["finish"])
