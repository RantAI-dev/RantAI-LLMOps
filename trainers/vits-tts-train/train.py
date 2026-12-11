#!/usr/bin/env python3
"""
VITS fine-tuning for text to speech (MMS-TTS Indonesian, one speaker): Transformers + PyTorch, no Unsloth.

Sibling of `whisper-asr-train` (same lab SDK wiring, same fail-loud rules, same stack pinned on the GB10) and a
separate directory for the same reason: Transformer Lab sparse-clones ONE directory per job, so it cannot import
from its siblings. The pure helpers (`tts_train_utils.py`, `tts_data.py`, `speech_schema.py`) are unit-tested without
a GPU or torch; the torch parts (`vits_core.py`, `vits_pipeline.py`, `vits_training/`) are exercised by
`smoke_cpu.py`, which runs this very pipeline on a CPU.

Why this trainer exists (docs/RENCANA-TTS.md, K1/K2): the tile "Text to speech" used the gallery trainer for Orpheus
3B, an English model. `facebook/mms-tts-ind` (VITS, 36 M parameters, 16 kHz, one speaker) already speaks Indonesian
without training and adapts to a voice with 80 to 150 clips in minutes. The result is a plain `VitsModel` folder that
the `rantai-tts` server loads.

What a run does (vits_pipeline.run):

  1. read the parameters (lab.get_config) and validate them; refuse a base that is not a VITS model
  2. load the dataset (a speech JSONL of one speaker, or a Hugging Face id with an Audio column), decode the clips
     with soundfile + soxr (NOT torchaudio / torchcodec / librosa), drop unusable rows (stop above 5 %), and hold out
     5 % (at least 8, at most 20; or the rows of eval.jsonl) that are never trained on
  3. build the training base once and cache it: the generator `facebook/mms-tts-<lang>` plus the official Meta
     discriminator `facebook/mms-tts/full_models/<lang>/D_100000.pth`, converted
  4. build the Cython `monotonic_align` (falls back to a numpy version of the same search and says so in the log)
  5. TTS samples BEFORE: `sample_default_before_training.wav` (a fixed sentence) and `sample_dataset_before_training.wav`
     (one held-out sentence), saved as job artifacts for the Before/After players
  6. GAN training (generator + discriminator, losses of the original VITS), loss lines `{'loss': x, 'step': n}`
  7. save the generator ONLY as a `VitsModel` + tokenizer + `rantai_speech.json` (kind tts) under the model name
     `vits_tts_model`, check the folder, and make the AFTER samples with the saved model reloaded from disk
  8. any error -> lab.error and exit code 1 (a job is never green without a model)

Deviations from upstream (https://github.com/ylacombe/finetune-hf-vits at 6f3f51f4d667f5c3eef89484d151ffd39d2c2b89,
MIT licence; the model code in vits_training/ is a copy, see its file headers):

  * no `accelerate`, no Hugging Face `TrainingArguments`, no tensorboard / wandb / matplotlib logging: a plain PyTorch
    loop (vits_core.train) in fp32 (TF32 matmuls allowed). The loop, losses and weights are upstream's.
  * the discriminator gradients are cleared BEFORE the discriminator loss; upstream cleared them after its own step, so
    the gradients that the generator loss leaves on the discriminator leaked into its next step.
  * the learning rate is upstream's per-epoch exponential decay (0.999875) times a short linear warm-up (warmup_ratio).
  * `configuration_vits.py`: `pad_token_id` is set explicitly (Transformers 5 no longer gives every config one).
  * the monotonic alignment has a numpy fallback (vectorised per text position) instead of the triple Python loop of
    the upstream model; `setup.py` uses setuptools (distutils is gone in Python 3.12).
  * the discriminator is detached from the generator in memory instead of saved and reloaded (a bare
    `VitsDiscriminator` cannot be reloaded in Transformers 5).
  * the discriminator checkpoint is read with `torch.load(weights_only=True)`.
  * the text goes through `normalize_text_id` (numbers to words, vocabulary cleaning) before the tokenizer, the same
    function the TTS server uses (shared fixtures), instead of `do_lower_case`.
  * no resume from a checkpoint and no intermediate checkpoints: a run is 20 minutes, the job is simply run again.
  * the result is a clean generator (`VitsModel`), not the training model with the discriminator.

Written against Transformers 5.17 / torch 2.10 (the stack in task.yaml); the saved model also loads in Transformers
5.6 (the version inside the vLLM image that serves it).
"""

import os

# One GPU, unless the provider already chose. Must be set before torch initialises CUDA.
os.environ.setdefault("CUDA_VISIBLE_DEVICES", "0")

import json  # noqa: E402
import shutil  # noqa: E402
import subprocess  # noqa: E402
import sys  # noqa: E402
import traceback  # noqa: E402
from datetime import datetime  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

from lab import lab  # noqa: E402

import tts_train_utils as tu  # noqa: E402

OUTPUT_DIR = "./output"
MODEL_NAME_IN_LAB = "vits_tts_model"
ALIGN_DIR = os.path.join(HERE, "vits_training", "monotonic_align")


def log(msg: str) -> None:
    """lab.log for the job record AND stdout: only stdout reaches the job's stdout.log."""
    print(msg, flush=True)
    try:
        lab.log(msg)
    except Exception:  # noqa: BLE001 - logging must never break a run
        pass


