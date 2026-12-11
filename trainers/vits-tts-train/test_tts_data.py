"""Tests of tts_data.py (needs numpy, soundfile and soxr; no torch): python -m pytest trainers/vits-tts-train."""

import json
import os
import wave

import numpy as np
import pytest

import tts_data as td

soundfile = pytest.importorskip("soundfile")
soxr = pytest.importorskip("soxr")


def write_wav(path, seconds=1.0, rate=24000, hz=330):
    t = np.arange(int(seconds * rate)) / rate
    soundfile.write(str(path), (0.3 * np.sin(2 * np.pi * hz * t)).astype("float32"), rate, subtype="PCM_16")


def make_dataset(root, n=25, speakers=("a", "b"), eval_rows=0, manifest=None):
    (root / "audio").mkdir(parents=True)
    rows = []
    for i in range(n):
        write_wav(root / "audio" / f"{i:03d}.wav", 1.0 + (i % 3) * 0.2)
        rows.append({"audio": f"audio/{i:03d}.wav", "text": f"kalimat nomor {i} untuk dilatih", "speaker": speakers[i % len(speakers)], "language": "id"})
    (root / "train.jsonl").write_text("\n".join(json.dumps(r) for r in rows) + "\n")
    if eval_rows:
        ev = []
        for i in range(eval_rows):
            write_wav(root / "audio" / f"e{i:03d}.wav", 1.5)
            ev.append({"audio": f"audio/e{i:03d}.wav", "text": f"kalimat uji {i}", "speaker": speakers[0]})
        (root / "eval.jsonl").write_text("\n".join(json.dumps(r) for r in ev) + "\n")
    if manifest:
        (root / "speech.json").write_text(json.dumps(manifest))
    return rows


def test_resample_24k_to_16k_length():
    x = np.zeros(24000, dtype="float32")
    assert abs(len(td.to_mono(x, 24000)) - 16000) <= 2
    stereo = np.zeros((48000, 2), dtype="float32")
    out = td.to_mono(stereo, 48000)
    assert out.ndim == 1 and abs(len(out) - 16000) <= 2 and out.dtype == np.float32


def test_local_dataset_decodes_to_16k_mono(tmp_path):
    make_dataset(tmp_path)
    bundle = td.build_datasets(str(tmp_path))
    assert len(bundle.train) == 25 and bundle.eval is None
    samples, text, speaker = bundle.train.clip(0)
    assert abs(len(samples) - 16000) <= 2 and samples.dtype == np.float32
    assert text == "kalimat nomor 0 untuk dilatih" and speaker == "a"


def test_eval_jsonl_becomes_the_held_out_set(tmp_path):
    make_dataset(tmp_path, eval_rows=4)
    bundle = td.build_datasets(str(tmp_path), min_rows=20)
    assert len(bundle.eval) == 4 and len(bundle.train) == 25
    assert bundle.eval.clip(0)[1] == "kalimat uji 0"


def test_speaker_value_keeps_one_voice(tmp_path):
    make_dataset(tmp_path, n=30)
    bundle = td.build_datasets(str(tmp_path), speaker_value="b")
    assert len(bundle.train) == 15
    assert {bundle.train.clip(i)[2] for i in range(len(bundle.train))} == {"b"}
    with pytest.raises(td.DatasetError, match="speakers in the dataset"):
        td.build_datasets(str(tmp_path), speaker_value="zzz")


def test_asr_dataset_is_refused(tmp_path):
    make_dataset(tmp_path, manifest={"purpose": "asr", "sampleRate": 16000})
    with pytest.raises(td.DatasetError, match="speech recognition"):
        td.build_datasets(str(tmp_path))
    ok = tmp_path / "ok"
    make_dataset(ok, manifest={"purpose": "tts", "sampleRate": 24000, "rows": 25})
    assert td.build_datasets(str(ok)).info["manifest"]["purpose"] == "tts"


def test_a_name_is_looked_up_in_the_workspace_datasets(tmp_path):
    root = tmp_path / "datasets"
    make_dataset(root / "mine")
    bundle = td.build_datasets("mine", roots=[str(root)])
    assert len(bundle.train) == 25
    with pytest.raises(td.DatasetError, match="No uploaded dataset named"):
        td.build_datasets("absent", roots=[str(root)])


def test_unsafe_or_unsupported_specs_are_refused(tmp_path):
    for spec in ["s3://bucket/x/", "https://example.com/x.zip", ""]:
        with pytest.raises(td.DatasetError):
            td.resolve_dataset(spec)
    for ref in ["/etc/passwd", "../x.wav", "audio/../../x.wav", "audio\\x.wav", "audio/x.txt"]:
        with pytest.raises(ValueError):
            td.resolve_audio_path(ref, str(tmp_path))


def test_a_row_pointing_at_a_missing_clip_fails_the_dataset(tmp_path):
    make_dataset(tmp_path, n=25)
    os.remove(tmp_path / "audio" / "000.wav")
    os.remove(tmp_path / "audio" / "001.wav")  # 2 of 25 = 8 %: over the tolerated share
    with pytest.raises(td.DatasetError):
        td.build_datasets(str(tmp_path))


class FakeHf:
    column_names = ["audio", "text", "spk"]
    features: dict = {}

    def __init__(self, rows):
        self.rows = rows

    def __len__(self):
        return len(self.rows)

    def __getitem__(self, key):
        if isinstance(key, str):
            return [r[key] for r in self.rows]
        return self.rows[key]


def test_hugging_face_rows_are_decoded_and_filtered_by_speaker():
    rows = [
        {"audio": {"array": np.zeros(24000, dtype="float32"), "sampling_rate": 24000}, "text": f"kalimat {i}", "spk": "s1" if i % 2 else "s2"}
        for i in range(6)
    ]
    opts = td.HfOptions(speaker_column="spk", speaker_value="s1")
    bundle = td.build_datasets("owner/name", hf=opts, hf_loader=lambda *a: FakeHf(rows))
    assert len(bundle.train) == 3
    samples, text, speaker = bundle.train.clip(0)
    assert abs(len(samples) - 16000) <= 2 and speaker == "s1" and text == "kalimat 1"
    with pytest.raises(td.DatasetError, match="speaker_column"):
        td.build_datasets("owner/name", hf=td.HfOptions(speaker_column="nope"), hf_loader=lambda *a: FakeHf(rows))
    with pytest.raises(td.DatasetError, match="needs speaker_column"):
        td.build_datasets("owner/name", hf=td.HfOptions(speaker_value="x"), hf_loader=lambda *a: FakeHf(rows))
    with pytest.raises(td.DatasetError, match="audio_column"):
        td.build_datasets("owner/name", hf=td.HfOptions(audio_column="wav"), hf_loader=lambda *a: FakeHf(rows))


def test_train_dataset_subset_and_unreadable_clip_message(tmp_path):
    make_dataset(tmp_path)
    ds = td.build_datasets(str(tmp_path)).train
    sub = ds.subset([2, 4])
    assert len(sub) == 2 and sub.clip(1)[1] == "kalimat nomor 4 untuk dilatih"
    (tmp_path / "audio" / "003.wav").write_bytes(b"not a wav")
    with pytest.raises(td.DatasetError, match="train row 3"):
        ds.clip(3)
