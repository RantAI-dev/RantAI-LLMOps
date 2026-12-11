"""Dataset loading for the VITS text-to-speech trainer. Like `whisper-asr-train/asr_data.py` (which it is adapted
from: Transformer Lab clones only ONE trainer folder, so nothing can be imported across folders) it imports no
torch / transformers / datasets at module level, so everything here is unit-tested on a CPU box (test_tts_data.py).

  resolve_dataset(spec)      WHERE the data is: a local folder, a *.jsonl file, a dataset uploaded through the LLMOps
                             UI (Transformer Lab workspace `datasets/<name>`), or a Hugging Face id.
  load_rows(path, ...)       JSONL rows validated with speech_schema (the rules the upload applied).
  read_audio / to_mono       soundfile + soxr only (NOT torchaudio / torchcodec / librosa: docs/RENCANA-SPEECH.md D4).
  TtsDataset                 a map-style list of raw rows whose `clip(i)` decodes ONE clip: (samples 16 kHz mono
                             float32, text, speaker).
  build_datasets(spec, ...)  all of it, plus the optional speaker filter and the eval rows when the dataset has any.

Differences from asr_data.py (the deviations list the plan asks for, K2):
  * the target rate is the model's 16 kHz, the audio of a `tts` upload is 24 kHz and is resampled here with soxr.
  * a dataset prepared for speech RECOGNITION (speech.json purpose "asr") is refused: many speakers, no voice.
  * `speaker_value` keeps only the rows of one speaker (the `speaker` key of a local row, or `speaker_column` of a
    Hugging Face row): a voice fine-tune must not mix voices.
  * no s3:// datasets (s3fs is not part of this trainer's setup) and no automatic 10 % hold-out: the trainer's
    own `tts_train_utils.split_indices` takes the held-out clips after the row filter.
"""

from __future__ import annotations

import glob
import io
import json
import os
import re
from dataclasses import dataclass, field
from typing import Any, Callable, Optional

from speech_schema import MAX_INVALID_RATIO, MIN_ROWS, dataset_problem, normalize_audio_path, validate_row, validate_rows

SAMPLE_RATE = 16000
LOCAL_EXTENSIONS = ("wav", "mp3", "flac", "ogg", "m4a", "webm")

_AUDIO_EXT_RE = re.compile(r"\.(" + "|".join(LOCAL_EXTENSIONS) + r")$", re.IGNORECASE)
_HF_ID_RE = re.compile(r"^[\w.-]+/[\w.-]+$")


class DatasetError(RuntimeError):
    """The dataset cannot be trained on (missing file, invalid rows, unreadable clip, ...)."""


def _noop_log(_msg: str) -> None:  # pragma: no cover - trivial
    pass


# ─────────────────────────────────── where the data is ───────────────────────────────────


@dataclass
class ResolvedDataset:
    """kind "local": `base_dir` holds `train_file` (+ `eval_file`) and the audio those rows point at.
    kind "hf": `hf_id` is a Hugging Face dataset id."""

    kind: str
    description: str
    base_dir: Optional[str] = None
    train_file: Optional[str] = None
    eval_file: Optional[str] = None
    hf_id: Optional[str] = None


def pick_split_file(directory: str, kind: str) -> Optional[str]:
    """`<kind>.jsonl`, else the `*_<kind>.jsonl` a Transformer Lab upload leaves behind (it prefixes the files it
    stores with the dataset id)."""
    exact = os.path.join(directory, f"{kind}.jsonl")
    if os.path.isfile(exact):
        return exact
    suffixed = sorted(f for f in os.listdir(directory) if f.endswith(f"_{kind}.jsonl"))
    return os.path.join(directory, suffixed[0]) if suffixed else None


def upload_roots(here: Optional[str] = None) -> list:
    """Where a dataset uploaded through the LLMOps UI can live. A job runs with HOME pointed at its own sandbox,
    so `~/.transformerlab` holds nothing: look at the env var the provider may set, the run directory's own
    ancestor, then the conventional /root location (same search as the other trainers)."""
    roots: list = []
    workspace = os.getenv("_TFL_WORKSPACE_DIR") or ""
    if workspace:
        roots.append(os.path.join(workspace, "datasets"))
    here = os.path.abspath(here or __file__)
    marker = "/local_provider/local_provider_runs/"
    if marker in here:
        roots += sorted(glob.glob(os.path.join(here.split(marker, 1)[0], "orgs/*/workspace/datasets")))
    for base in ("/root/.transformerlab", os.path.expanduser("~/.transformerlab")):
        roots += sorted(glob.glob(os.path.join(base, "orgs/*/workspace/datasets")))
    seen: set = set()
    return [r for r in roots if not (r in seen or seen.add(r))]


