"""Dataset loading for the Whisper ASR trainer. Deliberately free of torch / transformers / datasets imports at
module level (numpy, soundfile, soxr, s3fs and `datasets` are imported inside the functions that need them), so
everything here is unit-tested on a CPU box without the training stack (test_asr_data.py).

What it does, in the order train.py uses it:

  resolve_dataset(spec)      -> WHERE the data is: a local folder (a UI upload lands in the Transformer Lab
                                workspace), an s3://bucket/prefix/ pulled recursively with its audio/, or a
                                Hugging Face dataset id.
  load_rows(path, ...)       -> JSONL rows, validated with speech_schema (the same rules the upload applied). More
                                invalid rows than the schema tolerates is an error, never silently skipped.
  decode_audio_file(path)    -> mono float32 samples at 16 kHz. soundfile reads the file (wav / flac / ogg /
                                mp3 with libsndfile >= 1.1); soxr resamples. NOT torchaudio / torchcodec / librosa:
                                the audio stack that breaks on aarch64 (docs/RENCANA-SPEECH.md, D4).
  AsrDataset                 -> a map-style dataset whose __getitem__ decodes ONE clip and builds its log-mel
                                features and label ids. Nothing is decoded up front: 3000 clips never sit in memory.
  build_datasets(spec, ...)  -> all of the above, plus the train / eval split (eval.jsonl, else the Hugging Face
                                eval split, else a seeded 10 % hold-out when there are at least 20 rows).

Failure policy: a missing clip, a malformed row, an unreadable file raises DatasetError naming the row (or, for
the length pass, is dropped and counted by asr_train_utils.filter_by_limits, which stops above 2 %).
"""

from __future__ import annotations

import glob
import io
import json
import os
import random
import re
from dataclasses import dataclass, field
from typing import Any, Callable, Optional

from speech_schema import MAX_INVALID_RATIO, MIN_ROWS, dataset_problem, normalize_audio_path, validate_row, validate_rows

