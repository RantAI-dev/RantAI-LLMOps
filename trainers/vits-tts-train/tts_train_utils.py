"""Pure helpers of the VITS text-to-speech trainer (standard library only: no torch, transformers or numpy import),
so the parts that decide whether a run is right are unit-tested on a CPU box (test_tts_train_utils.py).

  number_to_words_id, digits_to_words_id, normalize_text_id, split_sentences
                                 Indonesian text normalisation for the MMS-TTS vocabulary. THE SAME FUNCTIONS are
                                 copied verbatim into docker/speech/tts_server.py (the server cannot import from a
                                 trainer folder). Both test files read fixtures/id_numbers.json and
                                 fixtures/id_text_cases.json, so a change on one side fails the other side's test.
  TtsParams / parse_params       the `lab.get_config()` keys with their defaults and validation
  filter_rows / split_indices    which clips train, which are held out (and when the dataset is too broken to train on)
  pick_sample_texts              the sentences of the before / after sample WAVs
  build_marker / check_saved     the `rantai_speech.json` written next to the model and the check of the saved folder

Text rules (K8 in docs/RENCANA-TTS.md). MMS-TTS Indonesian has a 35-symbol vocabulary with NO digits that matter
(its `vocab.json` lists 0 1 2 4 5 6 and no 3 7 8 9), no punctuation except `-` `'` `—`, and no `q` or `x`. A digit that
reached the tokenizer would be dropped silently ("2026" -> nothing), so every number is spoken as words first.

  * `2.500` is two thousand five hundred (Indonesian thousands dot: groups of exactly three digits), `3,5` is "tiga
    koma lima" (decimal comma), `3.14` is a decimal as well (one dot that is not a thousands group), `1.234.567,89`
    combines both. English thousands commas (`2,500`) are read as a decimal: this is an Indonesian text rule.
  * a number that starts with 0 ("007"), is longer than 9 digits, or does not parse is read digit by digit.
  * `%` -> "persen", `&` -> "dan", `Rp 25.000` -> "dua puluh lima ribu rupiah", `-5` -> "minus lima".
  * accents are stripped (é -> e), `q` -> `k`, `x` -> `ks`. Curly apostrophes become `'`.
  * a letter or number that cannot be said (another script, a stray digit) is dropped and COUNTED; punctuation and
    symbols are not counted, they become a space.
"""

from __future__ import annotations

import json
import os
import random
import re
import unicodedata
from dataclasses import asdict, dataclass
from typing import Any, Optional, Sequence

# ───────────────────────────────── Indonesian numbers ─────────────────────────────────

_ONES = ["nol", "satu", "dua", "tiga", "empat", "lima", "enam", "tujuh", "delapan", "sembilan"]
MAX_SPOKEN_NUMBER = 999_999_999


def _below_1000(n: int) -> str:
    """1..999 as words ("seratus dua puluh tiga"); 0 is not spoken inside a larger number."""
    parts = []
    h, r = divmod(n, 100)
    if h == 1:
        parts.append("seratus")
    elif h > 1:
        parts.append(f"{_ONES[h]} ratus")
    if r == 10:
        parts.append("sepuluh")
    elif r == 11:
        parts.append("sebelas")
    elif 12 <= r <= 19:
        parts.append(f"{_ONES[r - 10]} belas")
    elif r >= 20:
        t, u = divmod(r, 10)
        parts.append(f"{_ONES[t]} puluh")
        if u:
            parts.append(_ONES[u])
    elif r > 0:
        parts.append(_ONES[r])
    return " ".join(parts)


def number_to_words_id(n: int) -> str:
    """0..999 999 999 as Indonesian words. 1000 is "seribu", 100 is "seratus", 1 000 000 is "satu juta"."""
    if isinstance(n, bool) or not isinstance(n, int) or n < 0 or n > MAX_SPOKEN_NUMBER:
        raise ValueError(f"number_to_words_id handles 0..{MAX_SPOKEN_NUMBER}, got {n!r}")
    if n == 0:
        return "nol"
    parts = []
    millions, rest = divmod(n, 1_000_000)
    thousands, units = divmod(rest, 1000)
    if millions:
        parts.append(f"{_below_1000(millions)} juta")
    if thousands == 1:
        parts.append("seribu")
    elif thousands:
        parts.append(f"{_below_1000(thousands)} ribu")
    if units:
        parts.append(_below_1000(units))
    return " ".join(parts)


