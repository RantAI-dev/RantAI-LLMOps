#!/usr/bin/env python3
"""Build the demo text-to-speech training datasets: ONE Indonesian speaker, from INDspeech_NEWS_TTS (ATR, A-STAR).

    pip install soundfile soxr numpy
    python scripts/speech/make_tts_dataset.py --out ./tts-demo

Output (ZIPs follow docs/RENCANA-SPEECH.md section 2.2: train.jsonl + eval.jsonl + audio/*.wav, 24 kHz mono PCM16,
which is what a `tts` upload in the Datasets page produces):

  indspeech-tts-150.zip     --n-train clips for training (train.jsonl) + --n-holdout clips never trained on (eval.jsonl)
  indspeech-tts-smoke.zip   --n-smoke-train + --n-smoke-holdout clips taken from the same selection: a pipeline check
                            (max_steps 20). The upload and the trainer both need at least 20 rows, and the trainer
                            keeps at least 40 clips for training, so the smoke set has 48 rows, not 24.
  dataset-licence.txt       the licence and citation to keep with the data

Facts about the source, checked on 2026-12-11 (docs/RENCANA-TTS.md T2.0):
  * https://github.com/s-sakti/data_indsp_news_tts (the Hugging Face repo SEACrowd/indspeech_news_tts is only a
    loading SCRIPT that downloads from there; `datasets` 4.x refuses scripts, so this script reads GitHub directly).
  * ONE female speaker ("SPK00_F"), standard Indonesian, 2012 phonetically balanced news sentences, 16 kHz mono
    PCM16 WAV, in 21 ZIPs of 100 sentences (`speech/SPK00_<nn>00.zip`, 190 MB in total); transcripts in
    `text/orig_transcript` (`<id><TAB><text>`, cased, with punctuation and numbers).
  * Licence: CC BY-NC-SA 4.0 (non-commercial, share-alike, cite the papers). The data must not be re-shared in a
    public repository: the ZIPs made here are for your own training only.
  * Held-out clips come from the authors' own listening-test lists (lst/Orig_testset_MOS.lst and
    Orig_testset_SUS.lst, 60 sentences); the training clips are drawn from the other 1952, so a held-out sentence is
    never trained on. Texts that are equal after lower-casing are treated as the same sentence.

Selection: clips of 1.5 to 12 s whose text has 20 to 200 characters, shuffled with --seed, the first n that qualify.

    --print-script N   instead of building anything, print N Indonesian sentences (from FLEURS `train`, 50 to 120
                       characters, no digits) to read aloud and record yourself: the fallback when this dataset
                       cannot be used (one speaker, 80 to 150 clips, upload them through Datasets > Add > Speech).

Offline use (the tests): `--source-dir DIR` reads DIR/text/orig_transcript, DIR/lst/*.lst and DIR/speech/*.zip (the
layout of the GitHub repository) instead of downloading; for --print-script it reads DIR/data/id_id/train.tsv.
"""
from __future__ import annotations

import argparse
import io
import json
import os
import random
import sys
import urllib.request
import zipfile
from pathlib import Path

GITHUB_RAW = "https://github.com/s-sakti/data_indsp_news_tts/raw/main"
SPEAKER = "SPK00_F"
OUT_RATE = 24000
MIN_SEC, MAX_SEC = 1.5, 12.0
MIN_CHARS, MAX_CHARS = 20, 200
TEST_LISTS = ("Orig_testset_MOS.lst", "Orig_testset_SUS.lst")
LICENCE_NOTE = (
    "INDspeech_NEWS_TTS (INDspeech05), ATR Japan, A-STAR project. https://github.com/s-sakti/data_indsp_news_tts\n"
    "Licence: Creative Commons Attribution-NonCommercial-ShareAlike 4.0 (CC BY-NC-SA 4.0).\n"
    "Non-commercial use only; do not share these files in a public repository; cite:\n"
    "  Sakti, Maia, Sakai, Nakamura. Development of HMM-based Indonesian Speech Synthesis. Oriental COCOSDA 2008.\n"
    "  Sakti, Sakai, Isotani, Kawai, Nakamura. Quality and Intelligibility Assessment of Indonesian HMM-Based Speech\n"
    "  Synthesis System. MALINDO 2010.\n"
    "A model fine-tuned on this data inherits the non-commercial restriction (and so does facebook/mms-tts-ind, CC BY-NC 4.0).\n"
)


