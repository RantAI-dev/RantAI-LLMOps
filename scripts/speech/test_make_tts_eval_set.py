"""Offline tests for make_tts_eval_set.py: a fake FLEURS tree (TSV files only), no internet."""
from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import make_tts_eval_set as m  # noqa: E402


def make_fleurs(root: Path) -> dict[str, list[str]]:
    base = root / "data" / "id_id"
    base.mkdir(parents=True)
    texts: dict[str, list[str]] = {}
    for split, n in (("train", 30), ("dev", 10), ("test", 160)):
        rows = []
        texts[split] = []
        for i in range(n):
            if split == "test" and i % 10 == 0:
                text = f"Pada tahun 20{i:02d} ada kejadian nomor {i} di kota."  # digits: must be dropped
            elif split == "test" and i % 10 == 1:
                text = "Pendek."  # under 20 characters
            elif split == "test" and i == 5:
                text = texts["train"][0]  # also in train: must be dropped (matched ignoring case and spacing)
                text = text.upper()
            elif split == "test" and i == 6:
                text = texts["test"][2]  # a repeat inside test: kept once
            else:
                text = f"Kalimat {split} ke {chr(97 + i // 26)}{chr(97 + i % 26)}, dengan Tanda Baca yang cukup panjang."
            texts[split].append(text)
            rows.append("\t".join([str(1000 + i), f"{split}{i:03d}.wav", text, text.lower(), "k a l", "16000", "MALE"]))
        (base / f"{split}.tsv").write_text("\n".join(rows) + "\n", encoding="utf-8")
    return texts


def read(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]


def test_eval_set_has_no_digits_and_no_train_overlap(tmp_path):
    texts = make_fleurs(tmp_path / "fleurs")
    out = tmp_path / "out"
    assert m.main(["--out", str(out), "--source-dir", str(tmp_path / "fleurs")]) == 0
    big = read(out / "fleurs-id-tts-100.jsonl")
    small = read(out / "fleurs-id-tts-20.jsonl")
    assert len(big) == 100 and len(small) == 20
    assert small == big[:20]
    assert all(set(r) == {"id", "text"} for r in big)
    assert len({r["id"] for r in big}) == 100
    assert len({m.key(r["text"]) for r in big}) == 100
    other = {m.key(t) for t in texts["train"] + texts["dev"]}
    for r in big:
        assert not any(c.isdigit() for c in r["text"]), r
        assert m.MIN_CHARS <= len(r["text"]) <= m.MAX_CHARS, r
        assert m.key(r["text"]) not in other, r
        assert r["text"] in texts["test"]


def test_the_list_is_the_same_on_every_run_and_changes_with_the_seed(tmp_path):
    make_fleurs(tmp_path / "fleurs")
    for name, seed in (("a", "0"), ("b", "0"), ("c", "1")):
        m.main(["--out", str(tmp_path / name), "--source-dir", str(tmp_path / "fleurs"), "--seed", seed])
    first = (tmp_path / "a" / "fleurs-id-tts-100.jsonl").read_text(encoding="utf-8")
    assert first == (tmp_path / "b" / "fleurs-id-tts-100.jsonl").read_text(encoding="utf-8")
    assert first != (tmp_path / "c" / "fleurs-id-tts-100.jsonl").read_text(encoding="utf-8")


def test_too_few_qualifying_sentences_is_an_error(tmp_path):
    make_fleurs(tmp_path / "fleurs")
    try:
        m.main(["--out", str(tmp_path / "o"), "--source-dir", str(tmp_path / "fleurs"), "--n", "500", "--n-small", "20"])
    except SystemExit as e:
        assert "qualify" in str(e)
    else:
        raise AssertionError("expected SystemExit")