def digits_to_words_id(digits: str) -> str:
    """"007" -> "nol nol tujuh" (each ASCII digit by name)."""
    return " ".join(_ONES[int(c)] for c in digits if "0" <= c <= "9")


def _integer_part_words(digits: str) -> str:
    """An integer written with plain digits: as a number, or digit by digit when it has a leading zero or is too long."""
    if len(digits) > 1 and digits[0] == "0":
        return digits_to_words_id(digits)
    if len(digits) > len(str(MAX_SPOKEN_NUMBER)):
        return digits_to_words_id(digits)
    return number_to_words_id(int(digits))


_THOUSANDS_RE = re.compile(r"^[0-9]{1,3}(?:\.[0-9]{3})+(?:,[0-9]+)?$")
_NUMBER_RE = re.compile(r"[0-9]+(?:[.,][0-9]+)*")
_RUPIAH_RE = re.compile(r"\brp\.?\s*([0-9]+(?:[.,][0-9]+)*)")
_MINUS_RE = re.compile(r"(?<![\w-])-(?=[0-9])")


def _number_token_words(token: str) -> str:
    """Words for one numeric token as written in Indonesian text (see the module docstring)."""
    if re.fullmatch(r"[0-9]+", token):
        return _integer_part_words(token)
    if _THOUSANDS_RE.match(token):
        whole, _, frac = token.partition(",")
        words = _integer_part_words(whole.replace(".", ""))
        return f"{words} koma {digits_to_words_id(frac)}" if frac else words
    m = re.fullmatch(r"([0-9]+)[.,]([0-9]+)", token)
    if m:  # one separator that is not a thousands group: a decimal
        return f"{_integer_part_words(m.group(1))} koma {digits_to_words_id(m.group(2))}"
    # "1.2.3", "1,2,3": say each part on its own
    return " ".join(_integer_part_words(p) for p in re.split(r"[.,]", token) if p)


def _speak_numbers(text: str) -> str:
    text = _RUPIAH_RE.sub(lambda m: f" {_number_token_words(m.group(1))} rupiah ", text)
    text = _MINUS_RE.sub(" minus ", text)

    def spoken(m: "re.Match[str]") -> str:
        words = _number_token_words(m.group(0))
        # "ke-2" stays one word ("ke-dua"): no space after a hyphen that follows a letter
        glued = m.start() >= 2 and m.string[m.start() - 1] == "-" and m.string[m.start() - 2].isalpha()
        return f"{'' if glued else ' '}{words} "

    return _NUMBER_RE.sub(spoken, text)


# ───────────────────────────────── text normalisation ─────────────────────────────────

_APOSTROPHES = str.maketrans({"’": "'", "‘": "'", "`": "'", "´": "'", "ʼ": "'"})
_LETTER_MAP = {"q": "k", "x": "ks"}


def normalize_text_id(text: str, vocab) -> "tuple[str, int]":
    """Indonesian text -> the string the tokenizer is given, and how many letters/numbers had to be dropped.

    `vocab` is the set (or string) of characters the tokenizer knows (`vocab.json` keys). Everything else is
    removed: whitespace and punctuation become a single space and are not counted; a letter or number that is not
    in the vocabulary after the mappings is dropped and counted. The result is lower case, single-spaced, trimmed."""
    s = unicodedata.normalize("NFKC", text).lower().translate(_APOSTROPHES)
    s = s.replace("%", " persen ").replace("&", " dan ")
    s = _speak_numbers(s)
    # strip accents (é -> e) but keep characters that have their own vocabulary entry
    decomposed = unicodedata.normalize("NFKD", s)
    out = []
    dropped = 0
    for ch in decomposed:
        if unicodedata.combining(ch):
            continue
        ch = _LETTER_MAP.get(ch, ch)
        for c in ch:
            if c in "_—":  # in the vocabulary, but pad / dash symbols: treated as punctuation
                out.append(" ")
            elif c in vocab and not c.isspace():
                out.append(c)
            elif c.isspace():
                out.append(" ")
            elif unicodedata.category(c)[0] in ("L", "N"):
                dropped += 1
                out.append(" ")
            else:
                out.append(" ")
    joined = "".join(out)
    # a hyphen or apostrophe stays only between two letters ("ke-dua", "don't"); at a word edge it is a space
    joined = re.sub(r"(?<![a-z])[-']|[-'](?![a-z])", " ", joined)
    return re.sub(r" {2,}", " ", joined).strip(), dropped


