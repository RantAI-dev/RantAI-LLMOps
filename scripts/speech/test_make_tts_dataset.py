"""Offline tests for make_tts_dataset.py: a fake copy of the INDspeech GitHub repository (transcripts, lists, speech
ZIPs of generated sine WAVs), no internet."""
from __future__ import annotations

import io
import json
import math
import struct
import sys
import wave
import zipfile
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent))
import make_tts_dataset as m  # noqa: E402

pytest.importorskip("soundfile")
pytest.importorskip("soxr")
pytest.importorskip("numpy")


def wav16k(seconds: float, hz: int = 300) -> bytes:
    rate = 16000
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(b"".join(struct.pack("<h", int(8000 * math.sin(2 * math.pi * hz * i / rate))) for i in range(int(seconds * rate))))
    return buf.getvalue()


def make_source(root: Path, n: int = 400) -> dict[str, str]:
    """IDs SPK00_F_0000 ... ; clip i lasts 2 + (i % 7) s (so some are fine, a few too short/long are planted)."""
    (root / "text").mkdir(parents=True)
    (root / "lst").mkdir()
    (root / "speech").mkdir()
    ids = [f"SPK00_F_{i:04d}" for i in range(n)]
    texts: dict[str, str] = {}
    lines = []
    for i, cid in enumerate(ids):
        if i % 50 == 7:
            text = "Pendek."  # under 20 characters: skipped
        elif i % 50 == 8:
            text = texts[ids[i - 2]] if i >= 2 else "Kalimat ini cukup panjang untuk lolos seleksi."  # a repeat of an earlier sentence
        else:
            text = f"Kalimat berita nomor {i} tentang kejadian penting di kota besar."
        texts[cid] = text
        lines.append(f"{cid}\t{text}")
    (root / "text" / "orig_transcript").write_text("\n".join(lines) + "\n", encoding="utf-8")
    (root / "lst" / "Orig_allset.lst").write_text("\n".join(ids) + "\n", encoding="utf-8")
    mos = ids[100:120] + ids[130:135]
    sus = ids[200:225] + [ids[100]]  # an overlap between the two lists
    (root / "lst" / "Orig_testset_MOS.lst").write_text("\n".join(mos) + "\n", encoding="utf-8")
    (root / "lst" / "Orig_testset_SUS.lst").write_text("\n".join(sus) + "\n", encoding="utf-8")
    groups: dict[str, dict[str, bytes]] = {}
    for i, cid in enumerate(ids):
        seconds = 2.0 + (i % 7)
        if i % 50 == 9:
            seconds = 0.5  # too short
        if i % 50 == 10:
            seconds = 14.0  # too long
        groups.setdefault(m.zip_name(cid), {})[cid] = wav16k(seconds)
    for group, clips in groups.items():
        with zipfile.ZipFile(root / "speech" / f"{group}.zip", "w") as z:
            for cid, data in clips.items():
                z.writestr(f"{group}/{cid}.wav", data)
    return texts


def read_zip(path: Path):
    z = zipfile.ZipFile(path)
    rows = {n: [json.loads(line) for line in z.read(n).decode("utf-8").splitlines()] for n in ("train.jsonl", "eval.jsonl")}
    return z, rows


def test_zip_name_follows_the_repository_layout():
    assert m.zip_name("SPK00_F_1234") == "SPK00_1200"
    assert m.zip_name("SPK00_F_0007") == "SPK00_0000"


