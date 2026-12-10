"""Pure helpers of the Whisper ASR trainer (no torch / transformers / datasets import, numpy only when a check
needs it), so the parts that decide whether a run is right are unit-tested on a CPU box
(test_asr_train_utils.py).

  normalize_transcript, edit_counts, score_utterance, corpus_score, wer_cer
                                 WER / CER, the Python twin of src/lib/speech-metrics.ts. Both read
                                 fixtures/wer_cases.json, so the number the job logs is the number the Evals
                                 screen shows. The edit alignment is resolved the same way on both sides.
  AsrParams / parse_params       the `lab.get_config()` keys with their defaults and validation
  pad_features / pad_labels / strip_leading_decoder_start / build_batch
                                 the batch collator, minus the tensors
  filter_by_limits               drop clips / labels that are too long, and fail when that is more than 2 %
  check_trainable                the LoRA must train something, but not everything
  build_eval_report              the asr_eval.json artifact
  check_saved                    the merged model on disk is a complete, servable Whisper model
"""

from __future__ import annotations

import json
import os
import re
import unicodedata
from dataclasses import asdict, dataclass
from typing import Any, Optional, Sequence

IGNORE_INDEX = -100
SAMPLE_RATE = 16000
MAX_DROP_FRACTION = 0.02  # same share as the dataset schema tolerates
WHISPER_WINDOW_SECONDS = 30
WHISPER_MAX_LABEL_TOKENS = 448  # decoder positions
MARKER_FILE = "rantai_speech.json"

# ───────────────────────────────── WER / CER ─────────────────────────────────


def normalize_transcript(s: str) -> str:
    """NFKC, lower case, every run of characters that is not a letter or a number becomes one space, trim.
    Twin of normalizeTranscript (JS `[^\\p{L}\\p{N}]+`): a character is kept when its Unicode category is L* or N*."""
    out = []
    pending_space = False
    for ch in unicodedata.normalize("NFKC", s).lower():
        if unicodedata.category(ch)[0] in ("L", "N"):
            if pending_space and out:
                out.append(" ")
            pending_space = False
            out.append(ch)
        else:
            pending_space = True
    return "".join(out)


def edit_counts(ref: Sequence, hyp: Sequence) -> dict:
    """Levenshtein with a backtrace: {hits, sub, del, ins}. Ties are resolved the way the TypeScript twin does it,
    walking back from the end: a diagonal hit first, then a diagonal substitution, then a deletion, then an
    insertion. (Another tie-break gives the same total but a different sub / del / ins split.)"""
    n, m = len(ref), len(hyp)
    if n == 0:
        return {"hits": 0, "sub": 0, "del": 0, "ins": m}
    if m == 0:
        return {"hits": 0, "sub": 0, "del": n, "ins": 0}
    d = [[0] * (m + 1) for _ in range(n + 1)]
    for j in range(m + 1):
        d[0][j] = j
    for i in range(1, n + 1):
        row, prev = d[i], d[i - 1]
        row[0] = i
        ri = ref[i - 1]
        for j in range(1, m + 1):
            cost = 0 if ri == hyp[j - 1] else 1
            row[j] = min(prev[j - 1] + cost, prev[j] + 1, row[j - 1] + 1)
    i, j = n, m
    hits = sub = dele = ins = 0
    while i > 0 or j > 0:
        cur = d[i][j]
        if i > 0 and j > 0 and ref[i - 1] == hyp[j - 1] and cur == d[i - 1][j - 1]:
            hits += 1
            i -= 1
            j -= 1
        elif i > 0 and j > 0 and cur == d[i - 1][j - 1] + 1:
            sub += 1
            i -= 1
            j -= 1
        elif i > 0 and cur == d[i - 1][j] + 1:
            dele += 1
            i -= 1
        else:
            ins += 1
            j -= 1
    return {"hits": hits, "sub": sub, "del": dele, "ins": ins}


def _words(s: str) -> list:
    return s.split(" ") if s else []