# ───────────────────────────────── sentences ─────────────────────────────────

MAX_CHUNK_CHARS = 400
_SENTENCE_END_RE = re.compile(r"(?<=[.!?;:…])\s+|\n+")


def split_sentences(text: str, max_chars: int = MAX_CHUNK_CHARS) -> "list[str]":
    """Split RAW text (before normalisation: punctuation is still there) into chunks of at most `max_chars`.

    Sentences end at . ! ? ; : or a line break (followed by a space or the end, so `2.500` is not split). A sentence
    longer than the limit is cut at its last comma before the limit, else at its last space, else hard. Each
    chunk is synthesised on its own (a natural pause between them); an empty or blank result is an empty list."""
    if max_chars < 1:
        raise ValueError("max_chars must be at least 1")
    chunks: list[str] = []
    for sentence in _SENTENCE_END_RE.split(text):
        rest = sentence.strip()
        while len(rest) > max_chars:
            window = rest[:max_chars]
            cut = max(window.rfind(", "), window.rfind(","))
            if cut < max_chars // 4:  # a comma too early makes a tiny chunk: prefer the last space
                cut = window.rfind(" ")
            if cut <= 0:
                cut = max_chars - 1  # no break at all: hard cut
            head, rest = rest[: cut + 1].strip(), rest[cut + 1 :].strip()
            if head:
                chunks.append(head)
        if rest:
            chunks.append(rest)
    return chunks


# ───────────────────────────────── parameters ─────────────────────────────────

SAMPLE_RATE = 16000
MARKER_FILE = "rantai_speech.json"
DEFAULT_MODEL = "facebook/mms-tts-ind"
DEFAULT_SAMPLE_TEXT = "Selamat pagi. Ini adalah contoh suara sebelum dan sesudah pelatihan."
SPLIT_SEED = 3407
MIN_TRAIN_ROWS = 40
MIN_HOLDOUT_ROWS = 8
MAX_HOLDOUT_ROWS = 20
HOLDOUT_FRACTION = 0.05
MAX_BAD_FRACTION = 0.05
MIN_FREE_DISK_GIB = 5.0
SAMPLE_NAME_RE = re.compile(r"^sample_[a-z]+_(before|after)_training\.wav$")  # the player regex in src/lib/finetune-artifacts.ts
_MMS_RE = re.compile(r"^facebook/mms-tts-([a-z]{3})$")


class ParamError(ValueError):
    pass


@dataclass
class TtsParams:
    model_name: str = DEFAULT_MODEL
    dataset: str = ""
    language: str = "ind"  # the MMS code: picks the discriminator checkpoint (full_models/<language>/D_100000.pth)
    audio_column: str = "audio"
    text_column: str = "text"
    speaker_column: str = ""
    speaker_value: str = ""
    hf_config: str = ""
    hf_split: str = "train"
    num_train_epochs: int = 200
    max_steps: int = -1
    batch_size: int = 16
    gradient_accumulation_steps: int = 1
    learning_rate: float = 2e-5
    adam_beta1: float = 0.8
    adam_beta2: float = 0.99
    warmup_ratio: float = 0.01
    lr_decay: float = 0.999875  # per epoch, as upstream
    weight_mel: float = 35.0
    weight_kl: float = 1.5
    weight_duration: float = 1.0
    weight_disc: float = 3.0
    weight_fmaps: float = 1.0
    weight_gen: float = 1.0
    max_audio_seconds: float = 20.0
    min_audio_seconds: float = 0.5
    max_train_rows: int = 0
    logging_steps: int = 10
    seed: int = 3407

    def to_dict(self) -> dict:
        return asdict(self)


def _as_int(raw: Any) -> int:
    f = float(raw)
    if f != int(f):
        raise ValueError("not a whole number")
    return int(f)