def _local_dir_dataset(directory: str, log: Callable[[str], None]) -> ResolvedDataset:
    train = pick_split_file(directory, "train")
    if not train:
        raise DatasetError(f"Directory dataset {directory!r} has no train.jsonl or *_train.jsonl")
    ev = pick_split_file(directory, "eval")
    log(f"Dataset source: local directory {directory} (train={os.path.basename(train)}, eval={os.path.basename(ev) if ev else 'none'})")
    return ResolvedDataset("local", f"local directory {directory}", base_dir=directory, train_file=train, eval_file=ev)


def resolve_dataset(spec: str, *, log: Callable[[str], None] = _noop_log, roots: Optional[list] = None) -> ResolvedDataset:
    """Find the dataset named by `spec` (a folder, a *.jsonl file, a name uploaded through the UI, or owner/name)."""
    spec = (spec or "").strip()
    if not spec:
        raise DatasetError("No dataset given.")
    if spec.startswith("s3://"):
        raise DatasetError("s3:// datasets are not supported by the text-to-speech trainer: upload the dataset through the Datasets page.")
    if spec.startswith("http://") or spec.startswith("https://"):
        raise DatasetError("An http(s) URL cannot carry the audio of a speech dataset. Upload it through the Datasets page.")
    if os.path.isdir(spec):
        return _local_dir_dataset(os.path.abspath(spec), log)
    if os.path.isfile(spec):
        log(f"Dataset source: local file {spec}")
        return ResolvedDataset("local", f"local file {spec}", base_dir=os.path.dirname(os.path.abspath(spec)), train_file=os.path.abspath(spec))
    if "/" not in spec:
        # A bare name is a dataset uploaded through the UI: it lands in the workspace `datasets/<name>`.
        searched = roots if roots is not None else upload_roots()
        for root in searched:
            candidate = os.path.join(root, spec)
            if os.path.isdir(candidate):
                return _local_dir_dataset(candidate, log)
        raise DatasetError(f"No uploaded dataset named {spec!r} was found (searched {searched}).")
    if _HF_ID_RE.match(spec):
        log(f"Dataset source: Hugging Face Hub ({spec})")
        return ResolvedDataset("hf", f"Hugging Face {spec}", hf_id=spec)
    raise DatasetError(f"Dataset {spec!r} was not found (not a folder, an upload or a Hugging Face id).")


def read_manifest(base_dir: str) -> Optional[dict]:
    """The `speech.json` the upload writes at the dataset root, or None. A dataset prepared for speech
    RECOGNITION (purpose "asr") is refused: it was not meant for a voice."""
    path = os.path.join(base_dir, "speech.json")
    if not os.path.isfile(path):
        return None
    try:
        with open(path, encoding="utf-8") as f:
            manifest = json.load(f)
    except (OSError, ValueError):
        return None
    if not isinstance(manifest, dict):
        return None
    if manifest.get("purpose") == "asr":
        raise DatasetError("This dataset was prepared for speech recognition (purpose asr); a text-to-speech dataset (purpose tts) is needed.")
    return manifest


# ───────────────────────────────────── JSONL rows ─────────────────────────────────────


def read_jsonl(path: str) -> list:
    """Non-blank lines as dicts. A line that is not valid JSON stays a raw string: speech_schema counts it as an
    invalid row (the same 2 % rule the upload used) instead of failing the job on one line."""
    rows: list = []
    with open(path, encoding="utf-8-sig") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                rows.append(json.loads(line))
            except ValueError:
                rows.append(line)
    return rows


