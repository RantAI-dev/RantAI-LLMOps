#!/usr/bin/env python3
"""Build the demo speech datasets (Indonesian ASR) from Google FLEURS.

    pip install huggingface_hub soundfile soxr numpy
    python scripts/speech/make_demo_dataset.py --out ./speech-demo

Output (all ZIPs follow docs/RENCANA-SPEECH.md section 2.2: JSONL + audio/*.wav, 16 kHz mono PCM16):

  fleurs-id-train.zip        --n-train rows from `train` (train.jsonl) + --n-eval rows from `dev` (eval.jsonl)
  fleurs-id-train-smoke.zip  --n-smoke rows from `train`: a quick pipeline check (max_steps 5)
  fleurs-id-test.zip         --n-test rows from `test` (test.jsonl): the gate, never trained on
  fleurs-id-test-mini.zip    the first --n-mini rows of the test selection: a small set for fast checks
  fleurs-id-broken.zip       --n-broken rows with three planted faults: one truncated WAV, one 45 s clip,
                             one row whose audio file is not in the ZIP (the upload must refuse it, > 2 %)

Facts about google/fleurs `data/id_id/` checked on 2026-12-09 (plan phase 0.6):
  * Raw files: {train,dev,test}.tsv and audio/{train,dev,test}.tar.gz (the dataset script is not used:
    `datasets` 4.x cannot run dataset scripts). Members are `<split>/<id>.wav`, 16 kHz mono float32 (not PCM16),
    so every clip is rewritten as PCM16 here.
  * TSV has no header, 7 tab-separated columns: id, file name, raw transcription (capitals and punctuation),
    transcription (normalised), characters (space separated letters), number of samples, gender.
  * Rows per split: train 2579, dev 350, test 687. The same sentence is read by several speakers
    (train 1461 distinct sentences, dev 147, test 328), and the three splits share NO sentence.
  * Download size: train.tar.gz 1.7 GB, dev 221 MB, test 452 MB.

Choices:
  * `text` is the raw transcription (what Whisper is trained to write), `language` is "id".
  * One row per distinct sentence within a split (so the 300 test rows are 300 different sentences and the
    interval of the comparison is not dominated by a few repeated ones). The pick is shuffled with --seed.
  * Clips must last 0.3 to 30 s (a Whisper window). FLEURS has a few longer ones: they are skipped.
  * Safety net: a row of train/eval/smoke is dropped when its audio id OR its sentence is in the test selection.
    FLEURS itself has no such overlap; the check is there in case the splits ever change.

Offline use (the tests): `--source-dir DIR` reads DIR/data/id_id/{train,dev,test}.tsv and
DIR/data/id_id/audio/{split}.tar.gz instead of downloading.
"""
from __future__ import annotations

import argparse
import io
import json
import os
import random
import struct
import sys
import tarfile
import zipfile
from dataclasses import dataclass
from pathlib import Path

REPO = "google/fleurs"
CONFIG = "id_id"
SAMPLE_RATE = 16000
MIN_SEC = 0.3
MAX_SEC = 30.0
LONG_CLIP_SEC = 45.0


@dataclass(frozen=True)
class Row:
    id: str
    file: str
    raw: str
    norm: str
    samples: int
    gender: str

    @property
    def stem(self) -> str:
        return os.path.splitext(self.file)[0]

    @property
    def seconds(self) -> float:
        return self.samples / SAMPLE_RATE


def parse_tsv(path: str | os.PathLike) -> list[Row]:
    """FLEURS TSV (no header): id, file, raw transcription, transcription, chars, num_samples, gender."""
    rows: list[Row] = []
    with open(path, encoding="utf-8") as fh:
        for n, line in enumerate(fh, 1):
            line = line.rstrip("\r\n")
            if not line:
                continue
            cols = line.split("\t")
            if len(cols) < 7:
                raise ValueError(f"{path}:{n}: expected 7 tab-separated columns, got {len(cols)}")
            try:
                samples = int(cols[5])
            except ValueError as e:
                raise ValueError(f"{path}:{n}: column 6 (number of samples) is not an integer: {cols[5]!r}") from e
            rows.append(Row(cols[0], cols[1], cols[2].strip(), cols[3].strip(), samples, cols[6].strip()))
    return rows


def select_rows(
    rows: list[Row],
    n: int,
    seed: int,
    exclude_files: set[str] = frozenset(),  # type: ignore[assignment]
    exclude_texts: set[str] = frozenset(),  # type: ignore[assignment]
) -> list[Row]:
    """Deterministic pick of up to `n` rows: 0.3-30 s, one per distinct sentence, shuffled by `seed`."""
    pool = [r for r in rows if MIN_SEC <= r.seconds <= MAX_SEC and r.raw and r.file not in exclude_files and r.raw not in exclude_texts]
    random.Random(seed).shuffle(pool)
    seen: set[str] = set()
    out: list[Row] = []
    for r in pool:
        if r.raw in seen:
            continue
        seen.add(r.raw)
        out.append(r)
        if len(out) == n:
            break
    if len(out) < n:
        print(f"warning: wanted {n} rows, only {len(out)} usable", file=sys.stderr)
    return out