def mms_language(model_name: str) -> Optional[str]:
    """"ind" for facebook/mms-tts-ind, else None."""
    m = _MMS_RE.match(model_name.strip())
    return m.group(1) if m else None


def parse_params(config: dict) -> TtsParams:
    """Parameters from `lab.get_config()`, coerced to the right types and validated. Unknown keys are ignored (the
    app may add some); a value that cannot be coerced or is out of range raises ParamError naming it. The base must
    be `facebook/mms-tts-<lang>` or a path / id of a model that is a VITS model too (train.py checks
    `config.model_type == "vits"` once it can read the config); anything else fails here with a clear message."""
    p = TtsParams()
    for name, default in asdict(p).items():
        if name not in config or config[name] is None:
            continue
        raw = config[name]
        try:
            if isinstance(default, bool):
                val = str(raw).strip().lower() in ("1", "true", "yes", "on")
            elif isinstance(default, int):
                val = _as_int(raw)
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
    elif mms_language(p.model_name) is None and not looks_like_vits_source(p.model_name):
        problems.append(
            f"model_name {p.model_name!r} is not a VITS model (use facebook/mms-tts-<language>, for example facebook/mms-tts-ind, "
            "or the path of a model saved by this trainer); Orpheus and other base models use another trainer"
        )
    if not p.dataset:
        problems.append("dataset is empty")
    if not re.fullmatch(r"[a-z]{3}", p.language):
        problems.append('language must be a three-letter MMS code like "ind"')
    if p.speaker_value and not p.speaker_column and p.dataset and "/" in p.dataset and not os.path.exists(p.dataset):
        problems.append("speaker_value needs speaker_column for a Hugging Face dataset")
    for name in ("num_train_epochs", "batch_size", "gradient_accumulation_steps", "logging_steps"):
        if getattr(p, name) < 1:
            problems.append(f"{name} must be >= 1")
    if p.max_steps == 0 or p.max_steps < -1:
        problems.append("max_steps must be -1 or a positive number")
    if p.max_train_rows < 0:
        problems.append("max_train_rows must be >= 0")
    if p.learning_rate <= 0:
        problems.append("learning_rate must be > 0")
    if not (0.0 <= p.warmup_ratio < 1.0):
        problems.append("warmup_ratio must be in [0, 1)")
    if not (0.0 < p.lr_decay <= 1.0):
        problems.append("lr_decay must be in (0, 1]")
    for name in ("adam_beta1", "adam_beta2"):
        if not (0.0 < getattr(p, name) < 1.0):
            problems.append(f"{name} must be in (0, 1)")
    for name in ("weight_mel", "weight_kl", "weight_duration", "weight_disc", "weight_fmaps", "weight_gen"):
        if getattr(p, name) < 0:
            problems.append(f"{name} must be >= 0")
    if not (0 < p.min_audio_seconds < p.max_audio_seconds <= 60):
        problems.append("audio length limits must satisfy 0 < min_audio_seconds < max_audio_seconds <= 60")
    if problems:
        raise ParamError("; ".join(problems))
    return p


def looks_like_vits_source(model_name: str) -> bool:
    """The cheap check on the NAME of a non-MMS base: a folder, a Transformer Lab model path or a Hugging Face id.
    A name that is clearly another family (Orpheus, CSM, Whisper, ...) is refused before anything is downloaded."""
    n = model_name.lower()
    if any(x in n for x in ("orpheus", "csm", "whisper", "llama", "qwen", "gemma", "sesame", "llasa", "spark")):
        return False
    return os.path.isdir(model_name) or "/" in model_name


# ───────────────────────────────── rows and split ─────────────────────────────────


class FilterError(RuntimeError):
    pass