class Source:
    """The files of the GitHub repository, from the network or from a local mirror."""

    def __init__(self, source_dir: str | None):
        self.dir = Path(source_dir) if source_dir else None

    def read(self, rel: str) -> bytes:
        if self.dir is not None:
            return (self.dir / rel).read_bytes()
        url = f"{GITHUB_RAW}/{rel}"
        print(f"downloading {url}", file=sys.stderr)
        with urllib.request.urlopen(url, timeout=120) as res:  # noqa: S310 - fixed https URL
            return res.read()


def parse_transcripts(data: bytes) -> dict[str, str]:
    out: dict[str, str] = {}
    for n, line in enumerate(data.decode("utf-8").splitlines(), 1):
        if not line.strip():
            continue
        key, sep, text = line.partition("\t")
        if not sep or not key.strip():
            raise ValueError(f"orig_transcript line {n}: expected '<id><TAB><text>'")
        out[key.strip()] = text.strip()
    return out


def parse_list(data: bytes) -> list[str]:
    return [line.strip() for line in data.decode("utf-8").splitlines() if line.strip()]


def zip_name(clip_id: str) -> str:
    """`SPK00_F_1234` is in `SPK00_1200.zip` (the first two digits of the number, then 00)."""
    number = clip_id.rsplit("_", 1)[-1]
    return f"SPK00_{number[:2]}00"


def sentence_key(text: str) -> str:
    return " ".join(text.lower().split())


def read_wav(data: bytes):
    import numpy as np
    import soundfile as sf

    x, rate = sf.read(io.BytesIO(data), dtype="float32", always_2d=True)
    x = x.mean(axis=1) if x.shape[1] > 1 else x[:, 0]
    return np.ascontiguousarray(x, dtype="float32"), int(rate)


def to_pcm16_wav(samples, rate: int, out_rate: int = OUT_RATE) -> tuple[bytes, float]:
    """(WAV bytes at `out_rate`, seconds)."""
    import numpy as np
    import soundfile as sf

    if rate != out_rate:
        import soxr

        samples = soxr.resample(samples, rate, out_rate)
    buf = io.BytesIO()
    sf.write(buf, np.clip(samples, -1.0, 1.0), out_rate, format="WAV", subtype="PCM_16")
    return buf.getvalue(), len(samples) / out_rate


class ClipReader:
    """Reads clips out of the speech ZIPs, downloading each ZIP at most once."""

    def __init__(self, source: Source):
        self.source = source
        self._zips: dict[str, zipfile.ZipFile] = {}

    def wav(self, clip_id: str) -> bytes:
        group = zip_name(clip_id)
        if group not in self._zips:
            self._zips[group] = zipfile.ZipFile(io.BytesIO(self.source.read(f"speech/{group}.zip")))
        z = self._zips[group]
        for name in (f"{group}/{clip_id}.wav", f"{clip_id}.wav"):
            if name in z.namelist():
                return z.read(name)
        raise FileNotFoundError(f"{clip_id}.wav is not in {group}.zip")


def pick_clips(candidates: list[str], transcripts: dict[str, str], reader: ClipReader, n: int, exclude_keys: set[str]) -> list[dict]:
    """The first `n` of `candidates` (already shuffled) that qualify, as {id, text, wav, seconds}."""
    out: list[dict] = []
    seen = set(exclude_keys)
    for clip_id in candidates:
        if len(out) == n:
            break
        text = transcripts.get(clip_id, "")
        key = sentence_key(text)
        if not (MIN_CHARS <= len(text) <= MAX_CHARS) or key in seen:
            continue
        samples, rate = read_wav(reader.wav(clip_id))
        seconds = len(samples) / rate
        if not (MIN_SEC <= seconds <= MAX_SEC):
            continue
        wav, out_seconds = to_pcm16_wav(samples, rate)
        seen.add(key)
        out.append({"id": clip_id, "text": text, "wav": wav, "seconds": out_seconds})
    if len(out) < n:
        print(f"warning: wanted {n} clips, only {len(out)} qualify", file=sys.stderr)
    return out


def jsonl(rows: list[dict]) -> bytes:
    return ("\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n").encode("utf-8")


def entry(clip: dict) -> dict:
    return {"audio": f"audio/{clip['id']}.wav", "text": clip["text"], "speaker": SPEAKER, "language": "id"}