def resolve_audio_path(ref: str, base_dir: str) -> str:
    """Absolute path of a relative audio reference, refusing anything that could leave `base_dir`: absolute
    paths, "..", backslashes, wrong extensions, and symlinks pointing outside the dataset."""
    if not isinstance(ref, str) or not ref.strip():
        raise ValueError("empty audio path")
    if ref.startswith(("/", "\\")) or re.match(r"^[A-Za-z]:[\\/]", ref):
        raise ValueError(f"absolute audio path not allowed: {ref!r}")
    if "\0" in ref or "\\" in ref:
        raise ValueError(f"invalid characters in audio path: {ref!r}")
    rel = normalize_audio_path(ref)
    segments = rel.split("/")
    if any(s in ("", ".", "..") for s in segments):
        raise ValueError(f"audio path must not contain '..' or empty segments: {ref!r}")
    if not _AUDIO_EXT_RE.search(rel):
        raise ValueError(f"audio path must end in one of {', '.join(LOCAL_EXTENSIONS)}: {ref!r}")
    root = os.path.realpath(base_dir)
    full = os.path.realpath(os.path.join(root, *segments))
    if full != root and not full.startswith(root + os.sep):
        raise ValueError(f"audio path escapes the dataset folder: {ref!r}")
    return full


def make_audio_exists(base_dir: str) -> Callable[[str], bool]:
    """`audio_exists` for speech_schema: a relative path counts when it is a file inside `base_dir`."""

    def exists(rel: str) -> bool:
        try:
            return os.path.isfile(resolve_audio_path(rel, base_dir))
        except ValueError:
            return False

    return exists


@dataclass
class LoadedRows:
    rows: list  # valid rows only
    report: dict  # speech_schema.validate_rows over ALL rows
    path: str
    dropped: int = 0


def load_rows(
    path: str,
    base_dir: Optional[str] = None,
    *,
    min_rows: int = MIN_ROWS,
    max_invalid_ratio: float = MAX_INVALID_RATIO,
    label: str = "dataset",
) -> LoadedRows:
    """Read + validate one JSONL file. Raises DatasetError (with the first reasons) when
    `speech_schema.dataset_problem` is non-empty; otherwise returns the valid rows (a few invalid ones, within the
    tolerated ratio, are dropped and counted)."""
    if not os.path.isfile(path):
        raise DatasetError(f"{label} file not found: {path}")
    base_dir = base_dir or os.path.dirname(os.path.abspath(path))
    raw = read_jsonl(path)
    exists = make_audio_exists(base_dir)
    report = validate_rows(raw, audio_exists=exists)
    problem = dataset_problem(report, min_rows=min_rows, max_invalid_ratio=max_invalid_ratio, label=label)
    if problem:
        raise DatasetError(problem)
    valid = [r for r in raw if isinstance(r, dict) and validate_row(r, exists)[0]]
    return LoadedRows(rows=valid, report=report, path=path, dropped=report["invalid"])


# ───────────────────────────────────── audio ─────────────────────────────────────


def _read_wav_stdlib(source):
    """PCM16 WAV with the standard library (when soundfile is not installed). Returns (samples float32 (n, ch), rate)."""
    import wave

    import numpy as np

    with wave.open(source, "rb") as w:
        if w.getsampwidth() != 2:
            raise ValueError("only 16-bit PCM WAV can be read without soundfile")
        channels, rate = w.getnchannels(), w.getframerate()
        raw = w.readframes(w.getnframes())
    data = np.frombuffer(raw, dtype="<i2").astype("float32") / 32768.0
    return data.reshape(-1, channels), rate


def read_audio(source) -> tuple:
    """(samples float32 shaped (frames, channels), sample rate) from a path or a bytes object."""
    try:
        import soundfile as sf
    except ImportError:
        sf = None
    src = io.BytesIO(source) if isinstance(source, (bytes, bytearray)) else source
    if sf is not None:
        data, rate = sf.read(src, dtype="float32", always_2d=True)
        return data, int(rate)
    return _read_wav_stdlib(src)


def to_mono(data, rate: int, target: int = SAMPLE_RATE):
    """Mono float32 samples at `target` Hz from (frames, channels) or (frames,) samples at `rate` (soxr)."""
    import numpy as np

    x = np.asarray(data, dtype="float32")
    if x.ndim == 2:
        x = x.mean(axis=1) if x.shape[1] > 1 else x[:, 0]
    if int(rate) != int(target):
        try:
            import soxr

            x = soxr.resample(x, int(rate), int(target))
        except ImportError:  # last resort: linear interpolation (no low-pass filter)
            n = max(1, int(round(len(x) * target / rate)))
            x = np.interp(np.linspace(0, len(x) - 1, n), np.arange(len(x)), x)
    return np.ascontiguousarray(x, dtype="float32")


def decode_audio_file(path_or_bytes) -> Any:
    data, rate = read_audio(path_or_bytes)
    return to_mono(data, rate)