def filter_rows(
    rows: Sequence[dict],
    vocab,
    *,
    min_seconds: float = 0.5,
    max_seconds: float = 20.0,
    min_chars: int = 2,
    max_chars: int = 300,
    max_bad_fraction: float = MAX_BAD_FRACTION,
    max_dropped_fraction: float = 0.15,
) -> "tuple[list[int], dict]":
    """Which rows can train. Each row is `{"seconds": float | None, "text": str}` (`seconds` None = the clip could not
    be read). Returns (kept indices, report). A row is dropped when its clip is unreadable, shorter than
    `min_seconds` or longer than `max_seconds`, its text is shorter than `min_chars` or longer than `max_chars`, or
    its text is mostly not speakable (more than `max_dropped_fraction` of its letters and numbers are outside the
    tokenizer's vocabulary after `normalize_text_id`, or nothing is left). More than `max_bad_fraction` dropped rows
    is a FilterError: a dataset this broken should be fixed, not trained on. The report counts characters the
    normaliser dropped (`dropped_chars`) even in rows that are kept."""
    reasons = {"unreadable": 0, "too_short": 0, "too_long": 0, "text_short": 0, "text_long": 0, "unspeakable": 0}
    kept: list = []
    dropped_chars = 0
    for i, row in enumerate(rows):
        seconds = row.get("seconds")
        text = str(row.get("text") or "").strip()
        if seconds is None:
            reasons["unreadable"] += 1
        elif seconds < min_seconds:
            reasons["too_short"] += 1
        elif seconds > max_seconds:
            reasons["too_long"] += 1
        elif len(text) < min_chars:
            reasons["text_short"] += 1
        elif len(text) > max_chars:
            reasons["text_long"] += 1
        else:
            normalized, dropped = normalize_text_id(text, vocab)
            dropped_chars += dropped
            letters = sum(1 for c in text if c.isalnum())
            if not normalized or (letters and dropped / letters > max_dropped_fraction):
                reasons["unspeakable"] += 1
            else:
                kept.append(i)
    total = len(rows)
    bad = total - len(kept)
    report = {"total": total, "kept": len(kept), "dropped": bad, "reasons": {k: v for k, v in reasons.items() if v}, "dropped_chars": dropped_chars}
    if total == 0:
        raise FilterError("The dataset has no rows.")
    if bad / total > max_bad_fraction:
        raise FilterError(
            f"{bad} of {total} rows cannot be used ({report['reasons']}); more than {round(max_bad_fraction * 100)} % is too many: "
            "fix the dataset (clips of 0.5 to 20 s, text of 2 to 300 characters in Indonesian) and try again."
        )
    return kept, report


def split_indices(
    n: int,
    *,
    seed: int = SPLIT_SEED,
    fraction: float = HOLDOUT_FRACTION,
    min_holdout: int = MIN_HOLDOUT_ROWS,
    max_holdout: int = MAX_HOLDOUT_ROWS,
    min_train: int = MIN_TRAIN_ROWS,
) -> "tuple[list[int], list[int]]":
    """(train, held-out) indices: a seeded hold-out of 5 % of the rows, at least 8 and at most 20. Raises FilterError
    when fewer than `min_train` rows would be left to train on (a voice cannot be learned from a handful of clips)."""
    n_eval = min(max_holdout, max(min_holdout, int(round(n * fraction))))
    if n - n_eval < min_train:
        raise FilterError(
            f"Only {n - n_eval} rows would be left to train on ({n} usable rows, {n_eval} held out); at least {min_train} are needed. "
            "Use 80 to 150 clips of one speaker."
        )
    order = list(range(n))
    random.Random(seed).shuffle(order)
    return sorted(order[n_eval:]), sorted(order[:n_eval])


def pick_sample_texts(held_out_texts: Sequence[str], seed: int = SPLIT_SEED, max_chars: int = 200) -> "tuple[str, Optional[str]]":
    """(default sentence, one held-out sentence or None) for the before / after samples. The held-out sentence is the
    first of a seeded shuffle that is at most `max_chars` long, so every run of a job says the same sentence."""
    pool = [t.strip() for t in held_out_texts if 2 <= len(t.strip()) <= max_chars]
    if not pool:
        return DEFAULT_SAMPLE_TEXT, None
    return DEFAULT_SAMPLE_TEXT, random.Random(seed).choice(pool)


def sample_file_name(which: str, stage: str) -> str:
    """`sample_default_before_training.wav` etc.: the names the Before/After players list."""
    if which not in ("default", "dataset") or stage not in ("before", "after"):
        raise ValueError("which is default|dataset, stage is before|after")
    return f"sample_{which}_{stage}_training.wav"


# ───────────────────────────────── the saved model ─────────────────────────────────


class SavedModelError(RuntimeError):
    pass


