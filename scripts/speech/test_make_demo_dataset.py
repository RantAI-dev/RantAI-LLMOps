"""Offline tests for make_demo_dataset.py: a fake FLEURS tree (TSV + tar.gz of WAVs made with `wave`), no internet."""
from __future__ import annotations

import io
import json
import math
import struct
import sys
import tarfile
import wave
import zipfile
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent))
import make_demo_dataset as m  # noqa: E402


def wav_bytes(seconds: float, rate: int = 16000, channels: int = 1, float32: bool = False, hz: int = 440) -> bytes:
    n = int(seconds * rate)
    if float32:  # FLEURS style: IEEE float, format tag 3
        data = b"".join(struct.pack("<f", 0.3 * math.sin(2 * math.pi * hz * i / rate)) * channels for i in range(n))
        fmt = struct.pack("<HHIIHH", 3, channels, rate, rate * 4 * channels, 4 * channels, 32)
        return b"RIFF" + struct.pack("<I", 36 + len(data)) + b"WAVEfmt " + struct.pack("<I", 16) + fmt + b"data" + struct.pack("<I", len(data)) + data
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(channels)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(b"".join(struct.pack("<h", int(9000 * math.sin(2 * math.pi * hz * i / rate))) * channels for i in range(n)))
    return buf.getvalue()


# (split, n_rows, first sentence index): sentences are distinct across splits, but each split repeats one sentence
# for a second speaker (as FLEURS does).
SPLITS = {"train": (12, 0), "dev": (6, 100), "test": (8, 200)}


def make_fleurs(root: Path) -> None:
    base = root / "data" / "id_id"
    (base / "audio").mkdir(parents=True)
    for split, (n, first) in SPLITS.items():
        lines = []
        clips = {}
        for i in range(n):
            sent = first + (i if i != n - 1 else 0)  # the last row repeats the first sentence
            name = f"{split}{i:03d}.wav"
            seconds = 1.0 + 0.1 * i
            kind = {"float32": i % 2 == 0}
            if split == "train" and i == 3:  # a clip over 30 s: must be skipped
                seconds = 31.0
            if split == "test" and i == 2:  # a 44.1 kHz stereo clip: must be converted
                clips[name] = wav_bytes(1.5, rate=44100, channels=2)
                samples = int(1.5 * 16000)
            else:
                clips[name] = wav_bytes(seconds, **kind)
                samples = int(seconds * 16000)
            raw = f"Kalimat {split} nomor {sent}, dengan Tanda Baca."
            lines.append("\t".join([str(1000 + i), name, raw, raw.lower().replace(",", "").replace(".", ""), "k a l", str(samples), "MALE"]))
        (base / f"{split}.tsv").write_text("\n".join(lines) + "\n", encoding="utf-8")
        with tarfile.open(base / "audio" / f"{split}.tar.gz", "w:gz") as t:
            d = tarfile.TarInfo(split)
            d.type = tarfile.DIRTYPE
            t.addfile(d)
            for name, data in clips.items():
                ti = tarfile.TarInfo(f"{split}/{name}")
                ti.size = len(data)
                t.addfile(ti, io.BytesIO(data))


def read_zip(path: Path):
    z = zipfile.ZipFile(path)
    names = set(z.namelist())
    rows = {n: [json.loads(l) for l in z.read(n).decode("utf-8").splitlines()] for n in names if n.endswith(".jsonl")}
    return z, names, rows


def pcm16_info(data: bytes):
    assert data[:4] == b"RIFF" and data[8:12] == b"WAVE"
    tag, ch, rate, _, _, bits = struct.unpack("<HHIIHH", data[20:36])
    assert data[36:40] == b"data"
    (size,) = struct.unpack("<I", data[40:44])
    return tag, ch, rate, bits, size


@pytest.fixture(scope="module")
def built(tmp_path_factory):
    root = tmp_path_factory.mktemp("fleurs")
    make_fleurs(root)
    out = root / "out"
    rc = m.main(["--source-dir", str(root), "--out", str(out), "--n-train", "8", "--n-eval", "4", "--n-test", "6", "--n-mini", "3",
                 "--n-smoke", "5", "--n-broken", "8", "--seed", "0"])
    assert rc == 0
    return root, out


def test_builds_train_and_test_zips_offline(built):
    _, out = built
    assert sorted(p.name for p in out.glob("*.zip")) == [
        "fleurs-id-broken.zip", "fleurs-id-test-mini.zip", "fleurs-id-test.zip", "fleurs-id-train-smoke.zip", "fleurs-id-train.zip",
    ]
    z, names, rows = read_zip(out / "fleurs-id-train.zip")
    assert set(rows) == {"train.jsonl", "eval.jsonl"}
    assert len(rows["train.jsonl"]) == 8 and len(rows["eval.jsonl"]) == 4
    for r in rows["train.jsonl"] + rows["eval.jsonl"]:
        assert r["language"] == "id" and r["audio"].startswith("audio/") and r["audio"].endswith(".wav")
        assert r["audio"] in names
        # text is the RAW transcription (capitals, punctuation)
        assert "Tanda Baca." in r["text"]
        tag, ch, rate, bits, size = pcm16_info(z.read(r["audio"]))
        assert (tag, ch, rate, bits) == (1, 1, 16000, 16) and size > 0
    # the clip over 30 s was skipped and each sentence appears once
    assert not any("train003" in r["audio"] for r in rows["train.jsonl"])
    texts = [r["text"] for r in rows["train.jsonl"]]
    assert len(set(texts)) == len(texts)

    z, _, rows = read_zip(out / "fleurs-id-test.zip")
    assert set(rows) == {"test.jsonl"} and len(rows["test.jsonl"]) == 6
    # the 44.1 kHz stereo (float-free) clip and the float32 ones all became 16 kHz mono PCM16
    for r in rows["test.jsonl"]:
        assert pcm16_info(z.read(r["audio"]))[:4] == (1, 1, 16000, 16)