def score_utterance(ref: str, hyp: str) -> dict:
    """One transcript against its reference. WER over words, CER over code points (spaces count)."""
    r, h = normalize_transcript(ref), normalize_transcript(hyp)
    rw, hw = _words(r), _words(h)
    wc = edit_counts(rw, hw)
    rc, hc = list(r), list(h)
    cc = edit_counts(rc, hc)
    word_edits = wc["sub"] + wc["del"] + wc["ins"]
    char_edits = cc["sub"] + cc["del"] + cc["ins"]
    return {
        "wer": word_edits / len(rw) if rw else 0.0,
        "cer": char_edits / len(rc) if rc else 0.0,
        "sub": wc["sub"],
        "del": wc["del"],
        "ins": wc["ins"],
        "refWords": len(rw),
        "refChars": len(rc),
        "wordEdits": word_edits,
        "charEdits": char_edits,
    }


def corpus_score(cases: Sequence[dict]) -> dict:
    """Corpus WER / CER: the sums of edits over the sums of reference lengths (not the mean of per-clip rates)."""
    sub = sum(c["sub"] for c in cases)
    dele = sum(c["del"] for c in cases)
    ins = sum(c["ins"] for c in cases)
    ref_words = sum(c["refWords"] for c in cases)
    ref_chars = sum(c["refChars"] for c in cases)
    char_edits = sum(c["charEdits"] for c in cases)
    return {
        "wer": (sub + dele + ins) / ref_words if ref_words else 0.0,
        "cer": char_edits / ref_chars if ref_chars else 0.0,
        "sub": sub,
        "del": dele,
        "ins": ins,
        "refWords": ref_words,
        "refChars": ref_chars,
    }


def wer_cer(refs: Sequence[str], hyps: Sequence[str]) -> dict:
    """{wer, cer, n, sub, del, ins} over a list of references and the transcripts of the same clips."""
    if len(refs) != len(hyps):
        raise ValueError("refs and hyps must have the same length")
    total = corpus_score([score_utterance(r, h) for r, h in zip(refs, hyps)])
    return {"wer": total["wer"], "cer": total["cer"], "n": len(refs), "sub": total["sub"], "del": total["del"], "ins": total["ins"]}


def wer(refs: Sequence[str], hyps: Sequence[str]) -> float:
    return wer_cer(refs, hyps)["wer"]


# ───────────────────────────────── parameters ─────────────────────────────────

DEFAULT_MODEL = "openai/whisper-small"
DEFAULT_LORA_TARGETS = "q_proj,k_proj,v_proj,out_proj,fc1,fc2"
LR_LORA = 1e-4
LR_FULL = 1e-5


class ParamError(ValueError):
    pass


@dataclass
class AsrParams:
    model_name: str = DEFAULT_MODEL
    dataset: str = ""
    language: str = "id"  # "" or "auto": let the model detect it (no language token is forced)
    task: str = "transcribe"
    audio_column: str = "audio"
    text_column: str = "text"
    hf_config: str = ""
    hf_split: str = "train"
    hf_eval_split: str = ""
    hf_trust_remote_code: bool = False
    use_lora: bool = True
    lora_r: int = 32
    lora_alpha: int = 64
    lora_dropout: float = 0.05
    lora_targets: str = DEFAULT_LORA_TARGETS
    freeze_encoder: bool = False
    # None = chosen from use_lora (1e-4 for LoRA, 1e-5 for a full fine-tune); parse_params fills it in.
    lr: Optional[float] = None
    num_train_epochs: float = 2.0
    max_steps: int = -1
    batch_size: int = 8
    gradient_accumulation_steps: int = 2
    warmup_steps: int = 20
    max_train_rows: int = 0
    max_eval_rows: int = 100
    eval_wer_rows: int = 50
    max_label_tokens: int = 440
    max_audio_seconds: float = 30.0
    logging_steps: int = 5
    save_steps: int = 200
    seed: int = 3407

    def to_dict(self) -> dict:
        return asdict(self)

    @property
    def lora_target_list(self) -> list:
        return [t.strip() for t in self.lora_targets.split(",") if t.strip()]

    @property
    def forced_language(self) -> Optional[str]:
        return None if self.language in ("", "auto") else self.language


def _as_bool(v: Any) -> bool:
    if isinstance(v, str):
        s = v.strip().lower()
        if s in ("1", "true", "yes", "on"):
            return True
        if s in ("0", "false", "no", "off", ""):
            return False
        raise ValueError(f"not a boolean: {v!r}")
    return bool(v)