def check_saved(final_dir: str) -> dict:
    """The model on disk is a complete, servable VITS model: config.json (model_type vits), model.safetensors, the
    tokenizer files and the marker. Raises SavedModelError naming the first problem."""
    if not os.path.isdir(final_dir):
        raise SavedModelError(f"Saving failed: {final_dir} does not exist")
    names = set(os.listdir(final_dir))
    if "config.json" not in names:
        raise SavedModelError(f"Saving failed: config.json is missing in {final_dir}")
    try:
        with open(os.path.join(final_dir, "config.json"), encoding="utf-8") as f:
            cfg = json.load(f)
    except ValueError as e:
        raise SavedModelError(f"Saving failed: config.json is not valid JSON ({e})") from e
    if cfg.get("model_type") != "vits":
        raise SavedModelError(f"Saving failed: config.json model_type is {cfg.get('model_type')!r}, expected 'vits'")
    if cfg.get("sampling_rate") != SAMPLE_RATE:
        raise SavedModelError(f"Saving failed: config.json sampling_rate is {cfg.get('sampling_rate')!r}, expected {SAMPLE_RATE}")
    if "model.safetensors" not in names:
        raise SavedModelError(f"Saving failed: no model.safetensors weights in {final_dir} (found: {sorted(names)})")
    adapters = sorted(n for n in names if n.startswith("adapter_"))
    if adapters:
        raise SavedModelError(f"Saving failed: {final_dir} holds adapter files ({adapters}); a merged model is expected")
    for needed in ("vocab.json", "tokenizer_config.json"):
        if needed not in names:
            raise SavedModelError(f"Saving failed: {needed} is missing in {final_dir} (the server could not tokenize text)")
    if MARKER_FILE not in names:
        raise SavedModelError(f"Saving failed: {MARKER_FILE} is missing in {final_dir}")
    try:
        with open(os.path.join(final_dir, MARKER_FILE), encoding="utf-8") as f:
            marker = json.load(f)
    except ValueError as e:
        raise SavedModelError(f"Saving failed: {MARKER_FILE} is not valid JSON ({e})") from e
    if marker.get("kind") != "tts" or marker.get("merged") is not True or not marker.get("base"):
        raise SavedModelError(f"Saving failed: {MARKER_FILE} must say kind 'tts', merged true and name the base model (got {marker})")
    if marker.get("sample_rate") != SAMPLE_RATE:
        raise SavedModelError(f"Saving failed: {MARKER_FILE} sample_rate must be {SAMPLE_RATE}")
    return {"model_type": "vits", "marker": marker}


def build_marker(
    *,
    base: str,
    language: str,
    train_rows: int,
    train_seconds: float,
    holdout_rows: int,
    speaker: Optional[str],
    transformers_version: str,
    created_at: str,
    dtype: str = "float32",
) -> dict:
    """The `rantai_speech.json` written next to the model (docs/RENCANA-SPEECH.md, D10): the one source of truth the
    Deploy and Registry screens read. `kind` "tts" is what the deployer scan lists as a text-to-speech model."""
    return {
        "kind": "tts",
        "arch": "vits",
        "base": base,
        "language": language,
        "sample_rate": SAMPLE_RATE,
        "merged": True,
        "dtype": dtype,
        "train_rows": train_rows,
        "train_seconds": round(float(train_seconds), 1),
        "holdout_rows": holdout_rows,
        "speaker": speaker or None,
        "transformers_version": transformers_version,
        "trainer": "vits-tts-train",
        "created_at": created_at,
    }


# ───────────────────────────────── housekeeping ─────────────────────────────────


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


def free_disk_gib(path: str) -> Optional[float]:
    try:
        st = os.statvfs(path)
        return round(st.f_bavail * st.f_frsize / 1024**3, 1)
    except OSError:
        return None


def loss_line(key: str, value: Any, step: int) -> Optional[str]:
    """`{'loss': 1.2345, 'step': 10}`, the canonical form the UI's loss chart parses. None for a value that is not a
    finite number."""
    try:
        v = float(value)
    except (TypeError, ValueError):
        return None
    if v != v or abs(v) == float("inf"):
        return None
    return f"{{'{key}': {v:.4f}, 'step': {step}}}"