def test_test_rows_never_in_train(built):
    _, out = built
    _, _, test = read_zip(out / "fleurs-id-test.zip")
    _, _, train = read_zip(out / "fleurs-id-train.zip")
    test_texts = {r["text"] for r in test["test.jsonl"]}
    test_audio = {r["audio"] for r in test["test.jsonl"]}
    seen = train["train.jsonl"] + train["eval.jsonl"]
    assert test_texts.isdisjoint({r["text"] for r in seen})
    assert test_audio.isdisjoint({r["audio"] for r in seen})
    # and train never overlaps eval
    assert {r["text"] for r in train["train.jsonl"]}.isdisjoint({r["text"] for r in train["eval.jsonl"]})


def test_excludes_a_sentence_that_is_also_in_test(tmp_path):
    make_fleurs(tmp_path)
    tsv = tmp_path / "data" / "id_id" / "train.tsv"
    # make the first train row carry a test sentence
    test_first = (tmp_path / "data" / "id_id" / "test.tsv").read_text(encoding="utf-8").splitlines()[0].split("\t")
    lines = tsv.read_text(encoding="utf-8").splitlines()
    cols = lines[0].split("\t")
    cols[2] = test_first[2]
    lines[0] = "\t".join(cols)
    tsv.write_text("\n".join(lines) + "\n", encoding="utf-8")
    out = tmp_path / "o"
    m.main(["--source-dir", str(tmp_path), "--out", str(out), "--n-train", "10", "--n-eval", "4", "--n-test", "8", "--n-mini", "2",
            "--n-smoke", "3", "--n-broken", "6"])
    _, _, train = read_zip(out / "fleurs-id-train.zip")
    _, _, test = read_zip(out / "fleurs-id-test.zip")
    assert {r["text"] for r in test["test.jsonl"]}.isdisjoint({r["text"] for r in train["train.jsonl"]})


def test_smoke_and_mini_are_prefixes(built):
    _, out = built
    _, _, train = read_zip(out / "fleurs-id-train.zip")
    z, names, smoke = read_zip(out / "fleurs-id-train-smoke.zip")
    assert smoke["train.jsonl"] == train["train.jsonl"][:5] and "eval.jsonl" not in smoke
    assert {n for n in names if n.startswith("audio/")} == {r["audio"] for r in smoke["train.jsonl"]}
    _, _, test = read_zip(out / "fleurs-id-test.zip")
    z, names, mini = read_zip(out / "fleurs-id-test-mini.zip")
    assert mini["test.jsonl"] == test["test.jsonl"][:3]
    assert {n for n in names if n.startswith("audio/")} == {r["audio"] for r in mini["test.jsonl"]}


def test_broken_zip_has_the_three_planted_faults(built):
    _, out = built
    z, names, rows = read_zip(out / "fleurs-id-broken.zip")
    r = rows["train.jsonl"]
    assert len(r) == 8
    by_audio = {x["audio"]: x for x in r}
    # 1) truncated: the data chunk claims more bytes than the file has
    cut = z.read("audio/broken-truncated.wav")
    claimed = struct.unpack("<I", cut[40:44])[0]
    assert claimed > len(cut) - 44
    # 2) 45 s, otherwise a good WAV
    tag, ch, rate, bits, size = pcm16_info(z.read("audio/broken-long-45s.wav"))
    assert (tag, ch, rate, bits) == (1, 1, 16000, 16) and size / 2 / 16000 == pytest.approx(45.0)
    # 3) listed but not in the ZIP
    assert "audio/broken-not-in-zip.wav" in by_audio and "audio/broken-not-in-zip.wav" not in names
    # the other rows are fine
    good = [x for x in r if not x["audio"].startswith("audio/broken-")]
    assert len(good) == 5 and all(x["audio"] in names for x in good)


def test_select_rows_is_deterministic_and_filters(tmp_path):
    make_fleurs(tmp_path)
    rows = m.parse_tsv(tmp_path / "data" / "id_id" / "train.tsv")
    a = m.select_rows(rows, 5, seed=0)
    assert a == m.select_rows(rows, 5, seed=0)
    assert a != m.select_rows(rows, 5, seed=1)
    assert all(m.MIN_SEC <= r.seconds <= m.MAX_SEC for r in a)
    assert len({r.raw for r in a}) == 5
    ex = m.select_rows(rows, 5, seed=0, exclude_files={a[0].file})
    assert a[0].file not in {r.file for r in ex}


def test_parse_tsv_rejects_a_short_line(tmp_path):
    p = tmp_path / "x.tsv"
    p.write_text("1\ta.wav\ttext\n", encoding="utf-8")
    with pytest.raises(ValueError, match="7 tab-separated columns"):
        m.parse_tsv(p)


def test_a_clip_missing_from_the_tar_is_an_error(tmp_path):
    make_fleurs(tmp_path)
    with pytest.raises(FileNotFoundError):
        m.read_tar_clips(tmp_path / "data" / "id_id" / "audio" / "dev.tar.gz", {"nope.wav"})
