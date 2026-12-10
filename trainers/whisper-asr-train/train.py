#!/usr/bin/env python3
"""
Whisper fine-tuning for speech recognition (ASR): Transformers + PEFT, no Unsloth.

Sibling of `unsloth-vision-train` (same lab SDK wiring, same fail-loud rules, same stack pinned on the GB10) and
a separate directory for the same reason: Transformer Lab sparse-clones ONE directory per job, so it cannot
import from its siblings. The helpers live next to this file (speech_schema.py, asr_data.py,
asr_train_utils.py) and are unit-tested without a GPU. The upstream gallery has no Whisper trainer at all, so
this one is written from scratch (docs/RENCANA-SPEECH.md, section 2.5).

What a run does:

  1. read the parameters (lab.get_config) and validate them
  2. load the dataset: a speech JSONL ({"audio","text"} + audio/ ; local folder, UI upload or s3:// prefix), or a
     Hugging Face id with an Audio column. Rows are validated with speech_schema; clips are decoded lazily, one
     at a time, with soundfile + soxr (NOT torchcodec / torchaudio / librosa)
  3. drop clips longer than one Whisper window (30 s) and labels over 440 tokens; stop if more than 2 % go
  4. load the model on one GPU (bf16 for LoRA, fp32 weights + bf16 autocast for a full fine-tune), set the
     language / task tokens, add LoRA on encoder + decoder
  5. WER BEFORE: greedy decoding on `eval_wer_rows` held-out clips
  6. train with the Hugging Face `Trainer`; loss lines are printed as `{'loss': X, 'step': n}` for the UI curve
  7. merge the LoRA into the weights (`merge_and_unload`) so the result is a plain Whisper checkpoint vLLM serves
     as is, then WER AFTER on the MERGED model (the thing that will be served), on the same clips
  8. save the model + processor + `rantai_speech.json` (kind asr, base, language, merged, WER before / after), the
     `asr_eval.json` artifact, and check what is on disk. Any error -> lab.error and exit 1.

Deviations from the usual Whisper recipe / the other trainers:

  * no silent fallbacks: a dataset that fails validation, over 2 % of unusable rows, an unreadable model all raise.
  * the process exits NON-ZERO on any failure, so the job is marked FAILED, never a green run without a model.
  * the model is saved MERGED, not as an adapter, under the job model name `whisper_asr_model`.
  * "WER after" is measured after the merge, not before: it scores the weights that are actually shipped.
  * a full fine-tune (`use_lora: false`) loads fp32 weights: AdamW updates of 1e-5 vanish in pure bf16.
  * `save_pretrained` is called without `safe_serialization`: safetensors is the only format in Transformers 5.
  * the decoder prompt (language and task tokens) is set with `tokenizer.set_prefix_tokens`, and the model's
    `forced_decoder_ids` are cleared: the old mechanism conflicts with `language=` / `task=` in `generate`.

Written against Transformers 5.17 / PEFT 0.21 / datasets 3.6 (the stack in task.yaml). It cannot be run
without a GPU, so every pure decision lives in the helper modules and has a test.
"""

import os

# One GPU, unless the provider already chose. Must be set before torch initialises CUDA.
os.environ.setdefault("CUDA_VISIBLE_DEVICES", "0")

import json  # noqa: E402
import re  # noqa: E402
import shutil  # noqa: E402
import sys  # noqa: E402
import time  # noqa: E402
import traceback  # noqa: E402
from datetime import datetime  # noqa: E402

import numpy as np  # noqa: E402
import torch  # noqa: E402
from huggingface_hub import login  # noqa: E402
from lab import lab  # noqa: E402
from transformers import (  # noqa: E402
    Trainer,
    TrainerCallback,
    TrainingArguments,
    WhisperForConditionalGeneration,
    WhisperProcessor,
)

import asr_data  # noqa: E402
import asr_train_utils as au  # noqa: E402

if os.getenv("HF_TOKEN"):
    login(token=os.getenv("HF_TOKEN"))

