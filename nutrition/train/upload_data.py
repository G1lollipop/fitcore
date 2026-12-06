"""Copy a built training data version to the `nutrition-data` Modal Volume.

    python -m data.foods && python -m data.make_examples   # build data/build/
    python -m train.upload_data                             # -> /train-v0.2/{train,val,heldout,stats}
    python -m train.upload_data --dir selector-v1           # -> /selector-v1/{train,val,stats}

The version comes from the folder's stats.json, so a run's `data_version` names exactly
what was built; each run also records the files' SHA-256 in its config.yaml.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

BUILD = Path(__file__).resolve().parents[1] / "data" / "build"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", default="", help="subfolder of data/build, e.g. selector-v1")
    args = ap.parse_args()
    src = BUILD / args.dir
    version = json.loads((src / "stats.json").read_text(encoding="utf-8"))["config"]["version"]
    # Create the Volume on first use; an "already exists" failure is fine.
    subprocess.run([sys.executable, "-m", "modal", "volume", "create", "nutrition-data"], check=False)
    for name in ("train.jsonl", "val.jsonl", "heldout.jsonl", "stats.json"):
        if not (src / name).exists():
            continue  # selector data has no heldout split
        cmd = [
            sys.executable,
            "-m",
            "modal",
            "volume",
            "put",
            "--force",
            "nutrition-data",
            str(src / name),
            f"/{version}/{name}",
        ]
        subprocess.run(cmd, check=True)
    print(f"uploaded {version}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