def looks_like_whisper(model_name: str) -> bool:
    """The cheap check on the NAME; train.py checks `config.model_type == "whisper"` once the model is loaded."""
    return "whisper" in model_name.lower()


def parse_params(config: dict) -> AsrParams:
    """Parameters from `lab.get_config()`, coerced to the right types and validated. Unknown keys are ignored (the
    app may add some); a value that cannot be coerced or is out of range raises ParamError naming it."""
    p = AsrParams()
    for name, default in asdict(p).items():
        if name not in config or config[name] is None:
            continue
        raw = config[name]
        try:
            if name == "lr":
                val = float(raw) if str(raw).strip() != "" else None
            elif isinstance(default, bool):
                val = _as_bool(raw)
            elif isinstance(default, int):
                f = float(raw)
                if f != int(f):
                    raise ValueError("not a whole number")
                val = int(f)
            elif isinstance(default, float):
                val = float(raw)
            else:
                val = str(raw).strip()
        except (TypeError, ValueError) as e:
            raise ParamError(f"parameter {name!r} must be a {type(default).__name__}, got {raw!r} ({e})") from e
        setattr(p, name, val)

    problems = []
    if not p.model_name:
        problems.append("model_name is empty")
    elif not looks_like_whisper(p.model_name):
        problems.append(f"model_name {p.model_name!r} is not a Whisper model (this trainer fine-tunes Whisper only)")
    if not p.dataset:
        problems.append("dataset is empty")
    if p.language not in ("", "auto") and not re.fullmatch(r"[a-z]{2,3}", p.language):
        problems.append('language must be a code like "id" or "en" (or "auto")')
    if p.task not in ("transcribe", "translate"):
        problems.append("task must be transcribe or translate")
    for name in ("batch_size", "gradient_accumulation_steps", "lora_r", "lora_alpha", "logging_steps", "save_steps", "max_label_tokens"):
        if getattr(p, name) < 1:
            problems.append(f"{name} must be >= 1")
    if p.max_label_tokens > WHISPER_MAX_LABEL_TOKENS:
        problems.append(f"max_label_tokens must be <= {WHISPER_MAX_LABEL_TOKENS} (the decoder has {WHISPER_MAX_LABEL_TOKENS} positions)")
    if not (0 < p.max_audio_seconds <= WHISPER_WINDOW_SECONDS):
        problems.append(f"max_audio_seconds must be in (0, {WHISPER_WINDOW_SECONDS}] (one Whisper window)")
    for name in ("max_train_rows", "max_eval_rows", "eval_wer_rows", "warmup_steps"):
        if getattr(p, name) < 0:
            problems.append(f"{name} must be >= 0")
    if p.max_steps == 0 or p.max_steps < -1:
        problems.append("max_steps must be -1 or a positive number")
    if not (0.0 <= p.lora_dropout < 1.0):
        problems.append("lora_dropout must be in [0, 1)")
    if p.lr is not None and p.lr <= 0:
        problems.append("lr must be > 0")
    if p.num_train_epochs <= 0:
        problems.append("num_train_epochs must be > 0")
    if p.use_lora:
        if not p.lora_target_list:
            problems.append("lora_targets is empty")
        elif not all(re.fullmatch(r"[A-Za-z0-9_.]+", t) for t in p.lora_target_list):
            problems.append("lora_targets must be module names separated by commas")
    if problems:
        raise ParamError("; ".join(problems))
    if p.lr is None:
        p.lr = LR_LORA if p.use_lora else LR_FULL
    return p


# ───────────────────────────────── batches ─────────────────────────────────


def pad_features(features: Sequence, frames: int = 3000) -> list:
    """The log-mel features of a batch, each padded (with zeros) to `frames` along the time axis. Whisper's feature
    extractor already pads to 30 s = 3000 frames, so this normally returns the features untouched; it exists so a
    short feature array can never reach the encoder (which rejects any length but 3000). Works on numpy arrays and
    on nested lists (mel x time)."""
    out = []
    for f in features:
        if hasattr(f, "shape"):
            t = f.shape[-1]
            if t > frames:
                raise ValueError(f"input features have {t} frames, more than the {frames} a Whisper window takes")
            if t < frames:
                import numpy as np

                f = np.pad(f, [(0, 0)] * (f.ndim - 1) + [(0, frames - t)])
            out.append(f)
            continue
        t = len(f[0]) if f else 0
        if t > frames:
            raise ValueError(f"input features have {t} frames, more than the {frames} a Whisper window takes")
        out.append([list(r) + [0.0] * (frames - len(r)) for r in f])
    return out