def decode_audio_value(value) -> Any:
    """An audio cell of a Hugging Face row: the decoded `{"array", "sampling_rate"}` dict, or an undecoded
    `{"bytes", "path"}` one. Mono float32 at 16 kHz."""
    if isinstance(value, dict):
        if value.get("array") is not None:
            return to_mono(value["array"], int(value.get("sampling_rate") or SAMPLE_RATE))
        if value.get("bytes"):
            return decode_audio_file(value["bytes"])
        if value.get("path"):
            return decode_audio_file(value["path"])
    raise ValueError("audio cell has neither samples nor bytes nor a path")


# ───────────────────────────────────── datasets ─────────────────────────────────────


class TtsDataset:
    """A list of raw rows. `loader(row)` returns `(samples, text, speaker)` for one row (samples: mono float32 at
    16 kHz). A failure names the row, so "train row 12: ... not found" is what the log shows."""

    def __init__(self, rows, loader: Callable[[Any], tuple], name: str = "train", indices: Optional[list] = None):
        self._rows = rows
        self._loader = loader
        self.name = name
        self._indices = list(indices) if indices is not None else None

    def __len__(self) -> int:
        return len(self._indices) if self._indices is not None else len(self._rows)

    def _raw_index(self, i: int) -> int:
        n = len(self)
        if i < 0:
            i += n
        if i < 0 or i >= n:
            raise IndexError(i)
        return self._indices[i] if self._indices is not None else i

    def raw(self, i: int):
        return self._rows[self._raw_index(i)]

    def clip(self, i: int) -> tuple:
        j = self._raw_index(i)
        try:
            return self._loader(self._rows[j])
        except DatasetError:
            raise
        except Exception as e:  # noqa: BLE001
            raise DatasetError(f"{self.name} row {j}: {type(e).__name__}: {e}") from e

    def subset(self, indices, name: Optional[str] = None) -> "TtsDataset":
        return TtsDataset(self._rows, self._loader, name or self.name, [self._raw_index(i) for i in indices])

    def __iter__(self):
        for i in range(len(self)):
            yield self.clip(i)


# ───────────────────────────── Hugging Face datasets ─────────────────────────────


@dataclass
class HfOptions:
    """Which columns of a Hugging Face dataset hold what (and the speaker to keep, when `speaker_column` is set)."""

    audio_column: str = "audio"
    text_column: str = "text"
    speaker_column: str = ""
    speaker_value: str = ""
    config: str = ""
    split: str = "train"
    trust_remote_code: bool = False


def default_hf_loader(hf_id: str, config: str, split: str, trust_remote_code: bool):  # pragma: no cover - needs `datasets` and the Hub
    """`load_dataset`; the audio column is cast to undecoded bytes/paths afterwards. datasets is pinned to 3.6.0 on
    purpose: 4.x decodes audio through torchcodec, which is broken on aarch64 + torch 2.10."""
    from datasets import load_dataset

    kwargs: dict = {"split": split}
    if trust_remote_code:
        kwargs["trust_remote_code"] = True
    return load_dataset(hf_id, config or None, **kwargs)


def cast_audio_undecoded(ds, audio_column: str):  # pragma: no cover - needs `datasets`
    from datasets import Audio

    return ds.cast_column(audio_column, Audio(decode=False))


def validate_hf_options(columns: list, features: dict, opts: HfOptions) -> HfOptions:
    """Check the column names against the dataset; raises DatasetError naming the columns that exist."""
    have = f"The dataset has columns: {', '.join(columns)}."
    if opts.audio_column not in columns:
        raise DatasetError(f"audio_column {opts.audio_column!r} is not a column. {have}")
    feature = features.get(opts.audio_column)
    if feature is not None and type(feature).__name__ != "Audio":
        raise DatasetError(f"column {opts.audio_column!r} is not an Audio column (it is {type(feature).__name__}). {have}")
    if opts.text_column not in columns:
        raise DatasetError(f"text_column {opts.text_column!r} is not a column. {have}")
    if opts.speaker_column and opts.speaker_column not in columns:
        raise DatasetError(f"speaker_column {opts.speaker_column!r} is not a column. {have}")
    if opts.speaker_value and not opts.speaker_column:
        raise DatasetError("speaker_value needs speaker_column (the column that holds the speaker of each row)")
    return opts