def _fail(msg: str):
    log(f"❌ {msg}")
    try:
        lab.error(msg)
    except Exception:  # noqa: BLE001
        pass
    err = RuntimeError(msg)
    err._reported = True
    raise err


def build_monotonic_align() -> bool:
    """Build the Cython extension in place. Returns True when it can be imported. A failure is logged and NOT fatal:
    vits_training.monotonic_align falls back to numpy (slower, same result)."""
    try:
        r = subprocess.run([sys.executable, "setup.py", "build_ext", "--inplace"], cwd=ALIGN_DIR, capture_output=True, text=True, timeout=600)
    except Exception as e:  # noqa: BLE001
        log(f"⚠️  Could not build the Cython alignment ({type(e).__name__}: {e}); using the slower numpy alignment")
        return False
    if r.returncode != 0:
        tail = (r.stderr or r.stdout or "").strip().splitlines()[-3:]
        log(f"⚠️  The Cython alignment did not build ({' | '.join(tail)[:300]}); using the slower numpy alignment")
        return False
    log("✅ Cython monotonic_align built")
    return True


def train_tts():
    try:
        lab.init()
        config = lab.get_config()
        try:
            p = tu.parse_params(config)
        except tu.ParamError as e:
            _fail(f"Invalid parameters: {e}")

        os.makedirs(os.path.join(OUTPUT_DIR, "final_model"), exist_ok=True)
        lab.set_config(
            {
                "experiment_name": "vits-tts-training",
                "model_name": p.model_name,
                "dataset": p.dataset,
                "template_name": "vits-tts",
                "output_dir": OUTPUT_DIR,
                "log_to_wandb": False,
                "_config": p.to_dict(),
            }
        )
        import torch

        if not torch.cuda.is_available():
            _fail("No CUDA device is visible: VITS fine-tuning needs the GPU")
        start = datetime.now()
        log(f"Training started at {start}")
        log(
            f"⚙️  {p.model_name} | language={p.language} | epochs={p.num_train_epochs} max_steps={p.max_steps} | "
            f"batch={p.batch_size}x{p.gradient_accumulation_steps} | lr={p.learning_rate:g} | weights mel={p.weight_mel} kl={p.weight_kl} "
            f"duration={p.weight_duration} disc={p.weight_disc} fmaps={p.weight_fmaps} gen={p.weight_gen}"
        )
        build_monotonic_align()  # before vits_core is imported: it looks for the built module at import time

        import vits_pipeline as vp

        def artifact(path: str, name: str) -> None:
            try:
                lab.save_artifact(path, name)
            except Exception as e:  # noqa: BLE001
                log(f"(could not save the artifact {name}: {e})")

        def loss_line(step: int, value: float) -> None:
            line = tu.loss_line("loss", value, step)  # print, not lab.log: only stdout reaches stdout.log, which the UI parses
            if line:
                print(line, flush=True)

        hooks = vp.Hooks(log=log, progress=lab.update_progress, artifact=artifact, loss_line=loss_line)
        try:
            result = vp.run(p, hooks, device="cuda:0", output_dir=OUTPUT_DIR, work_dir=os.path.abspath("_dataset"))
        except vp.PipelineError as e:
            _fail(str(e))

        cfg = {
            "tts": True,
            "base_model": p.model_name,
            "dataset": p.dataset,
            "language": result.marker["language"],
            "train_rows": result.train_rows,
            "holdout_rows": result.holdout_rows,
            "train_seconds": round(result.train_seconds, 1),
            "train_minutes": result.minutes,
            "weights": {k: getattr(p, k) for k in ("weight_mel", "weight_kl", "weight_duration", "weight_disc", "weight_fmaps", "weight_gen")},
            "learning_rate": p.learning_rate,
            "completed_at": datetime.now().isoformat(),
        }
        cfg_path = os.path.join(result.final_dir, "training_config.json")
        with open(cfg_path, "w", encoding="utf-8") as f:
            json.dump(cfg, f, indent=2)
        artifact(cfg_path, "training_config.json")
        saved = lab.save_model(result.final_dir, name=MODEL_NAME_IN_LAB)
        log(f"✅ Model saved to job models directory: {saved}")

        shutil.rmtree(os.path.abspath("_dataset"), ignore_errors=True)
        print("Complete", flush=True)
        lab.finish("TTS training completed")
        return {"status": "success", "job_id": lab.job.id, "duration": str(datetime.now() - start), "saved_model_path": saved}

    except KeyboardInterrupt:
        lab.error("Stopped by user or remotely")
        return {"status": "stopped"}
    except Exception as e:  # noqa: BLE001
        msg = str(e)
        print(f"TTS training failed: {msg}", flush=True)
        traceback.print_exc()
        if not getattr(e, "_reported", False):  # _fail already told the lab
            try:
                lab.error(msg)
            except Exception:  # noqa: BLE001
                pass
        return {"status": "error", "error": msg}


if __name__ == "__main__":
    print("🚀 Starting VITS TTS training...", flush=True)
    outcome = train_tts()
    print("Training result:", outcome, flush=True)
    # A caught failure must exit non-zero, or Transformer Lab marks the job COMPLETE with no model.
    if outcome.get("status") not in ("success", "stopped"):
        sys.exit(1)