def pad_labels(labels: Sequence[Sequence[int]], pad: int = IGNORE_INDEX) -> list:
    """Label id lists padded on the right to the longest, with `pad` (-100, which the loss ignores)."""
    width = max((len(x) for x in labels), default=0)
    return [list(x) + [pad] * (width - len(x)) for x in labels]


def strip_leading_decoder_start(labels: Sequence[Sequence[int]], decoder_start_token_id: int) -> list:
    """Drop the first column when EVERY row starts with the decoder start token: the model prepends it itself when
    it shifts the labels right, so keeping it would feed `<|startoftranscript|>` twice (the standard Hugging Face
    Whisper recipe). Rows that do not all start with it are returned unchanged."""
    rows = [list(x) for x in labels]
    if rows and all(r and r[0] == decoder_start_token_id for r in rows):
        return [r[1:] for r in rows]
    return rows


def build_batch(features: Sequence[dict], decoder_start_token_id: int, frames: int = 3000) -> dict:
    """{"input_features": [...], "labels": [[...]]} from dataset items `{"input_features", "labels"}`, as plain
    lists / arrays: train.py turns them into tensors."""
    return {
        "input_features": pad_features([f["input_features"] for f in features], frames),
        "labels": strip_leading_decoder_start(pad_labels([f["labels"] for f in features]), decoder_start_token_id),
    }


# ───────────────────────────── limits and sanity checks ─────────────────────────────


class LimitError(RuntimeError):
    pass


def filter_by_limits(
    durations: Sequence[float],
    label_lengths: Sequence[int],
    max_audio_seconds: float = WHISPER_WINDOW_SECONDS,
    max_label_tokens: int = 440,
    max_drop_fraction: float = MAX_DROP_FRACTION,
    unreadable: Sequence[int] = (),
) -> tuple[list, dict]:
    """(kept_indices, report). A clip longer than `max_audio_seconds`, a label longer than `max_label_tokens` or a
    row listed in `unreadable` (its clip could not be decoded) is dropped and counted. More than `max_drop_fraction` of the rows dropped raises LimitError: a run that quietly
    trained on a fraction of its data is worse than one that stops."""
    if len(durations) != len(label_lengths):
        raise ValueError("durations and label_lengths must have the same length")
    bad = set(unreadable)
    kept, long_audio, long_label, broken = [], 0, 0, 0
    for i, (dur, n_tok) in enumerate(zip(durations, label_lengths)):
        if i in bad:
            broken += 1
        elif dur > max_audio_seconds:
            long_audio += 1
        elif n_tok > max_label_tokens:
            long_label += 1
        else:
            kept.append(i)
    total = len(durations)
    dropped = total - len(kept)
    report = {"total": total, "kept": len(kept), "dropped": dropped, "dropped_long_audio": long_audio, "dropped_long_label": long_label, "dropped_unreadable": broken}
    if total and dropped / total > max_drop_fraction:
        raise LimitError(
            f"{dropped} of {total} rows cannot be used ({long_audio} clips longer than {max_audio_seconds:g} s, "
            f"{long_label} labels longer than {max_label_tokens} tokens, {broken} unreadable clips); the trainer stops above {round(max_drop_fraction * 100)}%"
        )
    if not kept:
        raise LimitError("No row is left after the length limits")
    return kept, report


def check_trainable(trainable: int, total: int, use_lora: bool) -> str:
    """A one-line summary; raises ParamError when the LoRA setup is evidently wrong (0 % or 100 % of the
    parameters trainable). A full fine-tune trains everything, so 100 % is fine there."""
    if total <= 0 or trainable <= 0:
        raise ParamError("No trainable parameters: nothing would be learned")
    pct = 100.0 * trainable / total
    if use_lora and trainable >= total:
        raise ParamError("use_lora is on but every parameter is trainable: the LoRA adapters were not applied")
    return f"trainable parameters: {trainable:,} of {total:,} ({pct:.2f}%)"