DEVICE = "cuda:0"
OUTPUT_DIR = "./output"
FINAL_DIR = os.path.join(OUTPUT_DIR, "final_model")
MAX_NEW_TOKENS = 225
EVAL_BATCH = 8
MODEL_NAME_IN_LAB = "whisper_asr_model"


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


def _gpu_peak_gib() -> float:
    try:
        return round(torch.cuda.max_memory_allocated() / 1024**3, 2)
    except Exception:  # noqa: BLE001
        return 0.0


def _memory_line(tag: str) -> str:
    avail = au.read_mem_available_gib()
    return f"memory[{tag}]: GPU peak {_gpu_peak_gib()} GiB, host MemAvailable {avail if avail is not None else '?'} GiB"


class LabCallback(TrainerCallback):
    """Progress to Transformer Lab and canonical loss lines to stdout."""

    FIRST_PCT, LAST_PCT = 55, 90

    def on_train_begin(self, args, state, control, **kwargs):
        log("🚀 ASR training started")

    def on_step_end(self, args, state, control, **kwargs):
        if state.max_steps and state.max_steps > 0:
            frac = min(1.0, state.global_step / state.max_steps)
            lab.update_progress(int(self.FIRST_PCT + (self.LAST_PCT - self.FIRST_PCT) * frac))
        if state.global_step == 1:
            log(_memory_line("after first step"))

    def on_log(self, args, state, control, logs=None, **kwargs):
        if not logs:
            return
        # print, not lab.log: only stdout reaches stdout.log, which the UI parses. transformers 5 prints numbers
        # as strings (`'loss': '1.234'`), which the loss chart does not parse: emit the canonical form.
        for key in ("loss", "eval_loss"):
            if key in logs:
                line = au.loss_line(key, logs[key], state.global_step)
                if line:
                    print(line, flush=True)
        if "loss" in logs:
            try:
                lab.log(f"Step {state.global_step}: loss={float(logs['loss']):.4f}")
            except Exception:  # noqa: BLE001
                pass

    def on_save(self, args, state, control, **kwargs):
        out = getattr(args, "output_dir", None)
        if not out or not os.path.isdir(out):
            return
        ckpts = [d for d in os.listdir(out) if d.startswith("checkpoint-") and d.split("-")[-1].isdigit()]
        if not ckpts:
            return
        latest = sorted(ckpts, key=lambda d: int(d.split("-")[-1]))[-1]
        try:
            saved = lab.save_checkpoint(os.path.join(out, latest), f"checkpoint-{state.global_step}")
            log(f"💾 Checkpoint saved at step {state.global_step}")
            # The job folder keeps every copy otherwise (see prune_checkpoints); resuming needs only the newest.
            if isinstance(saved, str) and saved:
                removed = au.prune_checkpoints(os.path.dirname(saved.rstrip("/")), keep=2)
                if removed:
                    log(f"🧹 Removed {len(removed)} older checkpoint copies from the job folder")
        except Exception as e:  # noqa: BLE001
            log(f"⚠️  Could not save checkpoint to Transformer Lab: {e}")

    def on_epoch_end(self, args, state, control, **kwargs):
        if state.epoch:
            log(f"📊 Completed epoch {int(state.epoch)} / {args.num_train_epochs}")

    def on_train_end(self, args, state, control, **kwargs):
        log("✅ Training finished")
        lab.update_progress(90)


class SpeechCollator:
    """Batches `{"input_features", "labels"}` items: features stacked (already 30 s long), labels padded with -100,
    and the leading decoder-start token dropped when every label has it (the model prepends it itself)."""

    def __init__(self, decoder_start_token_id: int):
        self.decoder_start_token_id = decoder_start_token_id

    def __call__(self, features):
        batch = au.build_batch(features, self.decoder_start_token_id)
        return {
            "input_features": torch.from_numpy(np.stack([np.asarray(f, dtype=np.float32) for f in batch["input_features"]])),
            "labels": torch.tensor(batch["labels"], dtype=torch.long),
        }


