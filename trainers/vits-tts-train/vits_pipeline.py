"""The whole fine-tune, from parameters to a saved model, without the Transformer Lab SDK.

`train.py` runs it inside a lab job (hooks = lab.log / lab.update_progress / lab.save_artifact) and `smoke_cpu.py` runs
the same function on a CPU with plain hooks, so what the smoke test proves is what the job does. Every failure raises
`PipelineError` with a message for the user; nothing is skipped silently.

Steps: dataset -> decode, filter, hold out -> training base -> samples BEFORE and held-out loss -> train -> save a
plain generator (`VitsModel`) with `rantai_speech.json` -> check the folder -> samples AFTER with the saved model.
"""

from __future__ import annotations

import json
import os
import random
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Callable, Optional

import tts_data
import tts_train_utils as tu

MAX_HOLDOUT_FOR_EVAL = tu.MAX_HOLDOUT_ROWS


class PipelineError(RuntimeError):
    """A failure with a message meant for the job log."""


@dataclass
class Hooks:
    log: Callable[[str], None] = lambda _m: None
    progress: Callable[[int], None] = lambda _p: None
    artifact: Callable[[str, str], None] = lambda _path, _name: None  # (local path, artifact name)
    loss_line: Callable[[int, float], None] = lambda _step, _loss: None


@dataclass
class Result:
    final_dir: str
    marker: dict
    train_rows: int
    holdout_rows: int
    train_seconds: float
    losses: list
    eval_before: Optional[dict]
    eval_after: Optional[dict]
    samples: list = field(default_factory=list)
    minutes: float = 0.0
    gpu_peak_note: str = ""


def cache_root() -> str:
    return os.environ.get("RANTAI_CACHE_DIR") or os.path.join(os.path.expanduser("~"), ".cache", "rantai")


def _decode_rows(ds: "tts_data.TtsDataset", log: Callable[[str], None]) -> "tuple[list, list]":
    """(decoded clips [(samples, text, speaker)] with None for unreadable ones, filter rows [{seconds, text}])."""
    clips: list = []
    rows: list = []
    first_error = True
    for i in range(len(ds)):
        try:
            samples, text, speaker = ds.clip(i)
            clips.append((samples, text, speaker))
            rows.append({"seconds": len(samples) / tts_data.SAMPLE_RATE, "text": text})
        except tts_data.DatasetError as e:
            if first_error:
                log(f"unreadable clip: {e}")
                first_error = False
            clips.append(None)
            rows.append({"seconds": None, "text": ""})
    return clips, rows