def write_zip(path: Path, train: list[dict], holdout: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".zip.part")
    with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED, compresslevel=1) as z:
        z.writestr("train.jsonl", jsonl([entry(c) for c in train]))
        z.writestr("eval.jsonl", jsonl([entry(c) for c in holdout]))
        for c in train + holdout:
            z.writestr(f"audio/{c['id']}.wav", c["wav"])
    tmp.replace(path)


def build(source: Source, out: Path, n_train: int, n_holdout: int, n_smoke_train: int, n_smoke_holdout: int, seed: int) -> dict:
    transcripts = parse_transcripts(source.read("text/orig_transcript"))
    everything = parse_list(source.read("lst/Orig_allset.lst"))
    tests: list[str] = []
    for name in TEST_LISTS:
        tests += parse_list(source.read(f"lst/{name}"))
    test_set = set(tests)
    reader = ClipReader(source)
    rng = random.Random(seed)

    hold_pool = sorted(test_set)
    rng.shuffle(hold_pool)
    holdout = pick_clips(hold_pool, transcripts, reader, n_holdout, set())
    hold_keys = {sentence_key(c["text"]) for c in holdout}
    test_keys = {sentence_key(transcripts.get(t, "")) for t in tests}

    train_pool = sorted(c for c in everything if c not in test_set)
    rng.shuffle(train_pool)
    train = pick_clips(train_pool, transcripts, reader, n_train, hold_keys | test_keys)
    if len(train) < n_train or len(holdout) < n_holdout:
        raise SystemExit(f"Not enough qualifying clips: {len(train)} train / {len(holdout)} held-out (wanted {n_train} / {n_holdout})")

    write_zip(out / f"indspeech-tts-{n_train}.zip", train, holdout)
    write_zip(out / "indspeech-tts-smoke.zip", train[:n_smoke_train], holdout[:n_smoke_holdout])
    (out / "dataset-licence.txt").write_text(LICENCE_NOTE, encoding="utf-8")
    summary = {
        "train": len(train),
        "holdout": len(holdout),
        "train_minutes": round(sum(c["seconds"] for c in train) / 60, 1),
        "holdout_minutes": round(sum(c["seconds"] for c in holdout) / 60, 1),
        "speaker": SPEAKER,
        "out": str(out),
    }
    print(json.dumps(summary))
    return summary


def print_script(source: Source, n: int, seed: int) -> list[str]:
    """`n` Indonesian sentences from FLEURS `train` to read aloud: 50-120 characters, no digits, distinct."""
    if source.dir is not None:
        data = source.read("data/id_id/train.tsv")
    else:
        from huggingface_hub import hf_hub_download

        data = Path(hf_hub_download("google/fleurs", "data/id_id/train.tsv", repo_type="dataset")).read_bytes()
    seen: set[str] = set()
    pool: list[str] = []
    for line in data.decode("utf-8").splitlines():
        cols = line.split("\t")
        if len(cols) < 3:
            continue
        text = cols[2].strip()
        if 50 <= len(text) <= 120 and not any(c.isdigit() for c in text) and text not in seen:
            seen.add(text)
            pool.append(text)
    random.Random(seed).shuffle(pool)
    chosen = pool[:n]
    for i, text in enumerate(chosen, 1):
        print(f"{i:3d}. {text}")
    return chosen


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--out", default="./tts-demo", help="output folder")
    ap.add_argument("--n-train", type=int, default=150)
    ap.add_argument("--n-holdout", type=int, default=20)
    ap.add_argument("--n-smoke-train", type=int, default=40)
    ap.add_argument("--n-smoke-holdout", type=int, default=8)
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--source-dir", help="a local mirror of the GitHub repository (tests, offline use)")
    ap.add_argument("--print-script", type=int, metavar="N", help="print N sentences to record yourself and exit")
    args = ap.parse_args(argv)
    source = Source(args.source_dir)
    if args.print_script:
        print_script(source, args.print_script, args.seed)
        return 0
    if args.n_smoke_train > args.n_train or args.n_smoke_holdout > args.n_holdout:
        ap.error("the smoke set is taken from the main one: --n-smoke-* cannot exceed --n-train / --n-holdout")
    build(source, Path(args.out), args.n_train, args.n_holdout, args.n_smoke_train, args.n_smoke_holdout, args.seed)
    return 0


if __name__ == "__main__":
    sys.exit(main())