SAMPLE_RATE = 16000
SPLIT_SEED = 3407
HOLDOUT_FRACTION = 0.1
HOLDOUT_MIN_ROWS = 20  # fewer rows than this and everything trains (no eval set)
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
    ancestor, then the conventional /root location (same search as unsloth-vision-train)."""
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


def default_s3_fs():  # pragma: no cover - needs s3fs and a bucket
    try:
        import s3fs
    except ImportError as e:
        raise DatasetError("An s3:// dataset needs the `s3fs` package: add it to the trainer setup.") from e
    endpoint = os.getenv("S3_ENDPOINT_URL") or os.getenv("AWS_ENDPOINT_URL")
    return s3fs.S3FileSystem(client_kwargs={"endpoint_url": endpoint} if endpoint else {})


def pull_s3_prefix(fs, prefix: str, dest_dir: str, log: Callable[[str], None] = _noop_log) -> int:
    """Copy EVERY object under `s3://bucket/prefix/` into `dest_dir`, keeping the relative layout (so the rows'
    `audio/x.wav` resolves). Returns the number of files. Refuses a key that would land outside `dest_dir`."""
    if not prefix.endswith("/"):
        prefix += "/"
    root = prefix[len("s3://"):]
    keys = [k for k in fs.find(root) if not k.endswith("/")]
    if not keys:
        raise DatasetError(f"No objects found under {prefix}")
    dest_root = os.path.realpath(dest_dir)
    dests: list = []
    for k in keys:
        rel = k[len(root):] if k.startswith(root) else os.path.basename(k)
        parts = [p for p in rel.split("/") if p not in ("", ".")]
        if not parts or ".." in parts:
            raise DatasetError(f"Refusing S3 key with an unsafe relative path: {k!r}")
        dest = os.path.join(dest_root, *parts)
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        dests.append(dest)
    log(f"Pulling {len(keys)} object(s) from {prefix} -> {dest_root}")
    fs.get(keys, dests)  # fsspec batches a list pair concurrently
    return len(keys)


def resolve_dataset(
    spec: str,
    *,
    workdir: Optional[str] = None,
    log: Callable[[str], None] = _noop_log,
    s3_fs_factory: Callable[[], Any] = None,
    roots: Optional[list] = None,
) -> ResolvedDataset:
    """Find the dataset named by `spec`:

      - `s3://bucket/prefix/`      pulled recursively (train.jsonl, eval.jsonl AND audio/). An s3://.../x.jsonl file
                                   means the folder that holds it.
      - a directory                train.jsonl / *_train.jsonl (+ eval) with audio/ next to them
      - a *.jsonl file             its folder is the audio root
      - a bare workspace name      a dataset uploaded through the UI (Transformer Lab `datasets/<name>`)
      - owner/name                 a Hugging Face dataset id (needs an Audio column; see HfOptions)
    """
    spec = (spec or "").strip()
    if not spec:
        raise DatasetError("No dataset given.")
    workdir = os.path.abspath(workdir or "_dataset")

    if spec.startswith("s3://"):
        prefix = spec
        if prefix.lower().endswith(".jsonl"):
            prefix = prefix.rsplit("/", 1)[0] + "/"
        if not prefix.endswith("/"):
            prefix += "/"
        fs = (s3_fs_factory or default_s3_fs)()
        os.makedirs(workdir, exist_ok=True)
        pull_s3_prefix(fs, prefix, workdir, log)
        endpoint = os.getenv("S3_ENDPOINT_URL") or os.getenv("AWS_ENDPOINT_URL") or "default endpoint"
        log(f"Dataset source: S3 ({endpoint}) {prefix}")
        resolved = _local_dir_dataset(workdir, lambda _m: None)
        resolved.description = f"S3 {prefix}"
        return resolved

    if spec.startswith("http://") or spec.startswith("https://"):
        raise DatasetError(
            "An http(s) URL cannot carry the audio of a speech dataset. Put the dataset in S3 "
            "(s3://bucket/prefix/ with train.jsonl and audio/) or upload it through the Datasets page."
        )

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
        log(f"No uploaded dataset matched {spec!r}; searched {searched}")

    if _HF_ID_RE.match(spec) or "/" not in spec:
        log(f"Dataset source: Hugging Face Hub ({spec})")
        return ResolvedDataset("hf", f"Hugging Face {spec}", hf_id=spec)

    raise DatasetError(f"Dataset {spec!r} was not found (not a folder, an s3:// prefix, an upload or a Hugging Face id).")


def read_manifest(base_dir: str) -> Optional[dict]:
    """The `speech.json` the upload writes at the dataset root, or None. A dataset prepared for text to speech
    (24 kHz, purpose "tts") is refused: it was not meant for this trainer."""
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
    if manifest.get("purpose") == "tts":
        raise DatasetError("This dataset was prepared for text to speech (purpose tts); a speech-recognition dataset is needed.")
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
    """PCM16 WAV with the standard library (used when soundfile is not installed, i.e. in the CPU tests).
    Returns (samples float32 (n, channels), rate)."""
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
    if sf is not None:
        src = io.BytesIO(source) if isinstance(source, (bytes, bytearray)) else source
        data, rate = sf.read(src, dtype="float32", always_2d=True)
        return data, int(rate)
    src = io.BytesIO(source) if isinstance(source, (bytes, bytearray)) else source
    return _read_wav_stdlib(src)


def to_mono_16k(data, rate: int):
    """Mono float32 samples at 16 kHz from (frames, channels) or (frames,) samples at `rate`."""
    import numpy as np

    x = np.asarray(data, dtype="float32")
    if x.ndim == 2:
        x = x.mean(axis=1) if x.shape[1] > 1 else x[:, 0]
    if int(rate) != SAMPLE_RATE:
        try:
            import soxr

            x = soxr.resample(x, int(rate), SAMPLE_RATE)
        except ImportError:  # last resort: linear interpolation (no low-pass filter)
            n = max(1, int(round(len(x) * SAMPLE_RATE / rate)))
            x = np.interp(np.linspace(0, len(x) - 1, n), np.arange(len(x)), x)
    return np.ascontiguousarray(x, dtype="float32")


def decode_audio_file(path_or_bytes) -> Any:
    """One clip as mono float32 at 16 kHz."""
    data, rate = read_audio(path_or_bytes)
    return to_mono_16k(data, rate)


def decode_audio_value(value) -> Any:
    """An audio cell of a Hugging Face row: the decoded `{"array", "sampling_rate"}` dict (datasets 3.x), or an
    undecoded `{"bytes", "path"}` one. Mono float32 at 16 kHz."""
    if isinstance(value, dict):
        if value.get("array") is not None:
            return to_mono_16k(value["array"], int(value.get("sampling_rate") or SAMPLE_RATE))
        if value.get("bytes"):
            return decode_audio_file(value["bytes"])
        if value.get("path"):
            return decode_audio_file(value["path"])
    raise ValueError("audio cell has neither samples nor bytes nor a path")


# ───────────────────────────────────── datasets ─────────────────────────────────────


class AsrDataset:
    """Map-style dataset. `loader(row)` returns `(samples, text)` for one raw row (samples: mono float32 at 16 kHz).

    `ds[i]` is `{"input_features": log-mel (n_mels, 3000) float32, "labels": [token ids]}`; it needs a Whisper
    `processor` (attach it with `with_processor`). `ds.clip(i)` is the decoded `(samples, text)` pair, which is what
    the WER evaluation and the length pass use. A failure names the row, so "train row 1873: ... not found" is what
    the log shows, not a bare traceback from inside a DataLoader worker."""

    def __init__(self, rows, loader: Callable[[Any], tuple], name: str = "train", indices: Optional[list] = None, processor=None):
        self._rows = rows
        self._loader = loader
        self.name = name
        self._indices = list(indices) if indices is not None else None
        self.processor = processor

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
            samples, text = self._loader(self._rows[j])
        except DatasetError:
            raise
        except Exception as e:  # noqa: BLE001
            raise DatasetError(f"{self.name} row {j}: {type(e).__name__}: {e}") from e
        return samples, text

    def with_processor(self, processor) -> "AsrDataset":
        self.processor = processor
        return self

    def __getitem__(self, i: int) -> dict:
        if self.processor is None:
            raise DatasetError("AsrDataset needs a processor (with_processor) to build features")
        samples, text = self.clip(i)
        features = self.processor.feature_extractor(samples, sampling_rate=SAMPLE_RATE).input_features[0]
        labels = self.processor.tokenizer(text).input_ids
        return {"input_features": features, "labels": list(labels)}

    def __iter__(self):
        for i in range(len(self)):
            yield self[i]

    def subset(self, indices, name: Optional[str] = None) -> "AsrDataset":
        base = [self._raw_index(i) for i in indices]
        return AsrDataset(self._rows, self._loader, name or self.name, base, self.processor)

    def measure(self, tokenizer, log: Callable[[str], None] = _noop_log) -> tuple:
        """(durations_seconds, label_token_counts, unreadable_indices) over every row. A clip that cannot be decoded
        gets duration inf (so the limits pass drops it) and its index is returned, with the first reason logged."""
        durations: list = []
        lengths: list = []
        unreadable: list = []
        for i in range(len(self)):
            try:
                samples, text = self.clip(i)
            except DatasetError as e:
                if not unreadable:
                    log(f"⚠️  unreadable clip: {e}")
                unreadable.append(i)
                durations.append(float("inf"))
                lengths.append(0)
                continue
            durations.append(len(samples) / SAMPLE_RATE)
            lengths.append(len(tokenizer(text).input_ids))
        return durations, lengths, unreadable


def split_indices(n: int, *, seed: int = SPLIT_SEED, fraction: float = HOLDOUT_FRACTION, min_rows: int = HOLDOUT_MIN_ROWS):
    """(train_idx, eval_idx): a seeded hold-out of `fraction` of the rows when there are at least `min_rows`, else
    everything trains and eval is empty. Same rule as vlm_data.split_indices."""
    if n < min_rows:
        return list(range(n)), []
    n_eval = max(1, int(round(n * fraction)))
    order = list(range(n))
    random.Random(seed).shuffle(order)
    return sorted(order[n_eval:]), sorted(order[:n_eval])


# ───────────────────────────── Hugging Face datasets ─────────────────────────────


@dataclass
class HfOptions:
    """Which columns of a Hugging Face dataset hold what. FLEURS: audio_column "audio", text_column
    "raw_transcription" (cased, with punctuation; "transcription" is the lower-cased one), config "id_id"."""

    audio_column: str = "audio"
    text_column: str = "text"
    config: str = ""
    split: str = "train"
    eval_split: str = ""
    trust_remote_code: bool = False


def default_hf_loader(hf_id: str, config: str, split: str, trust_remote_code: bool):  # pragma: no cover - needs `datasets` and the Hub
    """`load_dataset`; the audio column is cast to undecoded bytes/paths afterwards (see cast_audio_16k). datasets is pinned to 3.6.0 on purpose: 4.x decodes
    audio through torchcodec, which is broken on aarch64 + torch 2.10."""
    from datasets import load_dataset

    kwargs: dict = {"split": split}
    if trust_remote_code:
        kwargs["trust_remote_code"] = True
    return load_dataset(hf_id, config or None, **kwargs)


def cast_audio_16k(ds, audio_column: str):  # pragma: no cover - needs `datasets`
    """Keep the audio column UNDECODED (`{"bytes", "path"}`): datasets 3.x decodes through librosa, which is not
    installed (and must not be), and its error was swallowed as "unreadable clip" for every row. `decode_audio_value`
    decodes with soundfile and resamples with soxr instead."""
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
    return opts


def hf_row_clip(row: dict, opts: HfOptions) -> tuple:
    """(samples, text) of one Hugging Face row. The audio is decoded here, per access."""
    text = row.get(opts.text_column)
    if text is None or not str(text).strip():
        raise DatasetError(f"row has an empty text in column {opts.text_column!r}")
    return decode_audio_value(row.get(opts.audio_column)), str(text).strip()


# ───────────────────────────────── everything together ─────────────────────────────────


@dataclass
class DataBundle:
    train: AsrDataset
    eval: Optional[AsrDataset]
    source: str
    eval_source: str  # "eval.jsonl" | "<split> split" | "10% hold-out" | "none"
    n_train: int
    n_eval: int
    info: dict = field(default_factory=dict)

    def with_processor(self, processor) -> "DataBundle":
        self.train.with_processor(processor)
        if self.eval is not None:
            self.eval.with_processor(processor)
        return self


def _local_loader(base_dir: str) -> Callable[[dict], tuple]:
    def load(row: dict) -> tuple:
        path = resolve_audio_path(row["audio"], base_dir)
        return decode_audio_file(path), str(row["text"]).strip()

    return load


def _build_datasets_full(
    spec: str,
    *,
    hf: Optional[HfOptions] = None,
    workdir: Optional[str] = None,
    log: Callable[[str], None] = _noop_log,
    s3_fs_factory: Callable[[], Any] = None,
    roots: Optional[list] = None,
    hf_loader: Optional[Callable[..., Any]] = None,
    min_rows: int = MIN_ROWS,
) -> DataBundle:
    """Resolve `spec` and return the train (and eval) datasets. See the module docstring for the split rule."""
    res = resolve_dataset(spec, workdir=workdir, log=log, s3_fs_factory=s3_fs_factory, roots=roots)

    if res.kind == "local":
        base = res.base_dir
        manifest = read_manifest(base)
        train_loaded = load_rows(res.train_file, base, min_rows=min_rows, label="train set")
        loader = _local_loader(base)
        train = AsrDataset(train_loaded.rows, loader, "train")
        info = {
            "rows_total": train_loaded.report["total"],
            "rows_invalid_dropped": train_loaded.dropped,
            "clips_referenced": len(train_loaded.report["referenced"]),
        }
        if manifest:
            info["manifest"] = {k: manifest.get(k) for k in ("purpose", "sampleRate", "rows", "evalRows", "totalSeconds")}
        if res.eval_file:
            ev_loaded = load_rows(res.eval_file, base, min_rows=1, label="eval set")
            ev = AsrDataset(ev_loaded.rows, loader, "eval")
            return DataBundle(train, ev, res.description, "eval.jsonl", len(train), len(ev), info)
        t_idx, e_idx = split_indices(len(train))
        if e_idx:
            return DataBundle(train.subset(t_idx), train.subset(e_idx, "eval"), res.description, "10% hold-out", len(t_idx), len(e_idx), info)
        return DataBundle(train, None, res.description, "none", len(train), 0, info)

    # Hugging Face dataset with an Audio column
    opts = hf or HfOptions()
    loader_fn = hf_loader or default_hf_loader
    train_hf = loader_fn(res.hf_id, opts.config, opts.split, opts.trust_remote_code)
    if len(train_hf) < 1:
        raise DatasetError(f"Hugging Face dataset {res.hf_id!r} split {opts.split!r} is empty")
    columns = list(train_hf.column_names)
    opts = validate_hf_options(columns, dict(train_hf.features) if hasattr(train_hf, "features") else {}, opts)
    if hf_loader is None:  # pragma: no cover - needs `datasets`
        train_hf = cast_audio_16k(train_hf, opts.audio_column)
    row_loader = lambda row: hf_row_clip(row, opts)  # noqa: E731
    train = AsrDataset(train_hf, row_loader, "train")
    info = {"hf_columns": columns, "audio_column": opts.audio_column, "text_column": opts.text_column, "hf_config": opts.config}
    if opts.eval_split:
        ev_hf = loader_fn(res.hf_id, opts.config, opts.eval_split, opts.trust_remote_code)
        if hf_loader is None:  # pragma: no cover
            ev_hf = cast_audio_16k(ev_hf, opts.audio_column)
        if len(ev_hf) < 1:
            raise DatasetError(f"Hugging Face dataset {res.hf_id!r} split {opts.eval_split!r} is empty")
        ev = AsrDataset(ev_hf, row_loader, "eval")
        return DataBundle(train, ev, res.description, f"{opts.eval_split} split", len(train), len(ev), info)
    t_idx, e_idx = split_indices(len(train))
    if e_idx:
        return DataBundle(train.subset(t_idx), train.subset(e_idx, "eval"), res.description, "10% hold-out", len(t_idx), len(e_idx), info)
    return DataBundle(train, None, res.description, "none", len(train), 0, info)


def cap_bundle(bundle: DataBundle, *, max_train_rows: int = 0, max_eval_rows: int = 0, seed: int = SPLIT_SEED) -> DataBundle:
    """Limit how many rows train and eval use (0 = no limit). The rows are a seeded random sample, so the same
    parameters give the same rows. The hold-out was already taken from ALL rows, so capping the train set can never
    bring an eval row into it."""
    train, ev = bundle.train, bundle.eval
    info = dict(bundle.info)
    if max_train_rows and len(train) > max_train_rows:
        info["train_rows_available"] = len(train)
        train = train.subset(sorted(random.Random(seed).sample(range(len(train)), max_train_rows)))
    if ev is not None and max_eval_rows and len(ev) > max_eval_rows:
        info["eval_rows_available"] = len(ev)
        ev = ev.subset(sorted(random.Random(seed + 1).sample(range(len(ev)), max_eval_rows)), "eval")
    if train is bundle.train and ev is bundle.eval:
        return bundle
    return DataBundle(train, ev, bundle.source, bundle.eval_source, len(train), len(ev) if ev is not None else 0, info)


def build_datasets(spec: str, *, max_train_rows: int = 0, max_eval_rows: int = 0, **kwargs) -> DataBundle:
    """Resolve `spec` and return the train (and eval) datasets, optionally capped (see `cap_bundle`). The other
    keyword arguments are those of `_build_datasets_full`."""
    return cap_bundle(_build_datasets_full(spec, **kwargs), max_train_rows=max_train_rows, max_eval_rows=max_eval_rows)