# ───────────────────────────── eval artifact ─────────────────────────────


def build_eval_report(refs: Sequence[str], before: Sequence[str], after: Sequence[str], n_samples: int = 10) -> dict:
    """The `asr_eval.json` artifact: {before:{wer,cer,n}, after:{wer,cer,n}, samples:[{ref,before,after}]}."""
    b = wer_cer(refs, before)
    a = wer_cer(refs, after)
    return {
        "before": {"wer": round(b["wer"], 4), "cer": round(b["cer"], 4), "n": b["n"]},
        "after": {"wer": round(a["wer"], 4), "cer": round(a["cer"], 4), "n": a["n"]},
        "samples": [{"ref": r, "before": x, "after": y} for r, x, y in list(zip(refs, before, after))[:n_samples]],
    }


# ───────────────────────────── saved model ─────────────────────────────


class SavedModelError(RuntimeError):
    pass


def check_saved(final_dir: str) -> dict:
    """The merged Whisper model on disk must be complete and servable by vLLM: `config.json` with
    model_type "whisper", the weights (model.safetensors or a sharded index), the feature extractor config, a
    tokenizer, the `rantai_speech.json` marker, and NO adapter files (a LoRA that was not merged would serve the
    base model and look like a success). Returns what it found; raises SavedModelError otherwise."""
    if not os.path.isdir(final_dir):
        raise SavedModelError(f"Saving failed: {final_dir} does not exist")
    names = set(os.listdir(final_dir))
    cfg_path = os.path.join(final_dir, "config.json")
    if "config.json" not in names:
        raise SavedModelError(f"Saving failed: no config.json in {final_dir} (found: {sorted(names)})")
    try:
        with open(cfg_path, encoding="utf-8") as f:
            cfg = json.load(f)
    except ValueError as e:
        raise SavedModelError(f"Saving failed: config.json is not valid JSON ({e})") from e
    if cfg.get("model_type") != "whisper":
        raise SavedModelError(f"Saving failed: config.json model_type is {cfg.get('model_type')!r}, not 'whisper'")
    if "adapter_config.json" in names or "adapter_model.safetensors" in names:
        raise SavedModelError("Saving failed: the folder holds a LoRA adapter, not a merged model (vLLM would serve the base model)")
    if not ({"model.safetensors", "model.safetensors.index.json"} & names):
        raise SavedModelError(f"Saving failed: no model.safetensors weights in {final_dir} (found: {sorted(names)})")
    if "preprocessor_config.json" not in names:
        raise SavedModelError(f"Saving failed: preprocessor_config.json is missing in {final_dir}")
    if "generation_config.json" not in names:
        raise SavedModelError(f"Saving failed: generation_config.json is missing in {final_dir} (vLLM would decode with other defaults than the ones evaluated)")
    if not ("tokenizer.json" in names or {"vocab.json", "merges.txt"} <= names):
        raise SavedModelError(f"Saving failed: no complete tokenizer in {final_dir} (need tokenizer.json, or vocab.json and merges.txt; found: {sorted(names)})")
    if MARKER_FILE not in names:
        raise SavedModelError(f"Saving failed: {MARKER_FILE} is missing in {final_dir}")
    try:
        with open(os.path.join(final_dir, MARKER_FILE), encoding="utf-8") as f:
            marker = json.load(f)
    except ValueError as e:
        raise SavedModelError(f"Saving failed: {MARKER_FILE} is not valid JSON ({e})") from e
    if marker.get("kind") != "asr" or marker.get("merged") is not True or not marker.get("base"):
        raise SavedModelError(f"Saving failed: {MARKER_FILE} must say kind 'asr', merged true and name the base model (got {marker})")
    if marker.get("sample_rate") != SAMPLE_RATE:
        raise SavedModelError(f"Saving failed: {MARKER_FILE} sample_rate must be {SAMPLE_RATE}")
    return {"model_type": "whisper", "weights": "sharded" if "model.safetensors.index.json" in names else "single", "marker": marker}


