# Dependency updates

How dependency updates reach this repository, how security advisories are tracked, and how the ignored version ranges are reviewed. The Dependabot configuration is [`.github/dependabot.yml`](../.github/dependabot.yml).

## What Dependabot does here

`.github/dependabot.yml` configures **version updates** only: scheduled pull requests that move dependencies to newer releases.

| Directory | Schedule | Open PRs at most | Notes |
| --- | --- | --- | --- |
| `web/` (npm) | weekly, Monday | 4 | Grouped (see below). A release must be 7 days old, 14 for a major. |
| `rag/` (pip) | — | 0 (paused) | `constraints.txt` is a compiled lock; it is refreshed with its resolver ([below](#rag-dependency-lock)). |
| `nutrition/` (pip) | — | 0 (paused) | `requirements-ci.txt` is a compiled lock; it is refreshed with its resolver ([below](#nutrition-ci-lock-refresh-with-its-resolver)). |
| GitHub Actions | monthly | 2 | One grouped PR; actions are pinned by commit SHA. |

Groups for `web/` (a dependency goes to the first group that matches it):

1. `web-framework`: minor and patch releases of Next.js, `@next/*`, `eslint-config-next`, React, React DOM and their types. These usually carry framework security fixes, so they are never held back by a pending major.
2. `web-framework-major`: major releases of the same packages, together.
3. `web-test-toolchain-major`: major releases of Vitest, `@vitest/*`, `@testing-library/*`, `@vitejs/plugin-react` and jsdom, together. Their peer dependencies tie them to each other; for example, `@testing-library/jest-dom` 8 requires Vitest 5.
4. `web-minor-and-patch`: every other minor and patch release.

Any other major update arrives on its own. A deferred pull request that stays open takes one of the four slots, so decide on deferred updates promptly.

Vercel does not deploy `dependabot/**` branches (`git.deploymentEnabled` in [`web/vercel.json`](../web/vercel.json)); Web CI already builds the ones that change `web/`.

## Security advisories

Dependabot alerts and Dependabot security updates are **repository settings**, not part of `.github/dependabot.yml`. Both were on when checked on December 29, 2026. Before relying on them, check *Settings → Code security*, or run `gh api repos/<owner>/<repo>/vulnerability-alerts` (HTTP 204: alerts on; 404: off).

Whether or not they are on, advisories stay visible this way:

- **`web/`**
  - Before merging any dependency pull request, and at least monthly, run `npm audit` and `npm audit --omit=dev` in `web/`, against the official registry (`--registry=https://registry.npmjs.org`).
  - Every Web CI run also prints npm's audit summary during `npm ci`. That line is informational: the job does not fail on advisories.
- **`rag/` and `nutrition/`**
  - Neither Python CI workflow runs `pip-audit`. Review GitHub alerts separately.
  - `pip-audit` against the installed environment, or against `nutrition/requirements-ci.txt`, is the manual option.
  - One alert is open on December 29, 2026: Pillow (`ImageMath`, medium) in `nutrition/requirements-ci.txt`. No fixed release exists yet, and nothing in the live app uses it.
- **Framework releases**
  - Next.js and React publish security releases in their release notes and in the GitHub Advisory Database.
  - The `web-framework` group proposes those releases after the 7-day waiting period. A version update does not skip that wait for a security fix; when one is urgent, update by hand.

### Ignore rules and security fixes

While Dependabot security updates are on, an `ignore` rule in `.github/dependabot.yml` can also stop Dependabot from proposing a security fix whose version falls in the ignored range. GitHub's documentation does not promise otherwise.

So keep ignore rules few and narrow, and treat an advisory for an ignored package by hand:
- update the package directly;
- change or remove the ignore rule in the same pull request.

## Ignored version ranges

| Package | Ignored | Why | Review when | Review by |
| --- | --- | --- | --- | --- |
| `@types/node` (`web/`) | `>=25.0.0` | The runtime is Node 24 (`.nvmrc`, used by CI). Types for a newer Node describe APIs the runtime does not have. `24.x` updates still arrive. | `.nvmrc` or the CI Node version changes, or an advisory names `@types/node` | 2027-06-30 |
| `typescript` (`web/`) | `>=6.1.0` | `eslint-config-next` lints with typescript-eslint, which supports TypeScript below 6.1 only (its peer range is `>=4.8.4 <6.1.0`) and refuses to run with 7. `6.0.x` updates still arrive. | A typescript-eslint release supports TypeScript 7 and `eslint-config-next` uses it, or an advisory names `typescript` | 2027-06-30 |

To review an entry:
1. Check that the reason still holds.
2. Then remove the rule, narrow it, or set a new review date, and record the decision in the pull request that changes this table.
3. A new ignore rule needs a row here, with a reason, a review trigger and a date.

## RAG dependency lock

`rag/constraints.txt` pins every package of `rag/requirements.txt`, with hashes, for Python 3.11 on Linux x86-64. RAG CI installs with it. The exact command is at the top of the file. Without a new `--exclude-newer` date it gives the same file again, on any computer with [uv](https://docs.astral.sh/uv/) (made with 0.14.0).

After a change in `requirements.txt`, or to get newer versions:

1. From `rag/`, run the command. For newer versions, set `--exclude-newer` to a past UTC time that includes the intended releases, and delete the old file first.
   ```bash
   uv pip compile requirements.txt --python-version 3.11.18 --python-platform x86_64-manylinux_2_28 \
     --no-config --strip-extras --exclude-newer 2026-12-18T05:00:00Z --generate-hashes -o constraints.txt
   ```
2. Review additions, removals and version changes, and commit both files together.
3. RAG CI installs them, runs `pip check` and the tests. When you change the Python release, change it in [`rag-ci.yml`](../.github/workflows/rag-ci.yml) too.

## Nutrition CI lock: refresh with its resolver

`nutrition/requirements-ci.txt` pins every package that Nutrition CI installs. It is compiled from `nutrition/requirements.txt` by `uv pip compile`; the exact command is at the top of the file.

Dependabot updates pinned lines one at a time without re-resolving, so it proposes pins that other pins rule out. For example, a `huggingface-hub` or `loguru` release that `fastembed` does not allow fails `pip install`. The resolver applies those limits itself, so no ignore rules are needed.

The lock is used only by Nutrition CI and local development. The deployed Nutrition v2 image (`nutrition/serve/p6_modal.py`) installs its own pinned packages, so refreshing this lock does not change serving.

Refresh it monthly, or when an advisory affects a pinned package:

1. From `nutrition/`, re-resolve with the same options as the header, adding `--upgrade`:
   ```bash
   uv pip compile requirements.txt --universal --python-version 3.12 --upgrade -o requirements-ci.txt
   ```
   For a single package (for example one named in an advisory), use `--upgrade-package <name>` instead of `--upgrade`.
2. Review the diff:
   - only pins and their `# via` comments should change;
   - look at any major version jump.
3. In a fresh Python 3.12 environment, run what Nutrition CI runs:
   ```bash
   pip install -r requirements-ci.txt
   pip check
   ruff check .
   pytest -q
   ```
   Use the same deselect as [`nutrition-ci.yml`](../.github/workflows/nutrition-ci.yml).
4. Open a pull request; Nutrition CI repeats the checks on Linux.

No model evaluation is part of this refresh.
