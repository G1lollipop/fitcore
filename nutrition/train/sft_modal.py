"""LoRA supervised fine-tuning on Modal (plan, Phase 4).

    modal run train/sft_modal.py --config train/configs/gemma4-e2b-pilot.yaml

One YAML config per run (``train/configs/``). A config may set ``gpu: L40S`` (R6.4: Gemma 4 E4B's
bf16 weights leave an L4 no room); the default is an L4. The run reads its data from the
``nutrition-data`` Volume (``python -m train.upload_data`` puts it there), trains a LoRA
adapter with TRL's SFTTrainer, and writes everything to the ``nutrition-runs`` Volume under
``/runs/<run_name>/``:

    config.yaml      the exact config, plus data hashes and library versions
    adapter/         the LoRA adapter
    merged/          base + adapter merged to bf16, loadable by vLLM for evaluation
    metrics.json     loss curve (trainer log history), timings, GPU
    wandb/           W&B run in offline mode; upload later with `wandb sync`

Loss is on the assistant reply only (prompt-completion data). The prompt is the same
system prompt and user message the eval harness sends (common/prompt.py, version p1).
Training uses TRL + PEFT, the plan's fallback to Unsloth, for fewer moving parts on a
new architecture.
"""

from __future__ import annotations

import json
import time
from pathlib import Path

import modal

TORCH, TRANSFORMERS, TRL, PEFT, ACCELERATE, WANDB = "2.15.0", "5.26.0", "1.19.0", "0.22.0", "1.16.0", "0.31.3"

app = modal.App("fitcore-nutrition-train")
data_vol = modal.Volume.from_name("nutrition-data", create_if_missing=True)
runs_vol = modal.Volume.from_name("nutrition-runs", create_if_missing=True)
hf_cache = modal.Volume.from_name("nutrition-hf-cache", create_if_missing=True)

image = (
    modal.Image.debian_slim(python_version="3.12")
    .uv_pip_install(
        f"torch=={TORCH}",
        "torchvision",
        f"transformers=={TRANSFORMERS}",
        f"trl=={TRL}",
        f"peft=={PEFT}",
        f"accelerate=={ACCELERATE}",
        f"wandb=={WANDB}",
        "datasets",
        "pyyaml",
        "timm",
        "pillow",
    )
    .env({"HF_HOME": "/cache/hf", "TOKENIZERS_PARALLELISM": "false"})
    .add_local_python_source("common")
)

LORA_TARGETS = r".*language_model.*\.(q_proj|k_proj|v_proj|o_proj|gate_proj|up_proj|down_proj)$"


def _messages(row: dict) -> dict:
    """Prompt-completion record in chat form; loss falls on the completion only.

    Rows that already carry ``prompt`` and ``completion`` (selector data, ``data/make_selector.py``)
    are used as they are; others are built from the phrase and its target (common/prompt.py).
    """
    if "prompt" in row and "completion" in row:
        return {"prompt": row["prompt"], "completion": row["completion"]}
    from common.prompt import SYSTEM_PROMPT, user_message

    return {
        "prompt": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": user_message(row["phrase"])},
        ],
        "completion": [{"role": "assistant", "content": json.dumps(row["target"])}],
    }


TRAIN_KW = {"image": image, "volumes": {"/data": data_vol, "/runs": runs_vol, "/cache": hf_cache},
            "timeout": 4 * 60 * 60}  # fmt: skip


@app.function(gpu="L4", **TRAIN_KW)
def train(cfg: dict) -> dict:
    return _train(cfg)


@app.function(gpu="L40S", **TRAIN_KW)
def train_large(cfg: dict) -> dict:
    return _train(cfg)