def test_make_tts_dataset_offline(tmp_path):
    src, out = tmp_path / "src", tmp_path / "out"
    make_source(src)
    assert m.main(["--source-dir", str(src), "--out", str(out), "--n-train", "60", "--n-holdout", "12", "--n-smoke-train", "40", "--n-smoke-holdout", "8"]) == 0
    assert sorted(p.name for p in out.iterdir()) == ["dataset-licence.txt", "indspeech-tts-60.zip", "indspeech-tts-smoke.zip"]
    assert "CC BY-NC-SA 4.0" in (out / "dataset-licence.txt").read_text(encoding="utf-8")

    z, rows = read_zip(out / "indspeech-tts-60.zip")
    train, hold = rows["train.jsonl"], rows["eval.jsonl"]
    assert len(train) == 60 and len(hold) == 12
    assert all(set(r) == {"audio", "text", "speaker", "language"} for r in train + hold)
    assert {r["speaker"] for r in train + hold} == {m.SPEAKER} and {r["language"] for r in train + hold} == {"id"}
    names = set(z.namelist())
    for r in train + hold:
        assert r["audio"] in names and m.MIN_CHARS <= len(r["text"]) <= m.MAX_CHARS
        with wave.open(io.BytesIO(z.read(r["audio"]))) as w:  # 24 kHz mono PCM16
            assert (w.getframerate(), w.getnchannels(), w.getsampwidth()) == (24000, 1, 2)
            assert m.MIN_SEC - 0.01 <= w.getnframes() / 24000 <= m.MAX_SEC + 0.01

    # no clip and no sentence in both sets
    train_ids = {Path(r["audio"]).stem for r in train}
    hold_ids = {Path(r["audio"]).stem for r in hold}
    assert not train_ids & hold_ids
    assert not {m.sentence_key(r["text"]) for r in train} & {m.sentence_key(r["text"]) for r in hold}
    # held-out clips come from the authors' listening-test lists, training clips from outside them
    tests = set()
    for name in m.TEST_LISTS:
        tests |= set((src / "lst" / name).read_text(encoding="utf-8").split())
    assert hold_ids <= tests and not train_ids & tests
    # and no training sentence equals the text of ANY test clip
    transcripts = m.parse_transcripts((src / "text" / "orig_transcript").read_bytes())
    test_keys = {m.sentence_key(transcripts[t]) for t in tests}
    assert not {m.sentence_key(r["text"]) for r in train} & test_keys
    # distinct sentences in training
    assert len({m.sentence_key(r["text"]) for r in train}) == 60

    # the smoke set is a subset of the main one (a pipeline check, 48 rows so the trainer's 40-row minimum holds)
    _, smoke = read_zip(out / "indspeech-tts-smoke.zip")
    assert len(smoke["train.jsonl"]) == 40 and len(smoke["eval.jsonl"]) == 8
    assert {r["audio"] for r in smoke["train.jsonl"]} <= {r["audio"] for r in train}


def test_same_seed_same_selection_different_seed_differs(tmp_path):
    src = tmp_path / "src"
    make_source(src)
    ids = {}
    for name, seed in (("a", "0"), ("b", "0"), ("c", "5")):
        out = tmp_path / name
        m.main(["--source-dir", str(src), "--out", str(out), "--n-train", "40", "--n-holdout", "8", "--n-smoke-train", "40", "--n-smoke-holdout", "8", "--seed", seed])
        _, rows = read_zip(out / "indspeech-tts-40.zip")
        ids[name] = [r["audio"] for r in rows["train.jsonl"]]
    assert ids["a"] == ids["b"] and ids["a"] != ids["c"]


def test_too_few_qualifying_clips_is_an_error(tmp_path):
    src = tmp_path / "src"
    make_source(src, n=130)
    with pytest.raises(SystemExit, match="Not enough"):
        m.main(["--source-dir", str(src), "--out", str(tmp_path / "o"), "--n-train", "100", "--n-holdout", "20", "--n-smoke-train", "40", "--n-smoke-holdout", "8"])


def test_smoke_cannot_exceed_the_main_set(tmp_path):
    with pytest.raises(SystemExit):
        m.main(["--source-dir", str(tmp_path), "--out", str(tmp_path / "o"), "--n-train", "30", "--n-holdout", "10"])


def test_print_script_has_no_digits_and_is_deterministic(tmp_path, capsys):
    base = tmp_path / "data" / "id_id"
    base.mkdir(parents=True)
    rows = []
    for i in range(60):
        text = f"Ini adalah kalimat latihan yang cukup panjang nomor {chr(97 + i % 26)}{chr(97 + i // 26)} untuk dibaca." if i % 5 else f"Tahun 20{i:02d} penuh angka dan teks yang panjang sekali."
        rows.append("\t".join([str(i), f"x{i}.wav", text, text.lower(), "k", "16000", "FEMALE"]))
    (base / "train.tsv").write_text("\n".join(rows) + "\n", encoding="utf-8")
    first = m.print_script(m.Source(str(tmp_path)), 20, 0)
    again = m.print_script(m.Source(str(tmp_path)), 20, 0)
    assert first == again and len(first) == 20 and len(set(first)) == 20
    assert all(50 <= len(t) <= 120 and not any(c.isdigit() for c in t) for t in first)
    out = capsys.readouterr().out
    assert out.splitlines()[0].startswith("  1. ")
    assert m.main(["--source-dir", str(tmp_path), "--print-script", "5"]) == 0