def read_tar_clips(tar_path: str | os.PathLike, wanted: set[str]) -> dict[str, bytes]:
    """One streaming pass over a .tar.gz; returns {file name: bytes} for the wanted names (matched on the base name)."""
    found: dict[str, bytes] = {}
    with tarfile.open(tar_path, "r|gz") as tar:
        for m in tar:
            if not m.isfile():
                continue
            base = os.path.basename(m.name)
            if base in wanted and base not in found:
                f = tar.extractfile(m)
                if f is not None:
                    found[base] = f.read()
                if len(found) == len(wanted):
                    break
    missing = wanted - set(found)
    if missing:
        raise FileNotFoundError(f"{len(missing)} clip(s) not in {tar_path}, e.g. {sorted(missing)[:3]}")
    return found


def to_samples16k(data: bytes):
    """Decode any WAV soundfile reads (FLEURS is float32) to mono float32 at 16 kHz."""
    import numpy as np
    import soundfile as sf

    x, rate = sf.read(io.BytesIO(data), dtype="float32", always_2d=True)
    x = x.mean(axis=1) if x.shape[1] > 1 else x[:, 0]
    if rate != SAMPLE_RATE:
        import soxr

        x = soxr.resample(x, rate, SAMPLE_RATE)
    return np.clip(x, -1.0, 1.0).astype("float32")


def wav_from_pcm(pcm: bytes) -> bytes:
    """Little-endian 16-bit mono PCM bytes to a 16 kHz WAV."""
    header = (
        b"RIFF" + struct.pack("<I", 36 + len(pcm)) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 1, SAMPLE_RATE, SAMPLE_RATE * 2, 2, 16)
        + b"data" + struct.pack("<I", len(pcm))
    )
    return header + pcm


def wav_pcm16(samples) -> bytes:
    """Mono float samples to a 16 kHz PCM16 WAV."""
    import numpy as np

    return wav_from_pcm((np.clip(samples, -1.0, 1.0) * 32767.0).round().astype("<i2").tobytes())


def normalize_clip(data: bytes) -> tuple[bytes, float]:
    """(16 kHz mono PCM16 WAV bytes, seconds). Always rewritten, so float32 and stereo sources end up the same."""
    x = to_samples16k(data)
    return wav_pcm16(x), len(x) / SAMPLE_RATE


def jsonl(rows: list[dict]) -> bytes:
    return ("\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n").encode("utf-8")


def entry(row: Row, relpath: str) -> dict:
    return {"audio": relpath, "text": row.raw, "language": "id"}


def write_zip(path: Path, jsonl_files: dict[str, bytes], audio: dict[str, bytes]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".zip.part")
    with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED, compresslevel=1) as z:
        for name, data in jsonl_files.items():
            z.writestr(name, data)
        for rel, data in audio.items():
            z.writestr(rel, data)
    tmp.replace(path)


def build_set(rows: list[Row], clips: dict[str, bytes]) -> tuple[list[dict], dict[str, bytes]]:
    """JSONL entries and {audio/<stem>.wav: wav bytes} for the rows, in order."""
    entries: list[dict] = []
    audio: dict[str, bytes] = {}
    for r in rows:
        rel = f"audio/{r.stem}.wav"
        wav, _ = normalize_clip(clips[r.file])
        audio[rel] = wav
        entries.append(entry(r, rel))
    return entries, audio


