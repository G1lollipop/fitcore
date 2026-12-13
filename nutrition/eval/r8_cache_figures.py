"""R8 figures (N12): a small, deterministic SVG of batch scaling from the stage-A analysis. Offline.

    python -m eval.r8_cache_figures --run-a <A run id> --run-b <B run id> --out eval/results/r8-figures
    python -m eval.r8_cache_figures --run-a ... --run-b ... --out eval/results/r8-figures --check

The SVG is plain text built here (no plotting library, fonts or external assets), so the same analysis
always gives the same bytes. ``--out`` writes only files that do not exist; ``--check`` compares
existing files byte for byte instead of writing.
"""

from __future__ import annotations

import argparse
import math
import sys
from collections.abc import Sequence
from pathlib import Path

FIGURE = "batch-scaling.svg"
W, H = 640, 400
LEFT, RIGHT, TOP, BOTTOM = 72, 150, 48, 64
COLORS = {"A": "#1f5fa8", "B": "#c2591d"}  # blue / orange: distinguishable in common colour-vision types
LABELS = {"A": "E4B (arm A)", "B": "E2B (arm B)"}


def _x(bs: int, sizes: Sequence[int]) -> float:
    lo, hi = math.log2(min(sizes)), math.log2(max(sizes))
    return LEFT + (math.log2(bs) - lo) / (hi - lo) * (W - LEFT - RIGHT)


def _y(v: float, vmax: float) -> float:
    return TOP + (1 - v / vmax) * (H - TOP - BOTTOM)


def _n(v: float) -> str:
    return f"{v:.1f}"


def batch_scaling_svg(res: dict) -> str:
    """Median requests/s per batch size (three repeats; whiskers show min and max) for both runs."""
    sc = {arm: res["runs"][arm]["batch_scaling"] for arm in ("A", "B")}
    sizes = sorted(int(b) for b in sc["A"])
    top = max(v["requests_per_s"]["max"] for s in sc.values() for v in s.values())
    step = 20 if top <= 200 else 50
    vmax = step * math.ceil(top * 1.05 / step)
    out = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}" '
        'font-family="Helvetica, Arial, sans-serif" font-size="12" role="img" '
        'aria-labelledby="t d">',
        '<title id="t">R8 batch scaling on one L40S</title>',
        '<desc id="d">Median selector requests per second at batch sizes '
        + ", ".join(str(s) for s in sizes)
        + " for Gemma 4 E4B and E2B; repeated identical prompts with prefix caching on.</desc>",
        f'<rect x="0" y="0" width="{W}" height="{H}" fill="#ffffff"/>',
        f'<text x="{LEFT}" y="24" font-size="14" font-weight="bold" fill="#111111">'
        "Requests per second vs batch size (N10c, one L40S each)</text>",
    ]
    for k in range(0, int(vmax) + 1, step):
        y = _y(k, vmax)
        out.append(f'<line x1="{LEFT}" y1="{_n(y)}" x2="{W - RIGHT}" y2="{_n(y)}" stroke="#e3e3e3"/>')
        out.append(f'<text x="{LEFT - 8}" y="{_n(y + 4)}" text-anchor="end" fill="#444444">{k}</text>')
    for s in sizes:
        x = _x(s, sizes)
        out.append(f'<line x1="{_n(x)}" y1="{TOP}" x2="{_n(x)}" y2="{H - BOTTOM}" stroke="#f0f0f0"/>')
        out.append(f'<text x="{_n(x)}" y="{H - BOTTOM + 18}" text-anchor="middle" fill="#444444">{s}</text>')
    out.append(
        f'<line x1="{LEFT}" y1="{H - BOTTOM}" x2="{W - RIGHT}" y2="{H - BOTTOM}" stroke="#444444"/>'
        f'<line x1="{LEFT}" y1="{TOP}" x2="{LEFT}" y2="{H - BOTTOM}" stroke="#444444"/>'
    )
    out.append(
        f'<text x="{_n((LEFT + W - RIGHT) / 2)}" y="{H - 18}" text-anchor="middle" fill="#222222">'
        "Batch size (requests per llm.chat call; log scale)</text>"
    )
    out.append(
        f'<text transform="translate(18 {_n((TOP + H - BOTTOM) / 2)}) rotate(-90)" text-anchor="middle" '
        'fill="#222222">Requests per second (median of 3)</text>'
    )
    for arm in ("A", "B"):
        pts = []
        for s in sizes:
            v = sc[arm][str(s)]["requests_per_s"]
            x, y = _x(s, sizes), _y(v["median"], vmax)
            pts.append(f"{_n(x)},{_n(y)}")
            y0, y1 = _y(v["min"], vmax), _y(v["max"], vmax)
            out.append(
                f'<line x1="{_n(x)}" y1="{_n(y0)}" x2="{_n(x)}" y2="{_n(y1)}" stroke="{COLORS[arm]}" '
                'stroke-width="2"/>'
            )
            out.append(f'<circle cx="{_n(x)}" cy="{_n(y)}" r="4" fill="{COLORS[arm]}"/>')
            dy = -9 if arm == "B" else 16
            out.append(
                f'<text x="{_n(x + 6)}" y="{_n(y + dy)}" fill="{COLORS[arm]}" font-size="11">'
                f"{v['median']:.1f}</text>"
            )
        out.append(
            f'<polyline points="{" ".join(pts)}" fill="none" stroke="{COLORS[arm]}" stroke-width="2"/>'
        )
    for i, arm in enumerate(("A", "B")):
        y = TOP + 150 + 22 * i
        out.append(
            f'<line x1="{W - RIGHT + 16}" y1="{y}" x2="{W - RIGHT + 40}" y2="{y}" stroke="{COLORS[arm]}" '
            f'stroke-width="3"/><text x="{W - RIGHT + 46}" y="{y + 4}" fill="#222222">{LABELS[arm]}</text>'
        )
    note = ["Repeated identical prompts,", "prefix caching on;", "whiskers: min–max of 3."]
    for i, line in enumerate(note):
        out.append(
            f'<text x="{W - RIGHT + 16}" y="{TOP + 214 + 16 * i}" fill="#555555" font-size="11">{line}</text>'
        )
    out.append("</svg>")
    return "\n".join(out) + "\n"


def figures(res: dict) -> dict[str, str]:
    return {FIGURE: batch_scaling_svg(res)}


def write_or_check(files: dict[str, str], out: Path, check: bool) -> list[str]:
    """Write files that do not exist yet, or (``check``) report any existing file that differs. Never
    overwrites. Returns the problems found (empty when everything matches or was written)."""
    problems = []
    for name, text in files.items():
        p = out / name
        data = text.encode("utf-8")
        if check:
            if not p.exists() or p.read_bytes() != data:
                problems.append(f"{p} is missing or differs from the regenerated figure")
            continue
        out.mkdir(parents=True, exist_ok=True)
        with p.open("xb") as fh:
            fh.write(data)
    return problems


def main(argv: Sequence[str] | None = None) -> int:
    from eval import r8_cache_analysis as an

    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--run-a", required=True)
    ap.add_argument("--run-b", required=True)
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--check", action="store_true", help="compare with existing files; write nothing")
    args = ap.parse_args(argv)
    problems = write_or_check(figures(an.analyze(args.run_a, args.run_b)), args.out, args.check)
    for p in problems:
        print(p)
    print("ok" if not problems else f"{len(problems)} problem(s)")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