def hf_row_clip(row: dict, opts: HfOptions) -> tuple:
    text = row.get(opts.text_column)
    if text is None or not str(text).strip():
        raise DatasetError(f"row has an empty text in column {opts.text_column!r}")
    speaker = str(row.get(opts.speaker_column)) if opts.speaker_column and row.get(opts.speaker_column) is not None else ""
    return decode_audio_value(row.get(opts.audio_column)), str(text).strip(), speaker


# ───────────────────────────────── everything together ─────────────────────────────────


@dataclass
class DataBundle:
    train: TtsDataset
    eval: Optional[TtsDataset]  # rows of eval.jsonl when the dataset has any, else None
    source: str
    info: dict = field(default_factory=dict)


def _local_loader(base_dir: str) -> Callable[[dict], tuple]:
    def load(row: dict) -> tuple:
        path = resolve_audio_path(row["audio"], base_dir)
        return decode_audio_file(path), str(row["text"]).strip(), str(row.get("speaker") or "")

    return load


def filter_speaker(rows: list, speaker_value: str, key: str = "speaker") -> list:
    """The rows of one speaker (a local row's `speaker` key). Raises DatasetError when none matches, naming what exists."""
    if not speaker_value:
        return rows
    kept = [r for r in rows if str(r.get(key) or "") == speaker_value]
    if not kept:
        have = sorted({str(r.get(key) or "") for r in rows})[:10]
        raise DatasetError(f"No row has {key} {speaker_value!r} (speakers in the dataset: {have})")
    return kept


def build_datasets(
    spec: str,
    *,
    speaker_value: str = "",
    hf: Optional[HfOptions] = None,
    log: Callable[[str], None] = _noop_log,
    roots: Optional[list] = None,
    hf_loader: Optional[Callable[..., Any]] = None,
    min_rows: int = MIN_ROWS,
) -> DataBundle:
    """Resolve `spec` and return its train rows (and its eval rows, when it has an eval.jsonl)."""
    res = resolve_dataset(spec, log=log, roots=roots)
    if res.kind == "local":
        base = res.base_dir
        manifest = read_manifest(base)
        train_loaded = load_rows(res.train_file, base, min_rows=min_rows, label="train set")
        loader = _local_loader(base)
        rows = filter_speaker(train_loaded.rows, speaker_value)
        info = {
            "rows_total": train_loaded.report["total"],
            "rows_invalid_dropped": train_loaded.dropped,
            "speakers": sorted({str(r.get("speaker") or "") for r in train_loaded.rows})[:10],
        }
        if speaker_value:
            info["speaker_kept"] = speaker_value
            info["rows_of_speaker"] = len(rows)
        if manifest:
            info["manifest"] = {k: manifest.get(k) for k in ("purpose", "sampleRate", "rows", "evalRows", "totalSeconds")}
        ev = None
        if res.eval_file:
            ev_loaded = load_rows(res.eval_file, base, min_rows=1, label="eval set")
            ev_rows = filter_speaker(ev_loaded.rows, speaker_value) if speaker_value else ev_loaded.rows
            ev = TtsDataset(ev_rows, loader, "eval")
        return DataBundle(TtsDataset(rows, loader, "train"), ev, res.description, info)

    opts = hf or HfOptions()
    loader_fn = hf_loader or default_hf_loader
    hf_ds = loader_fn(res.hf_id, opts.config, opts.split, opts.trust_remote_code)
    if len(hf_ds) < 1:
        raise DatasetError(f"Hugging Face dataset {res.hf_id!r} split {opts.split!r} is empty")
    columns = list(hf_ds.column_names)
    opts = validate_hf_options(columns, dict(hf_ds.features) if hasattr(hf_ds, "features") else {}, opts)
    if hf_loader is None:  # pragma: no cover - needs `datasets`
        hf_ds = cast_audio_undecoded(hf_ds, opts.audio_column)
    indices = None
    if opts.speaker_value:
        col = hf_ds[opts.speaker_column]
        indices = [i for i, v in enumerate(col) if str(v) == opts.speaker_value]
        if not indices:
            raise DatasetError(f"No row has {opts.speaker_column} {opts.speaker_value!r} (first speakers: {sorted({str(v) for v in col})[:10]})")
    info = {"hf_columns": columns, "audio_column": opts.audio_column, "text_column": opts.text_column, "hf_config": opts.config}
    if opts.speaker_value:
        info["speaker_kept"] = opts.speaker_value
    loader = lambda row: hf_row_clip(row, opts)  # noqa: E731
    return DataBundle(TtsDataset(hf_ds, loader, "train", indices), None, res.description, info)