def _train(cfg: dict) -> dict:
    import hashlib
    import os
    import random

    import torch
    import yaml
    from datasets import Dataset
    from peft import LoraConfig
    from transformers import AutoModelForImageTextToText, AutoProcessor, AutoTokenizer
    from trl import SFTConfig, SFTTrainer

    run_dir = Path("/runs") / cfg["run_name"]
    if (run_dir / "merged").exists():
        raise SystemExit(f"{run_dir} already has a trained model; pick a new run_name")
    run_dir.mkdir(parents=True, exist_ok=True)
    os.environ.update(WANDB_MODE="offline", WANDB_DIR=str(run_dir), WANDB_PROJECT="fitcore-nutrition-v2")

    def load(split: str) -> tuple[list[dict], str]:
        path = Path("/data") / cfg["data_version"] / f"{split}.jsonl"
        raw = path.read_bytes()
        rows = [json.loads(line) for line in raw.decode().splitlines() if line]
        return rows, hashlib.sha256(raw).hexdigest()

    train_rows, train_sha = load("train")
    val_rows, val_sha = load("val")
    random.Random(cfg["seed"]).shuffle(train_rows)
    if cfg.get("max_train_examples"):
        train_rows = train_rows[: cfg["max_train_examples"]]
    train_ds = Dataset.from_list([_messages(r) for r in train_rows])
    val_ds = Dataset.from_list([_messages(r) for r in val_rows[: cfg.get("max_val_examples", 200)]])

    repo, revision = cfg["base_model"], cfg["base_revision"]
    tokenizer = AutoTokenizer.from_pretrained(repo, revision=revision)
    model = AutoModelForImageTextToText.from_pretrained(repo, revision=revision, dtype=torch.bfloat16)
    lora = LoraConfig(
        r=cfg["lora_r"],
        lora_alpha=cfg["lora_alpha"],
        lora_dropout=cfg.get("lora_dropout", 0.0),
        target_modules=cfg.get("lora_targets", LORA_TARGETS),
        task_type="CAUSAL_LM",
    )
    steps_per_epoch = -(-len(train_ds) // (cfg["batch_size"] * cfg["grad_accum"]))
    warmup_steps = max(1, round(0.03 * steps_per_epoch * cfg["epochs"]))  # 3% warmup
    args = SFTConfig(
        output_dir=str(run_dir / "checkpoints"),
        run_name=cfg["run_name"],
        seed=cfg["seed"],
        num_train_epochs=cfg["epochs"],
        per_device_train_batch_size=cfg["batch_size"],
        gradient_accumulation_steps=cfg["grad_accum"],
        learning_rate=cfg["learning_rate"],
        lr_scheduler_type="cosine",
        warmup_steps=warmup_steps,
        bf16=True,
        gradient_checkpointing=True,
        max_length=cfg.get("max_length", 1024),
        logging_steps=10,
        eval_strategy="steps",
        eval_steps=cfg.get("eval_steps", 100),
        save_strategy="no",
        report_to=["wandb"],
        completion_only_loss=True,
        dataset_kwargs={"skip_prepare_dataset": False},
    )
    trainer = SFTTrainer(
        model=model,
        args=args,
        train_dataset=train_ds,
        eval_dataset=val_ds,
        processing_class=tokenizer,
        peft_config=lora,
    )
    trainable = sum(p.numel() for p in trainer.model.parameters() if p.requires_grad)
    t0 = time.perf_counter()
    result = trainer.train()
    train_s = time.perf_counter() - t0
    final_eval = trainer.evaluate()

    trainer.model.save_pretrained(run_dir / "adapter")
    merged = trainer.model.merge_and_unload()
    merged.save_pretrained(run_dir / "merged", safe_serialization=True)
    AutoProcessor.from_pretrained(repo, revision=revision).save_pretrained(run_dir / "merged")
    tokenizer.save_pretrained(run_dir / "merged")

    import peft
    import transformers
    import trl

    meta = {
        **cfg,
        "data_sha256": {"train": train_sha, "val": val_sha},
        "n_train": len(train_rows),
        "n_val": len(val_ds),
        "versions": {
            "torch": str(torch.__version__),
            "transformers": str(transformers.__version__),
            "trl": str(trl.__version__),
            "peft": str(peft.__version__),
        },  # fmt: skip
    }
    (run_dir / "config.yaml").write_text(yaml.safe_dump(meta, sort_keys=False))
    metrics = {
        "train_runtime_s": round(train_s, 1),
        "train_loss": result.training_loss,
        "final_eval": final_eval,
        "trainable_params": trainable,
        "gpu": torch.cuda.get_device_name(0),
        "peak_mem_gb": round(torch.cuda.max_memory_allocated() / 1e9, 2),
        "log_history": trainer.state.log_history,
    }
    (run_dir / "metrics.json").write_text(json.dumps(metrics, indent=2))
    runs_vol.commit()
    hf_cache.commit()
    return {k: v for k, v in metrics.items() if k != "log_history"}


MERGE_KW = {"image": image, "volumes": {"/runs": runs_vol, "/cache": hf_cache}, "timeout": 30 * 60}


@app.function(gpu="L4", **MERGE_KW)
def merge(run_name: str, base_model: str, base_revision: str) -> list[str]:
    """Rebuild ``/runs/<run_name>/merged`` from the base model and the saved adapter."""
    return _merge(run_name, base_model, base_revision)


@app.function(gpu="L40S", **MERGE_KW)
def merge_large(run_name: str, base_model: str, base_revision: str) -> list[str]:
    return _merge(run_name, base_model, base_revision)


def _merge(run_name: str, base_model: str, base_revision: str) -> list[str]:
    import torch
    from peft import PeftModel
    from transformers import AutoModelForImageTextToText, AutoProcessor, AutoTokenizer

    run_dir = Path("/runs") / run_name
    base = AutoModelForImageTextToText.from_pretrained(
        base_model, revision=base_revision, dtype=torch.bfloat16
    )
    merged = PeftModel.from_pretrained(base, run_dir / "adapter").merge_and_unload()
    merged.save_pretrained(run_dir / "merged", safe_serialization=True)
    AutoProcessor.from_pretrained(base_model, revision=base_revision).save_pretrained(run_dir / "merged")
    AutoTokenizer.from_pretrained(base_model, revision=base_revision).save_pretrained(run_dir / "merged")
    runs_vol.commit()
    return sorted(p.name for p in (run_dir / "merged").iterdir())


@app.local_entrypoint()
def main(config: str, merge_only: bool = False):
    import yaml

    cfg = yaml.safe_load(Path(config).read_text(encoding="utf-8"))
    cfg["config_file"] = config
    large = cfg.get("gpu", "L4") == "L40S"
    if merge_only:  # the adapter exists but merged/ is missing or incomplete
        fn = merge_large if large else merge
        print(fn.remote(cfg["run_name"], cfg["base_model"], cfg["base_revision"]))
        return
    print(json.dumps((train_large if large else train).remote(cfg), indent=2, default=str))
