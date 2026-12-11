#!/usr/bin/env python3
"""Build the fixed sentence lists for the text-to-speech evaluation (docs/RENCANA-TTS.md, stage T4).

    pip install huggingface_hub
    python scripts/speech/make_tts_eval_set.py --out ./tts-demo

Output (one JSON object per line, {"id", "text"}):

  fleurs-id-tts-100.jsonl   100 Indonesian sentences from the FLEURS `test` split: the standard list of a TTS eval run
  fleurs-id-tts-20.jsonl    the first 20 of the same selection: a quick check

Rules: 20 to 200 characters, no digits (a model that reads "2023" differently from the transcript would pollute the
word error rate of the recognition check), one row per distinct sentence, and nothing that also appears in the FLEURS
`train` or `dev` split (the demo voice dataset script prints its recording script from `train`, so the sentences a
person records are never the ones a voice is judged on). The raw (cased, punctuated) transcription is used, because
that is what a user types. Shuffled with --seed (0), so the list is the same on every machine.

--source-dir DIR reads DIR/data/id_id/{train,dev,test}.tsv instead of downloading (tests, offline use).
"""
from __future__ import annotations

import argparse
import json
import random
import sys
from pathlib import Path

REPO = "google/fleurs"
CONFIG = "id_id"
MIN_CHARS, MAX_CHARS = 20, 200


def read_tsv_bytes(split: str, source_dir: str | None) -> bytes:
    rel = f"data/{CONFIG}/{split}.tsv"
    if source_dir:
        return (Path(source_dir) / rel).read_bytes()
    from huggingface_hub import hf_hub_download

    return Path(hf_hub_download(REPO, rel, repo_type="dataset")).read_bytes()


def parse_rows(data: bytes) -> list[tuple[str, str]]:
    """FLEURS TSV (no header): id, file, raw transcription, ... -> [(id, raw transcription)]."""
    rows: list[tuple[str, str]] = []
    for n, line in enumerate(data.decode("utf-8").splitlines(), 1):
        if not line.strip():
            continue
        cols = line.split("\t")
        if len(cols) < 3:
            raise ValueError(f"line {n}: expected tab-separated columns, got {len(cols)}")
        rows.append((cols[0].strip(), cols[2].strip()))
    return rows


def key(text: str) -> str:
    return " ".join(text.lower().split())


def select(test_rows: list[tuple[str, str]], other_texts: set[str], n: int, seed: int) -> list[dict]:
    """Up to `n` sentences of the test split that qualify, shuffled by `seed`."""
    pool = [
        (i, t)
        for i, t in test_rows
        if MIN_CHARS <= len(t) <= MAX_CHARS and not any(c.isdigit() for c in t) and key(t) not in other_texts
    ]
    random.Random(seed).shuffle(pool)
    seen: set[str] = set()
    out: list[dict] = []
    for i, t in pool:
        k = key(t)
        if k in seen:
            continue
        seen.add(k)
        out.append({"id": f"fleurs-id-test-{i}-{len(out):03d}", "text": t})
        if len(out) == n:
            break
    if len(out) < n:
        print(f"warning: wanted {n} sentences, only {len(out)} qualify", file=sys.stderr)
    return out


def write_jsonl(path: Path, rows: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), encoding="utf-8")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--out", default="./tts-demo")
    ap.add_argument("--n", type=int, default=100)
    ap.add_argument("--n-small", type=int, default=20)
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--source-dir", help="read DIR/data/id_id/*.tsv instead of downloading (tests)")
    a = ap.parse_args(argv)
    if a.n_small > a.n:
        ap.error("--n-small cannot exceed --n")
    test = parse_rows(read_tsv_bytes("test", a.source_dir))
    other: set[str] = set()
    for split in ("train", "dev"):
        other |= {key(t) for _, t in parse_rows(read_tsv_bytes(split, a.source_dir))}
    rows = select(test, other, a.n, a.seed)
    if len(rows) < a.n:
        raise SystemExit(f"Only {len(rows)} FLEURS test sentences qualify, wanted {a.n}")
    out = Path(a.out)
    write_jsonl(out / f"fleurs-id-tts-{a.n}.jsonl", rows)
    write_jsonl(out / f"fleurs-id-tts-{a.n_small}.jsonl", rows[: a.n_small])
    print(json.dumps({"sentences": len(rows), "small": a.n_small, "out": str(out)}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
