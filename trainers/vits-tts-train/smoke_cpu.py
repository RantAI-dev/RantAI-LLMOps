#!/usr/bin/env python3
"""Run the whole VITS fine-tune on a CPU, without Transformer Lab (docs/RENCANA-TTS.md, T2.0).

    python trainers/vits-tts-train/smoke_cpu.py --dataset ./tts-demo/indspeech-tts-smoke.zip --steps 20

`--dataset` is a speech ZIP (train.jsonl + eval.jsonl + audio/) or a folder with those files. The ZIP is extracted
into a temporary folder first. The pipeline is the one train.py runs (vits_pipeline.run); only the hooks differ.
Passes when the training loss goes down, the saved folder passes `check_saved` and the saved model speaks.
`--also-load` lists a second Python whose transformers must load the saved model too (the serving version).
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
import tempfile
import time
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import tts_train_utils as tu  # noqa: E402


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dataset", required=True)
    ap.add_argument("--steps", type=int, default=20)
    ap.add_argument("--batch-size", type=int, default=4)
    ap.add_argument("--max-train-rows", type=int, default=0)
    ap.add_argument("--model", default=tu.DEFAULT_MODEL)
    ap.add_argument("--out", default=None, help="output folder (default: a temporary one)")
    ap.add_argument("--device", default="cpu")
    ap.add_argument("--threads", type=int, default=0)
    ap.add_argument("--also-load", default="", help="path of another python whose transformers must load and run the saved model")
    args = ap.parse_args()

    import torch

    import vits_pipeline as vp

    if args.threads:
        torch.set_num_threads(args.threads)
    work = tempfile.mkdtemp(prefix="vits-smoke-")
    dataset = args.dataset
    if os.path.isfile(dataset) and dataset.endswith(".zip"):
        dest = os.path.join(work, "dataset")
        with zipfile.ZipFile(dataset) as z:
            z.extractall(dest)
        dataset = dest
    out = args.out or os.path.join(work, "output")
    os.makedirs(out, exist_ok=True)
    losses: list = []
    t0 = time.time()
    hooks = vp.Hooks(log=lambda m: print(f"[{time.time() - t0:6.0f}s] {m}", flush=True), loss_line=lambda s, v: losses.append((s, v)))
    params = tu.parse_params({"model_name": args.model, "dataset": dataset, "max_steps": args.steps, "batch_size": args.batch_size, "max_train_rows": args.max_train_rows, "logging_steps": 5})
    result = vp.run(params, hooks, device=args.device, output_dir=out, work_dir=work)
    print(f"final_dir: {result.final_dir}")
    print(f"logged losses: {losses}")
    ok = True
    if len(losses) >= 2 and not losses[-1][1] < losses[0][1]:
        print(f"FAIL: the loss did not go down ({losses[0][1]:.3f} -> {losses[-1][1]:.3f})")
        ok = False
    print(f"held-out before {result.eval_before} after {result.eval_after}")
    print(f"samples: {[s['name'] for s in result.samples]}")
    if args.also_load:
        code = (
            "import sys, torch, transformers, numpy as np;"
            "from transformers import VitsModel, VitsTokenizer;"
            "d=sys.argv[1]; m=VitsModel.from_pretrained(d); t=VitsTokenizer.from_pretrained(d);"
            "x=t('selamat pagi apa kabar', return_tensors='pt'); torch.manual_seed(0);"
            "w=m(**x).waveform[0].detach().numpy(); print('transformers', transformers.__version__, 'samples', len(w), 'rms', float(np.sqrt((w**2).mean())))"
        )
        r = subprocess.run([args.also_load, "-I", "-c", code, result.final_dir], capture_output=True, text=True)
        print(r.stdout.strip() or r.stderr.strip()[-600:])
        if r.returncode != 0:
            ok = False
    if not args.out:
        print(f"(kept {work} for inspection)")
    print("SMOKE PASSED" if ok else "SMOKE FAILED")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