def build_broken(entries: list[dict], audio: dict[str, bytes], texts: list[str], n: int) -> tuple[list[dict], dict[str, bytes]]:
    """`n` rows: n-3 good ones, one truncated WAV, one 45 s clip, one row with no audio file."""
    if len(entries) < n - 3 or n < 6:
        raise ValueError(f"need at least {max(n - 3, 3)} good rows and n >= 6 for the broken set")
    good = entries[: n - 3]
    out_audio = {e["audio"]: audio[e["audio"]] for e in good}
    out = list(good)

    # 1) truncated: the header still claims the whole data chunk, but half of it is gone.
    src = audio[entries[0]["audio"]]
    out_audio["audio/broken-truncated.wav"] = src[: 44 + (len(src) - 44) // 2]
    out.append({"audio": "audio/broken-truncated.wav", "text": "Klip ini terpotong.", "language": "id"})

    # 2) 45 s: real clips glued together and cut at exactly 45 s.
    need = int(LONG_CLIP_SEC * SAMPLE_RATE)
    pcm = b""
    used: list[str] = []
    i = 0
    while len(pcm) < need * 2:
        e = entries[i % len(entries)]
        pcm += audio[e["audio"]][44:]
        used.append(texts[i % len(texts)])
        i += 1
    pcm = pcm[: need * 2]
    out_audio["audio/broken-long-45s.wav"] = wav_from_pcm(pcm)
    out.append({"audio": "audio/broken-long-45s.wav", "text": " ".join(used), "language": "id"})

    # 3) a row whose audio is not in the ZIP.
    out.append({"audio": "audio/broken-not-in-zip.wav", "text": "Berkas audio ini tidak ada.", "language": "id"})
    return out, out_audio


def fetch(name: str, source_dir: str | None, cache_dir: str | None) -> str:
    if source_dir:
        p = Path(source_dir) / name
        if not p.is_file():
            raise FileNotFoundError(p)
        return str(p)
    from huggingface_hub import hf_hub_download

    return hf_hub_download(REPO, name, repo_type="dataset", cache_dir=cache_dir)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--out", default="./speech-demo")
    ap.add_argument("--n-train", type=int, default=1000)
    ap.add_argument("--n-eval", type=int, default=100)
    ap.add_argument("--n-test", type=int, default=300)
    ap.add_argument("--n-mini", type=int, default=50)
    ap.add_argument("--n-smoke", type=int, default=40)
    ap.add_argument("--n-broken", type=int, default=25)
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--source-dir", help="read the FLEURS files from DIR/data/id_id/... instead of downloading (tests)")
    ap.add_argument("--cache-dir", help="Hugging Face cache directory for the downloads")
    a = ap.parse_args(argv)
    out = Path(a.out)
    base = f"data/{CONFIG}"

    def tsv(split: str) -> list[Row]:
        return parse_tsv(fetch(f"{base}/{split}.tsv", a.source_dir, a.cache_dir))

    def tar(split: str) -> str:
        return fetch(f"{base}/audio/{split}.tar.gz", a.source_dir, a.cache_dir)

    all_test = tsv("test")
    test_rows = select_rows(all_test, a.n_test, a.seed)
    test_files = {r.file for r in test_rows}
    test_texts = {r.raw for r in test_rows}
    # FLEURS gives the splits different sentences, but never rely on it: keep out anything of the test split.
    ex_files = {r.file for r in all_test}
    ex_texts = {r.raw for r in all_test}
    train_rows = select_rows(tsv("train"), a.n_train, a.seed, ex_files, ex_texts)
    eval_rows = select_rows(tsv("dev"), a.n_eval, a.seed, ex_files | {r.file for r in train_rows}, ex_texts | {r.raw for r in train_rows})
    assert not ({r.file for r in train_rows + eval_rows} & test_files)
    assert not ({r.raw for r in train_rows + eval_rows} & test_texts)

    print(f"reading test clips ({len(test_rows)}) ...", flush=True)
    test_entries, test_audio = build_set(test_rows, read_tar_clips(tar("test"), {r.file for r in test_rows}))
    write_zip(out / "fleurs-id-test.zip", {"test.jsonl": jsonl(test_entries)}, test_audio)
    mini = test_entries[: a.n_mini]
    write_zip(out / "fleurs-id-test-mini.zip", {"test.jsonl": jsonl(mini)}, {e["audio"]: test_audio[e["audio"]] for e in mini})

    print(f"reading dev clips ({len(eval_rows)}) ...", flush=True)
    eval_entries, eval_audio = build_set(eval_rows, read_tar_clips(tar("dev"), {r.file for r in eval_rows}))

    print(f"reading train clips ({len(train_rows)}) ...", flush=True)
    train_entries, train_audio = build_set(train_rows, read_tar_clips(tar("train"), {r.file for r in train_rows}))
    write_zip(out / "fleurs-id-train.zip", {"train.jsonl": jsonl(train_entries), "eval.jsonl": jsonl(eval_entries)}, {**train_audio, **eval_audio})
    smoke = train_entries[: a.n_smoke]
    write_zip(out / "fleurs-id-train-smoke.zip", {"train.jsonl": jsonl(smoke)}, {e["audio"]: train_audio[e["audio"]] for e in smoke})

    broken_entries, broken_audio = build_broken(train_entries, train_audio, [r.raw for r in train_rows], a.n_broken)
    write_zip(out / "fleurs-id-broken.zip", {"train.jsonl": jsonl(broken_entries)}, broken_audio)

    for p in sorted(out.glob("fleurs-id-*.zip")):
        print(f"{p.name:32s} {p.stat().st_size / 1e6:8.1f} MB")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