def run(p: "tu.TtsParams", hooks: Hooks, *, device: str, output_dir: str, work_dir: str, roots: Optional[list] = None) -> Result:
    import torch

    import vits_core as vc

    log = hooks.log
    started = datetime.now()
    clock = vc.timer()
    final_dir = os.path.join(output_dir, "final_model")
    os.makedirs(final_dir, exist_ok=True)

    free = tu.free_disk_gib(output_dir)
    if free is not None and free < tu.MIN_FREE_DISK_GIB:
        raise PipelineError(f"Only {free} GiB of disk are free here; at least {tu.MIN_FREE_DISK_GIB} GiB are needed for the model and its cache.")
    log(vc.memory_line("start", device))

    # ── dataset ────────────────────────────────────────────────────────────
    log(f"Loading dataset: {p.dataset}")
    try:
        bundle = tts_data.build_datasets(
            p.dataset,
            speaker_value=p.speaker_value if not p.speaker_column else "",
            hf=tts_data.HfOptions(
                audio_column=p.audio_column, text_column=p.text_column, speaker_column=p.speaker_column,
                speaker_value=p.speaker_value, config=p.hf_config, split=p.hf_split,
            ),
            log=log,
            roots=roots,
        )
    except tts_data.DatasetError as e:
        raise PipelineError(f"Dataset '{p.dataset}' cannot be used: {e}") from e
    train_ds = bundle.train
    if p.max_train_rows and len(train_ds) > p.max_train_rows:
        keep = sorted(random.Random(p.seed).sample(range(len(train_ds)), p.max_train_rows))
        log(f"max_train_rows: using {p.max_train_rows} of {len(train_ds)} rows")
        train_ds = train_ds.subset(keep)
    log(f"Dataset: {len(train_ds)} rows{' + ' + str(len(bundle.eval)) + ' held-out rows (eval.jsonl)' if bundle.eval is not None else ''}; source: {bundle.source}")
    if bundle.info:
        log(f"Dataset info: {json.dumps(bundle.info, default=str)}")
    hooks.progress(10)

    log("Decoding the clips (soundfile + soxr, 16 kHz mono)...")
    clips, rows = _decode_rows(train_ds, log)
    try:
        # the vocabulary comes from the base's tokenizer, but the filter needs it before the base is built: read it from the source
        from transformers import VitsTokenizer

        vocab = set(VitsTokenizer.from_pretrained(p.model_name).get_vocab().keys())
    except Exception as e:  # noqa: BLE001
        raise PipelineError(f"Cannot read the tokenizer of {p.model_name}: {type(e).__name__}: {e}") from e
    try:
        kept, report = tu.filter_rows(rows, vocab, min_seconds=p.min_audio_seconds, max_seconds=p.max_audio_seconds)
    except tu.FilterError as e:
        raise PipelineError(str(e)) from e
    log(f"Row filter: kept {report['kept']} of {report['total']} rows ({report['reasons'] or 'none dropped'}); {report['dropped_chars']} characters cannot be spoken and are dropped")
    kept_clips = [clips[i] for i in kept]

    holdout_clips: list = []
    if bundle.eval is not None:
        ev_clips, ev_rows = _decode_rows(bundle.eval, log)
        try:
            ev_keep, _ = tu.filter_rows(ev_rows, vocab, min_seconds=p.min_audio_seconds, max_seconds=p.max_audio_seconds, max_bad_fraction=1.0)
        except tu.FilterError as e:
            raise PipelineError(f"eval.jsonl: {e}") from e
        random.Random(p.seed).shuffle(ev_keep)
        holdout_clips = [ev_clips[i] for i in sorted(ev_keep[: tu.MAX_HOLDOUT_ROWS])]
        train_clips = kept_clips
        if len(train_clips) < tu.MIN_TRAIN_ROWS:
            raise PipelineError(f"Only {len(train_clips)} usable training rows; at least {tu.MIN_TRAIN_ROWS} are needed. Use 80 to 150 clips of one speaker.")
        if len(holdout_clips) < 1:
            raise PipelineError("None of the rows in eval.jsonl can be used (clip length 0.5 to 20 s, text 2 to 300 characters).")
    else:
        try:
            t_idx, e_idx = tu.split_indices(len(kept_clips), seed=p.seed)
        except tu.FilterError as e:
            raise PipelineError(str(e)) from e
        train_clips = [kept_clips[i] for i in t_idx]
        holdout_clips = [kept_clips[i] for i in e_idx]
    train_seconds = sum(len(c[0]) for c in train_clips) / tts_data.SAMPLE_RATE
    speakers = sorted({c[2] for c in train_clips if c[2]})
    speaker = p.speaker_value or (speakers[0] if len(speakers) == 1 else None)
    if len(speakers) > 1 and not p.speaker_value:
        log(f"Warning: the training rows have {len(speakers)} speakers ({speakers[:5]}); a voice fine-tune learns ONE voice. Set speaker_value to keep one.")
    log(f"Training clips: {len(train_clips)} ({train_seconds / 60:.1f} min); held out: {len(holdout_clips)}")
    hooks.progress(20)

    # ── base ───────────────────────────────────────────────────────────────
    language = tu.mms_language(p.model_name) or p.language
    try:
        base_dir = vc.build_train_base(p.model_name, language, cache_root(), log)
    except RuntimeError as e:
        raise PipelineError(str(e)) from e
    loaded = vc.load_for_training(base_dir, device)
    log(f"Loaded VitsModelForPreTraining ({sum(x.numel() for x in loaded.model.parameters()):,} generator parameters, {sum(x.numel() for x in loaded.discriminator.parameters()):,} discriminator parameters); {vc.memory_line('after load', device)}")
    texts_train = [tu.normalize_text_id(c[1], loaded.vocab)[0] for c in train_clips]
    texts_hold = [tu.normalize_text_id(c[1], loaded.vocab)[0] for c in holdout_clips]
    train_set = vc.Examples([c[0] for c in train_clips], texts_train, loaded.feature_extractor, loaded.tokenizer)
    hold_set = vc.Examples([c[0] for c in holdout_clips], texts_hold, loaded.feature_extractor, loaded.tokenizer)
    hooks.progress(25)

    # ── samples before, held-out loss before ───────────────────────────────
    default_text, dataset_text = tu.pick_sample_texts([c[1] for c in holdout_clips], p.seed)
    samples: list = []

    def make_sample(model, tokenizer, vocab_, which: str, stage: str, text: str, dev: str) -> None:
        wav, dropped = vc.synth_text(model, tokenizer, vocab_, text, seed=0, device=dev)
        name = tu.sample_file_name(which, stage)
        path = os.path.join(output_dir, name)
        seconds = vc.write_wav(path, wav)
        hooks.artifact(path, name)
        samples.append({"name": name, "text": text, "seconds": round(seconds, 2), "dropped_chars": dropped})
        log(f"sample {name}: {seconds:.1f} s")

    log("TTS samples before training...")
    make_sample(loaded.model, loaded.tokenizer, loaded.vocab, "default", "before", default_text, device)
    if dataset_text:
        make_sample(loaded.model, loaded.tokenizer, loaded.vocab, "dataset", "before", dataset_text, device)
    eval_before = vc.evaluate_losses(loaded, hold_set, device)
    log(f"Held-out loss before: mel {eval_before['mel']:.3f} kl {eval_before['kl']:.3f}")
    hooks.progress(35)

    # ── train ──────────────────────────────────────────────────────────────
    settings = vc.settings_from_params(p)
    steps_per_epoch, total_steps = vc.plan_steps(len(train_set), settings)
    log(f"Training {total_steps} steps (batch {p.batch_size} x {p.gradient_accumulation_steps}, {steps_per_epoch} per epoch)")
    t_train = clock()

    def on_step(step: int, total: int, _logs: dict) -> None:
        if total:
            hooks.progress(int(35 + 55 * min(1.0, step / total)))
        if step == 1:
            log(vc.memory_line("after first step", device))

    try:
        outcome = vc.train(loaded, train_set, settings, device, log=log, on_step=on_step, loss_print=hooks.loss_line)
    except torch.cuda.OutOfMemoryError as e:  # pragma: no cover - needs a GPU
        raise PipelineError(f"Out of GPU memory at batch_size {p.batch_size}: lower batch_size (try {max(2, p.batch_size // 2)}). {e}") from e
    minutes = round((clock() - t_train) / 60, 1)
    log(f"Training completed in {minutes} min; {vc.memory_line('end', device)}")
    eval_after = vc.evaluate_losses(loaded, hold_set, device)
    log(f"Held-out loss after: mel {eval_after['mel']:.3f} kl {eval_after['kl']:.3f}")
    hooks.progress(92)

    # ── save, check, samples after ─────────────────────────────────────────
    log("Saving the model (generator only) and the marker...")
    dtype = vc.save_generator(loaded, final_dir, p.model_name, log)
    marker = tu.build_marker(
        base=p.model_name, language=language, train_rows=len(train_clips), train_seconds=train_seconds,
        holdout_rows=len(holdout_clips), speaker=speaker, transformers_version=vc.transformers_version(),
        created_at=datetime.now().isoformat(), dtype=dtype,
    )
    with open(os.path.join(final_dir, tu.MARKER_FILE), "w", encoding="utf-8") as f:
        json.dump(marker, f, indent=2)
    try:
        found = tu.check_saved(final_dir)
    except tu.SavedModelError as e:
        raise PipelineError(str(e)) from e
    log(f"Saved model checked: {found['model_type']}, {dtype} weights, marker kind {found['marker']['kind']}")

    log("TTS samples after training (the saved model, reloaded)...")
    from transformers import VitsModel, VitsTokenizer

    saved_model = VitsModel.from_pretrained(final_dir).to("cpu")
    saved_tokenizer = VitsTokenizer.from_pretrained(final_dir)
    make_sample(saved_model, saved_tokenizer, loaded.vocab, "default", "after", default_text, "cpu")
    if dataset_text:
        make_sample(saved_model, saved_tokenizer, loaded.vocab, "dataset", "after", dataset_text, "cpu")

    report = {
        "base": p.model_name,
        "steps": outcome["steps"],
        "epochs": outcome["epochs"],
        "train_rows": len(train_clips),
        "holdout_rows": len(holdout_clips),
        "train_seconds": round(train_seconds, 1),
        "first_logged_loss": outcome["losses"][0],
        "last_logged_loss": outcome["losses"][1],
        "heldout_before": eval_before,
        "heldout_after": eval_after,
        "samples": samples,
        "train_minutes": minutes,
        "row_filter": report,
        "completed_at": datetime.now().isoformat(),
        "duration": str(datetime.now() - started),
    }
    report_path = os.path.join(output_dir, "tts_train.json")
    with open(report_path, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2, ensure_ascii=False)
    hooks.artifact(report_path, "tts_train.json")
    hooks.progress(95)
    return Result(final_dir, marker, len(train_clips), len(holdout_clips), train_seconds, outcome["losses"], eval_before, eval_after, samples, minutes)
