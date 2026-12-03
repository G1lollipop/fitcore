"""Download the USDA FoodData Central CSV releases that v2 uses.

FDC data is public domain (CC0). Files land in data/raw/ (gitignored). The first
download of each file records its size and SHA-256 in data/fdc_sources.json
(committed); later downloads must match it, so every label can be traced to the
exact release it was computed from.

    python data/fetch_fdc.py            # download missing files, verify all
    python data/fetch_fdc.py --verify   # verify only, no network
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
import urllib.request
import zipfile
from pathlib import Path

BASE_URL = "https://fdc.nal.usda.gov/fdc-datasets/"

# The newest CSV release of each dataset on https://fdc.nal.usda.gov/download-datasets
# as of 2026-12-03. Changing a release means re-pinning its hash on purpose.
DATASETS = {
    "foundation": "FoodData_Central_foundation_food_csv_2026-10-29.zip",
    "sr_legacy": "FoodData_Central_sr_legacy_food_csv_2018-04.zip",
    "survey_fndds": "FoodData_Central_survey_food_csv_2024-10-31.zip",
}

DATA_DIR = Path(__file__).resolve().parent
RAW_DIR = DATA_DIR / "raw"
LOCK_FILE = DATA_DIR / "fdc_sources.json"


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        for block in iter(lambda: fh.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def download(url: str, dest: Path) -> None:
    tmp = dest.with_suffix(dest.suffix + ".part")
    request = urllib.request.Request(url, headers={"User-Agent": "fitcore-nutrition-data/1.0"})
    with urllib.request.urlopen(request, timeout=120) as resp, tmp.open("wb") as out:
        while block := resp.read(1 << 20):
            out.write(block)
    tmp.replace(dest)


def extract(zip_path: Path, name: str) -> Path:
    target = RAW_DIR / name
    marker = target / ".extracted"
    if marker.exists():
        return target
    target.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(zip_path) as zf:
        for member in zf.infolist():
            if member.is_dir() or not member.filename.lower().endswith(".csv"):
                continue
            # Flatten the release's top folder; refuse anything that escapes it.
            out = target / Path(member.filename).name
            if not out.resolve().is_relative_to(target.resolve()):
                raise RuntimeError(f"unsafe path in {zip_path.name}: {member.filename}")
            with zf.open(member) as src, out.open("wb") as dst:
                dst.write(src.read())
    marker.write_text(zip_path.name, encoding="utf-8")
    return target


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--verify", action="store_true", help="verify existing files only")
    args = parser.parse_args()

    RAW_DIR.mkdir(parents=True, exist_ok=True)
    lock = json.loads(LOCK_FILE.read_text(encoding="utf-8")) if LOCK_FILE.exists() else {}
    failures = 0

    for name, filename in DATASETS.items():
        zip_path = RAW_DIR / filename
        if not zip_path.exists():
            if args.verify:
                print(f"MISSING  {filename}")
                failures += 1
                continue
            print(f"download {filename}")
            download(BASE_URL + filename, zip_path)

        entry = {
            "file": filename,
            "url": BASE_URL + filename,
            "bytes": zip_path.stat().st_size,
            "sha256": sha256(zip_path),
        }
        pinned = lock.get(name)
        if pinned is None or pinned.get("file") != filename:
            lock[name] = entry
            print(f"pinned   {filename} sha256={entry['sha256'][:16]}... ({entry['bytes']:,} bytes)")
        elif pinned["sha256"] != entry["sha256"]:
            print(f"MISMATCH {filename}: expected {pinned['sha256']}, got {entry['sha256']}")
            failures += 1
            continue
        else:
            print(f"ok       {filename}")

        folder = extract(zip_path, name)
        print(
            f"         -> {folder.relative_to(DATA_DIR.parent)} ({len(list(folder.glob('*.csv')))} CSV files)"
        )

    LOCK_FILE.write_text(json.dumps(lock, indent=2) + "\n", encoding="utf-8")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