def build_marker(
    *,
    base: str,
    language: Optional[str],
    task: str,
    lora: Optional[dict],
    train_rows: int,
    eval_rows: int,
    wer_before: Optional[float],
    wer_after: Optional[float],
    created_at: str,
    dtype: Optional[str] = None,
) -> dict:
    """The `rantai_speech.json` written next to the merged model (docs/RENCANA-SPEECH.md, D10): the one source of
    truth the Deploy and Registry screens read, instead of guessing from the folder name. `dtype` is the type of
    the weights that were saved ("bfloat16", "float32"), so a slow or large model can be told apart from a heavy one."""
    return {
        "kind": "asr",
        "base": base,
        "language": language,
        "task": task,
        "sample_rate": SAMPLE_RATE,
        "merged": True,
        "lora": lora,
        "train_rows": train_rows,
        "eval_rows": eval_rows,
        "wer_before": wer_before,
        "wer_after": wer_after,
        "created_at": created_at,
        "dtype": dtype,
    }


# ───────────────────────────── generation settings ─────────────────────────────

# Settings the trainer changes on purpose: the language and task tokens are fixed, and the forced ids are dropped.
GENERATION_DRIFT_IGNORED = frozenset({"language", "task", "forced_decoder_ids", "transformers_version", "_from_model_config"})
# A difference in any of these makes the saved model decode differently from the base it was measured against
# (length, beam search, sampling, special tokens, suppressed tokens): the job fails instead of saving a model that
# silently behaves otherwise.
GENERATION_DRIFT_FATAL = frozenset(
    {
        "max_length",
        "num_beams",
        "do_sample",
        "eos_token_id",
        "decoder_start_token_id",
        "suppress_tokens",
        "begin_suppress_tokens",
        "no_timestamps_token_id",
    }
)


def generation_drift(base: dict, saved: dict) -> list:
    """The generation settings that differ between the base model's `generation_config` and the saved one (a key
    present on one side only counts), except the ones the trainer sets on purpose. Sorted."""
    keys = (set(base) | set(saved)) - GENERATION_DRIFT_IGNORED
    return sorted(k for k in keys if base.get(k) != saved.get(k))


def fatal_generation_drift(drift: Sequence[str]) -> list:
    """The part of `generation_drift` that must stop the job."""
    return [k for k in drift if k in GENERATION_DRIFT_FATAL]


# ───────────────────────────── housekeeping ─────────────────────────────


def prune_checkpoints(directory: str, keep: int = 2) -> list:
    """Delete all but the newest `keep` `checkpoint-<step>` folders in `directory`; return the removed names.
    lab.save_checkpoint copies every checkpoint into the job folder and never prunes it, so `save_total_limit`
    (which only bounds the trainer's own output_dir) does not stop the job folder from filling the disk."""
    import shutil

    if not directory or not os.path.isdir(directory) or keep < 1:
        return []
    ckpts = [
        d for d in os.listdir(directory)
        if d.startswith("checkpoint-") and d.split("-")[-1].isdigit() and os.path.isdir(os.path.join(directory, d))
    ]
    old = sorted(ckpts, key=lambda d: int(d.split("-")[-1]))[:-keep]
    for d in old:
        shutil.rmtree(os.path.join(directory, d), ignore_errors=True)
    return old


def read_mem_available_gib(path: str = "/proc/meminfo") -> Optional[float]:
    """MemAvailable in GiB (the number that matters on the GB10's shared 128 GB), or None when unknown."""
    try:
        with open(path) as f:
            for line in f:
                if line.startswith("MemAvailable:"):
                    return round(int(line.split()[1]) / 1024 / 1024, 1)
    except (OSError, ValueError, IndexError):
        pass
    return None


def loss_line(key: str, value: Any, step: int) -> Optional[str]:
    """`{'loss': 1.2345, 'step': 10}`, the canonical form the UI's loss chart parses (transformers 5 prints numbers
    as strings, which it does not). None for a value that is not a finite number."""
    try:
        v = float(value)
    except (TypeError, ValueError):
        return None
    if v != v or abs(v) == float("inf"):
        return None
    return f"{{'{key}': {v:.4f}, 'step': {step}}}"