def transcribe(model, processor, samples_list, language, task, dtype):
    """Greedy transcripts of decoded clips (mono float32 at 16 kHz), in order."""
    model.eval()
    out = []
    kwargs = {"max_new_tokens": MAX_NEW_TOKENS, "num_beams": 1, "do_sample": False, "use_cache": True}
    if task:
        kwargs["task"] = task
    if language:
        kwargs["language"] = language
    with torch.no_grad():
        for i in range(0, len(samples_list), EVAL_BATCH):
            chunk = samples_list[i : i + EVAL_BATCH]
            feats = processor.feature_extractor(chunk, sampling_rate=asr_data.SAMPLE_RATE, return_tensors="pt").input_features
            ids = model.generate(input_features=feats.to(DEVICE, dtype=dtype), **kwargs)
            out.extend(t.strip() for t in processor.batch_decode(ids, skip_special_tokens=True))
    return out


def eval_wer(tag, model, processor, clips, language, task, dtype):
    """(refs, hyps, summary) for the held-out clips; logs `ASR eval <tag>: WER x.xxx CER y.yyy (n rows)`."""
    t0 = time.time()
    refs = [text for _samples, text in clips]
    hyps = transcribe(model, processor, [s for s, _t in clips], language, task, dtype)
    summary = au.wer_cer(refs, hyps)
    log(f"ASR eval {tag}: WER {summary['wer']:.3f} CER {summary['cer']:.3f} ({summary['n']} rows, {time.time() - t0:.0f} s)")
    return refs, hyps, summary


def _check_generation_drift(base_name, final_dir):
    """The saved `generation_config` must decode like the base's one (apart from the language/task the trainer sets).
    A difference in length, beams, sampling or special tokens fails the job; any other difference is only logged."""
    try:
        from transformers import GenerationConfig

        base = GenerationConfig.from_pretrained(base_name).to_dict()
        saved = GenerationConfig.from_pretrained(final_dir).to_dict()
    except Exception as e:  # noqa: BLE001 -- a base that cannot be read again must not lose a finished training
        log(f"(generation_config check skipped: {e})")
        return
    drift = au.generation_drift(base, saved)
    if not drift:
        log("✅ generation_config matches the base (apart from language and task)")
        return
    fatal = au.fatal_generation_drift(drift)
    detail = ", ".join(f"{k}: {base.get(k)!r} -> {saved.get(k)!r}" for k in drift)
    if fatal:
        _fail(f"The saved generation_config differs from the base in {fatal} ({detail}); the model would not decode like the one measured")
    log(f"(generation_config differs from the base in non-critical keys: {detail})")


def _load_model(p, dtype):
    """Whisper on one GPU. `dtype=` is the Transformers 5 spelling of the old `torch_dtype=`."""
    model = WhisperForConditionalGeneration.from_pretrained(p.model_name, dtype=dtype)
    cfg_type = getattr(model.config, "model_type", None)
    if cfg_type != "whisper":
        _fail(f"{p.model_name} is a {cfg_type!r} model, not Whisper")
    return model.to(DEVICE)


