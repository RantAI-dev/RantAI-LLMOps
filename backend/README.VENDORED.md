# Vendored Transformer Lab backend

This folder is a copy (with the small local patches listed below) of the Transformer Lab API/server, used as the
backend for nqllmops while we move fast. It is temporary scaffolding.

## Provenance
- Source: https://github.com/transformerlab/transformerlab-app (`/api`)
- Release: **v0.40.0** (api package version `0.27.0`)
- Vendored: 2026-06-15
- License: **AGPL-3.0** — see [`LICENSE`](./LICENSE). nqllmops is intended to be
  open source under an AGPL-compatible license; final license consolidation is
  deferred (see plan below).

## Local patches (not upstream v0.40.0)
Keep this list current: re-apply these when moving to a newer TL.
- `transformerlab/compute_providers/local.py`: GB10 / CUDA 13 torch install for job venvs (TLAB_FORCE_CUDA13).
- `transformerlab/galleries/examples/unsloth-llm-train/train.py`: eval loss in the trainer that runs.
- `docker/gpu/nvidia/*`: GB10 compose + apply-fixes.sh.
- `transformerlab/services/job_service.py`: missing `await` on `get_artifact_paths()` (upstream dda93c277).
- `transformerlab/services/local_provider_queue.py`: run local jobs one at a time until the process exits, not only
  launch (upstream 3c12766ad), plus a RantAI change: serve/interactive jobs pass `wait_for_exit=False`
  (`compute_provider/launch_template.py`) so a vLLM serve task never blocks later jobs.
- `localprovider_pyproject.toml`: `adlfs>=2024.2.0` floor. Without it uv backtracks to adlfs 0.3.3, whose sdist no
  longer builds, and every local job (evals, training) fails at `uv pip install` for the job venv.

## Plan / status
- **Now:** use as-is. Do not edit unless strictly necessary — a large refactor and
  a **migration to Rust** is planned, which will replace this backend.
- Because it will be rewritten, treat this like an upstream dependency: prefer
  configuring over modifying so re-syncing/replacing stays easy.

## How to run (Linux / WSL)
The server needs Python + `uv` (and, for the local compute provider, a conda env
with PyTorch/CUDA — heavy first-time install).

```bash
cd backend
./install.sh multiuser_setup   # build the uv/conda env + deps (first time, slow)
./run.sh                        # starts the API on http://localhost:8338
```

Default admin (created on first start): `admin@example.com` / `admin123` —
change it immediately.

## Notes for nqllmops integration (not wired yet)
- API base: `http://localhost:8338`; auth: JWT (login → bearer token); multi-tenant
  via `X-Team-Id` header.
- nqllmops will talk to this via a BFF (Next.js route handlers) — to be designed.