def train_asr():
    try:
        lab.init()
        config = lab.get_config()
        try:
            p = au.parse_params(config)
        except au.ParamError as e:
            _fail(f"Invalid parameters: {e}")

        os.makedirs(FINAL_DIR, exist_ok=True)
        lab.set_config(
            {
                "experiment_name": "whisper-asr-training",
                "model_name": p.model_name,
                "dataset": p.dataset,
                "template_name": "whisper-asr",
                "output_dir": OUTPUT_DIR,
                "log_to_wandb": False,
                "_config": p.to_dict(),
            }
        )
        if not torch.cuda.is_available():
            _fail("No CUDA device is visible: Whisper fine-tuning needs the GPU")
        checkpoint = lab.get_checkpoint_to_resume()
        if checkpoint:
            log(f"📁 Resuming training from checkpoint: {checkpoint}")
        start = datetime.now()
        log(f"Training started at {start}")
        log(
            f"⚙️  {p.model_name} | language={p.language or 'auto'} task={p.task} | "
            f"{'LoRA r=%d alpha=%d targets=%s' % (p.lora_r, p.lora_alpha, p.lora_targets) if p.use_lora else 'full fine-tune'} | "
            f"lr={p.lr:g} | epochs={p.num_train_epochs:g} max_steps={p.max_steps} | batch={p.batch_size}x{p.gradient_accumulation_steps}"
        )
        log(_memory_line("start"))

        # ── 2. processor + data ────────────────────────────────────────────────────
        processor = WhisperProcessor.from_pretrained(p.model_name)
        tokenizer = processor.tokenizer
        # English-only checkpoints (openai/whisper-small.en) refuse language / task tokens.
        multilingual = re.search(r"\.en(/|$)", p.model_name.lower()) is None
        language, task = (p.forced_language, p.task) if multilingual else (None, None)
        if not multilingual:
            log("(English-only checkpoint: no language / task tokens are set)")
        if multilingual:
            try:
                tokenizer.set_prefix_tokens(language=language, task=task)
            except Exception as e:  # noqa: BLE001
                _fail(f"Cannot set the language/task tokens (language={language!r}, task={task!r}): {e}")

        log(f"Loading dataset: {p.dataset}")
        try:
            data = asr_data.build_datasets(
                p.dataset,
                max_train_rows=p.max_train_rows,
                max_eval_rows=p.max_eval_rows,
                hf=asr_data.HfOptions(
                    audio_column=p.audio_column,
                    text_column=p.text_column,
                    config=p.hf_config,
                    split=p.hf_split,
                    eval_split=p.hf_eval_split,
                    trust_remote_code=p.hf_trust_remote_code,
                ),
                workdir=os.path.abspath("_dataset"),
                log=log,
            )
        except asr_data.DatasetError as e:
            _fail(f"Dataset '{p.dataset}' cannot be used: {e}")
        data.with_processor(processor)
        log(f"✅ Dataset: {data.n_train} train rows, {data.n_eval} eval rows ({data.eval_source}); source: {data.source}")
        if data.info:
            log(f"Dataset info: {json.dumps(data.info, default=str)}")
        lab.update_progress(15)

        # ── 3. length limits (clips over one window, labels over the decoder) ─────
        log("Measuring clip and label lengths...")
        durations, label_lengths, unreadable = data.train.measure(tokenizer, log=log)
        try:
            kept, limits = au.filter_by_limits(
                durations, label_lengths, p.max_audio_seconds, p.max_label_tokens, unreadable=unreadable
            )
        except au.LimitError as e:
            _fail(str(e))
        log(f"✅ Length limits: kept {limits['kept']} of {limits['total']} train rows ({limits})")
        train_ds = data.train.subset(kept) if limits["dropped"] else data.train
        total_hours = sum(d for d in durations if d != float("inf")) / 3600
        log(f"Train audio: {total_hours:.2f} h")
        eval_ds = data.eval
        lab.update_progress(25)

        # ── 4. model, LoRA ─────────────────────────────────────────────────────────
        log(f"Loading model: {p.model_name}")
        # LoRA: bf16 base (the adapters are kept in fp32 by PEFT). Full fine-tune: fp32 weights + bf16 autocast.
        weights_dtype = torch.bfloat16 if p.use_lora else torch.float32
        model = _load_model(p, weights_dtype)
        log(f"✅ Loaded {type(model).__name__} ({sum(x.numel() for x in model.parameters()):,} parameters); {_memory_line('after load')}")
        model.config.forced_decoder_ids = None
        model.generation_config.forced_decoder_ids = None
        if multilingual:
            if language:
                model.generation_config.language = language
            model.generation_config.task = task
        model.config.use_cache = False  # gradient checkpointing; generate() passes use_cache=True explicitly
        decoder_start = model.config.decoder_start_token_id
        if decoder_start is None:
            _fail("The model config has no decoder_start_token_id")

        if p.freeze_encoder:
            for prm in model.model.encoder.parameters():
                prm.requires_grad = False
            log("Encoder frozen")

        if p.use_lora:
            from peft import LoraConfig, get_peft_model

            lora_cfg = LoraConfig(
                r=p.lora_r,
                lora_alpha=p.lora_alpha,
                lora_dropout=p.lora_dropout,
                target_modules=p.lora_target_list,
                bias="none",
            )
            model = get_peft_model(model, lora_cfg)
            log("✅ LoRA adapters added")
        trainable = sum(x.numel() for x in model.parameters() if x.requires_grad)
        total = sum(x.numel() for x in model.parameters())
        try:
            log(au.check_trainable(trainable, total, p.use_lora))
        except au.ParamError as e:
            _fail(str(e))
        lab.update_progress(35)

        # ── 5. WER before ──────────────────────────────────────────────────────────
        gen_dtype = weights_dtype
        eval_clips = []
        if eval_ds is not None and p.eval_wer_rows > 0:
            n_eval = min(p.eval_wer_rows, len(eval_ds))
            for i in range(n_eval):
                try:
                    eval_clips.append(eval_ds.clip(i))
                except asr_data.DatasetError as e:
                    log(f"⚠️  skipping an unreadable eval clip: {e}")
            eval_clips = [c for c in eval_clips if len(c[0]) / asr_data.SAMPLE_RATE <= p.max_audio_seconds]
        refs, before_hyps, before = [], [], None
        if eval_clips:
            refs, before_hyps, before = eval_wer("before", model, processor, eval_clips, language, task, gen_dtype)
        else:
            log("(no eval clips: WER before / after are skipped)")
        lab.update_progress(50)

        # ── 6. train ───────────────────────────────────────────────────────────────
        args = TrainingArguments(
            output_dir=OUTPUT_DIR,
            num_train_epochs=p.num_train_epochs,
            max_steps=p.max_steps,
            per_device_train_batch_size=p.batch_size,
            gradient_accumulation_steps=p.gradient_accumulation_steps,
            learning_rate=p.lr,
            warmup_steps=p.warmup_steps,
            weight_decay=0.01,
            lr_scheduler_type="linear",
            logging_steps=p.logging_steps,
            save_strategy="steps",
            save_steps=p.save_steps,
            save_total_limit=2,
            bf16=True,
            optim="adamw_torch",
            seed=p.seed,
            report_to="none",
            push_to_hub=False,
            gradient_checkpointing=True,
            gradient_checkpointing_kwargs={"use_reentrant": False},
            dataloader_num_workers=0,
            # the collator builds the batches from `input_features` / `labels`: the Trainer must not drop columns
            remove_unused_columns=False,
            label_names=["labels"],
            eval_strategy="no",
        )
        trainer = Trainer(
            model=model,
            args=args,
            train_dataset=train_ds,
            data_collator=SpeechCollator(decoder_start),
            callbacks=[LabCallback()],
        )
        log("🚀 Starting training...")
        t0 = time.time()
        model.train()
        trainer.train(resume_from_checkpoint=checkpoint or None)
        minutes = round((time.time() - t0) / 60, 1)
        log(f"✅ Training completed in {minutes} min; {_memory_line('end')}")
        gpu_peak = _gpu_peak_gib()

        # ── 7. merge, WER after ────────────────────────────────────────────────────
        if p.use_lora:
            log("Merging the LoRA into the weights...")
            model = model.merge_and_unload()
        model.config.use_cache = True
        after, after_hyps = None, []
        if eval_clips:
            _refs, after_hyps, after = eval_wer("after", model, processor, eval_clips, language, task, gen_dtype)
        lab.update_progress(95)

        # ── 8. save ────────────────────────────────────────────────────────────────
        log("Saving the merged model, processor and marker...")
        model.save_pretrained(FINAL_DIR)
        processor.save_pretrained(FINAL_DIR)
        # Transformers 5 writes the feature extractor settings inside processor_config.json; vLLM and older readers
        # still look for preprocessor_config.json, so write that file too (seen on the box: it was missing).
        processor.feature_extractor.save_pretrained(FINAL_DIR)
        try:
            model.generation_config.save_pretrained(FINAL_DIR)
        except Exception as e:  # noqa: BLE001
            log(f"(could not save generation_config separately: {e})")
        saved_dtype = str(next(model.parameters()).dtype).replace("torch.", "")
        marker = au.build_marker(
            base=p.model_name,
            language=language,
            task=task or p.task,
            lora={"r": p.lora_r, "alpha": p.lora_alpha} if p.use_lora else None,
            train_rows=len(train_ds),
            eval_rows=len(eval_ds) if eval_ds is not None else 0,
            wer_before=round(before["wer"], 4) if before else None,
            wer_after=round(after["wer"], 4) if after else None,
            created_at=datetime.now().isoformat(),
            dtype=saved_dtype,
        )
        with open(os.path.join(FINAL_DIR, au.MARKER_FILE), "w", encoding="utf-8") as f:
            json.dump(marker, f, indent=2)
        _check_generation_drift(p.model_name, FINAL_DIR)
        try:
            found = au.check_saved(FINAL_DIR)
        except au.SavedModelError as e:
            _fail(str(e))
        log(f"✅ Saved model checked: {found['model_type']}, {found['weights']} weights")

        if before and after:
            report = au.build_eval_report(refs, before_hyps, after_hyps)
            eval_path = os.path.join(OUTPUT_DIR, "asr_eval.json")
            with open(eval_path, "w", encoding="utf-8") as f:
                json.dump(report, f, indent=2, ensure_ascii=False)
            try:
                lab.save_artifact(eval_path, "asr_eval.json")
            except Exception as e:  # noqa: BLE001
                log(f"(could not save the asr_eval artifact: {e})")
            log(f"ASR eval summary: WER {before['wer']:.3f} -> {after['wer']:.3f}, CER {before['cer']:.3f} -> {after['cer']:.3f}")

        cfg = {
            "asr": True,
            "base_model": p.model_name,
            "dataset": p.dataset,
            "use_lora": p.use_lora,
            "lora_r": p.lora_r,
            "lora_alpha": p.lora_alpha,
            "lr": p.lr,
            "language": language,
            "train_rows": len(train_ds),
            "eval_rows": len(eval_ds) if eval_ds is not None else 0,
            "limits": limits,
            "train_minutes": minutes,
            "gpu_peak_gib": gpu_peak,
            "completed_at": datetime.now().isoformat(),
        }
        cfg_path = os.path.join(FINAL_DIR, "training_config.json")
        with open(cfg_path, "w", encoding="utf-8") as f:
            json.dump(cfg, f, indent=2)
        try:
            lab.save_artifact(cfg_path, "training_config.json")
        except Exception as e:  # noqa: BLE001
            log(f"(could not save the training_config artifact: {e})")
        saved = lab.save_model(FINAL_DIR, name=MODEL_NAME_IN_LAB)
        log(f"✅ Model saved to job models directory: {saved}")

        shutil.rmtree(os.path.abspath("_dataset"), ignore_errors=True)
        print("Complete", flush=True)
        lab.finish("ASR training completed")
        return {"status": "success", "job_id": lab.job.id, "duration": str(datetime.now() - start), "saved_model_path": saved}

    except KeyboardInterrupt:
        lab.error("Stopped by user or remotely")
        return {"status": "stopped"}
    except Exception as e:  # noqa: BLE001
        msg = str(e)
        print(f"ASR training failed: {msg}", flush=True)
        traceback.print_exc()
        if not getattr(e, "_reported", False):  # _fail already told the lab
            try:
                lab.error(msg)
            except Exception:  # noqa: BLE001
                pass
        return {"status": "error", "error": msg}


if __name__ == "__main__":
    print("🚀 Starting Whisper ASR training...", flush=True)
    outcome = train_asr()
    print("Training result:", outcome, flush=True)
    # A caught failure must exit non-zero, or Transformer Lab marks the job COMPLETE with no model.
    if outcome.get("status") not in ("success", "stopped"):
        sys.exit(1)
