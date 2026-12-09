"""CPU-only tests for asr_data.py: numpy only (WAV files are written with the stdlib `wave` module), no torch /
transformers / datasets / soundfile / s3fs.

Run: python -m pytest trainers/whisper-asr-train
"""

import json
import math
import os
import struct
import sys
import wave

import pytest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import asr_data as ad  # noqa: E402

np = pytest.importorskip("numpy")


def _wav(path, seconds=1.0, rate=16000, channels=1, hz=440.0):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    n = int(seconds * rate)
    frames = b"".join(
        struct.pack("<h", int(12000 * math.sin(2 * math.pi * hz * i / rate))) * channels for i in range(n)
    )
    with wave.open(path, "wb") as w:
        w.setnchannels(channels)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(frames)


def make_dataset(root, n=25, eval_rows=0, name="train.jsonl", seconds=0.5):
    rows = []
    for i in range(n):
        rel = f"audio/{i}.wav"
        _wav(os.path.join(root, rel), seconds=seconds, hz=300 + i)
        rows.append({"audio": rel, "text": f"kalimat nomor {i}", "language": "id"})
    with open(os.path.join(root, name), "w") as f:
        f.write("\n".join(json.dumps(r) for r in rows) + "\n")
    if eval_rows:
        ev = [{"audio": "audio/0.wav", "text": f"uji {i}"} for i in range(eval_rows)]
        with open(os.path.join(root, "eval.jsonl"), "w") as f:
            f.write("\n".join(json.dumps(r) for r in ev) + "\n")
    return rows


# ───────────────────────────── resolve_dataset ─────────────────────────────


def test_resolve_local_upload_dir(tmp_path):
    """A dataset uploaded through the UI is found by its bare name under the workspace datasets folder, and the
    `<id>_train.jsonl` names Transformer Lab leaves behind count as train.jsonl."""
    roots = tmp_path / "orgs" / "o1" / "workspace" / "datasets"
    ds = roots / "fleurs-id-train"
    make_dataset(str(ds), 3, name="abc123_train.jsonl")
    with open(ds / "abc123_eval.jsonl", "w") as f:
        f.write('{"audio": "audio/0.wav", "text": "x"}\n')
    r = ad.resolve_dataset("fleurs-id-train", roots=[str(roots)])
    assert r.kind == "local" and r.base_dir == str(ds)
    assert r.train_file.endswith("abc123_train.jsonl") and r.eval_file.endswith("abc123_eval.jsonl")


def test_resolve_folder_file_and_hf(tmp_path):
    make_dataset(str(tmp_path), 3, eval_rows=2)
    r = ad.resolve_dataset(str(tmp_path))
    assert r.kind == "local" and r.train_file.endswith("train.jsonl") and r.eval_file.endswith("eval.jsonl")
    f = ad.resolve_dataset(str(tmp_path / "train.jsonl"))
    assert f.base_dir == str(tmp_path) and f.eval_file is None
    assert ad.resolve_dataset("google/fleurs").kind == "hf"
    with pytest.raises(ad.DatasetError):
        ad.resolve_dataset("")
    with pytest.raises(ad.DatasetError):
        ad.resolve_dataset("https://example.com/data.zip")
    with pytest.raises(ad.DatasetError):
        ad.resolve_dataset("a/b/c")  # not a folder, not a HF id
    empty = tmp_path / "empty"
    empty.mkdir()
    with pytest.raises(ad.DatasetError, match="no train.jsonl"):
        ad.resolve_dataset(str(empty))


class FakeS3:
    def __init__(self, files):
        self.files = files

    def find(self, root):
        return [k for k in self.files if k.startswith(root)]

    def get(self, keys, dests):
        for k, d in zip(keys, dests):
            with open(d, "wb") as f:
                f.write(self.files[k])


def test_s3_prefix_is_pulled_with_its_audio(tmp_path):
    wav = tmp_path / "src" / "a.wav"
    _wav(str(wav))
    data = wav.read_bytes()
    rows = "\n".join(json.dumps({"audio": f"audio/{i}.wav", "text": "x"}) for i in range(3)) + "\n"
    fs = FakeS3({"bkt/p/train.jsonl": rows.encode(), "bkt/p/audio/0.wav": data, "bkt/p/audio/1.wav": data, "bkt/p/audio/2.wav": data})
    work = tmp_path / "work"
    r = ad.resolve_dataset("s3://bkt/p/", workdir=str(work), s3_fs_factory=lambda: fs)
    assert r.kind == "local" and r.description == "S3 s3://bkt/p/"
    assert (work / "audio" / "2.wav").is_file()
    with pytest.raises(ad.DatasetError, match="unsafe"):
        ad.pull_s3_prefix(FakeS3({"bkt/p/../x.wav": b""}), "s3://bkt/p/", str(tmp_path / "w2"))
    with pytest.raises(ad.DatasetError, match="No objects"):
        ad.pull_s3_prefix(FakeS3({}), "s3://bkt/q/", str(tmp_path / "w3"))


def test_manifest_for_tts_is_refused(tmp_path):
    make_dataset(str(tmp_path), 3)
    (tmp_path / "speech.json").write_text(json.dumps({"kind": "speech", "purpose": "tts", "sampleRate": 24000}))
    with pytest.raises(ad.DatasetError, match="text to speech"):
        ad.read_manifest(str(tmp_path))
    (tmp_path / "speech.json").write_text(json.dumps({"kind": "speech", "purpose": "asr", "sampleRate": 16000, "rows": 3}))
    assert ad.read_manifest(str(tmp_path))["rows"] == 3
    (tmp_path / "speech.json").write_text("not json")
    assert ad.read_manifest(str(tmp_path)) is None


# ───────────────────────────── rows ─────────────────────────────


def test_load_rows_validates_with_the_shared_schema(tmp_path):
    make_dataset(str(tmp_path), 25)
    loaded = ad.load_rows(str(tmp_path / "train.jsonl"))
    assert len(loaded.rows) == 25 and loaded.dropped == 0


def test_load_rows_missing_audio_beyond_two_percent_is_an_error(tmp_path):
    make_dataset(str(tmp_path), 25)
    os.remove(tmp_path / "audio" / "3.wav")
    os.remove(tmp_path / "audio" / "4.wav")
    with pytest.raises(ad.DatasetError, match="2 of 25"):
        ad.load_rows(str(tmp_path / "train.jsonl"))
    with pytest.raises(ad.DatasetError, match="not found"):
        ad.load_rows(str(tmp_path / "nope.jsonl"))


def test_load_rows_drops_a_row_within_the_tolerance(tmp_path):
    make_dataset(str(tmp_path), 60)
    os.remove(tmp_path / "audio" / "7.wav")
    loaded = ad.load_rows(str(tmp_path / "train.jsonl"))
    assert len(loaded.rows) == 59 and loaded.dropped == 1


def test_audio_path_cannot_escape_the_dataset(tmp_path):
    make_dataset(str(tmp_path / "ds"), 1)
    (tmp_path / "secret.wav").write_bytes(b"x")
    for bad in ("../secret.wav", "/etc/passwd.wav", "audio/../../secret.wav", "audio\\a.wav", "audio/a.txt", ""):
        with pytest.raises(ValueError):
            ad.resolve_audio_path(bad, str(tmp_path / "ds"))
    os.symlink(str(tmp_path / "secret.wav"), str(tmp_path / "ds" / "audio" / "link.wav"))
    with pytest.raises(ValueError, match="escapes"):
        ad.resolve_audio_path("audio/link.wav", str(tmp_path / "ds"))
    assert ad.resolve_audio_path("./audio/0.wav", str(tmp_path / "ds")).endswith("audio/0.wav")


# ───────────────────────────── audio ─────────────────────────────


def test_decode_resamples_and_downmixes_to_16k_mono(tmp_path):
    _wav(str(tmp_path / "a.wav"), seconds=1.0, rate=16000)
    _wav(str(tmp_path / "b.wav"), seconds=1.0, rate=44100, channels=2)
    a = ad.decode_audio_file(str(tmp_path / "a.wav"))
    b = ad.decode_audio_file(str(tmp_path / "b.wav"))
    assert a.dtype == np.float32 and a.ndim == 1 and len(a) == 16000
    assert b.ndim == 1 and abs(len(b) - 16000) <= 2
    assert float(np.abs(a).max()) <= 1.0


def test_decode_audio_value_for_huggingface_cells(tmp_path):
    cell = {"array": np.zeros(32000, dtype="float64"), "sampling_rate": 32000, "path": "x"}
    assert len(ad.decode_audio_value(cell)) == 16000
    _wav(str(tmp_path / "c.wav"), seconds=0.5)
    assert len(ad.decode_audio_value({"bytes": (tmp_path / "c.wav").read_bytes()})) == 8000
    with pytest.raises(ValueError):
        ad.decode_audio_value({"array": None})
    with pytest.raises(ValueError):
        ad.decode_audio_value(None)


# ───────────────────────────── datasets ─────────────────────────────


def test_split_indices_deterministic():
    t1, e1 = ad.split_indices(100)
    t2, e2 = ad.split_indices(100)
    assert (t1, e1) == (t2, e2)
    assert len(e1) == 10 and len(t1) == 90 and set(t1).isdisjoint(e1) and sorted(t1 + e1) == list(range(100))
    assert ad.split_indices(100, seed=1)[1] != e1
    assert ad.split_indices(19) == (list(range(19)), [])
    assert len(ad.split_indices(20)[1]) == 2


class FakeProcessor:
    class _FE:
        def __call__(self, samples, sampling_rate):
            assert sampling_rate == 16000
            frame = np.zeros((4, 3000), dtype="float32")
            frame[0, 0] = float(len(samples))
            return type("O", (), {"input_features": [frame]})()

    class _Tok:
        def __call__(self, text):
            return type("O", (), {"input_ids": [50258, 50259] + [ord(c) % 100 for c in text] + [50257]})()

    feature_extractor = _FE()
    tokenizer = _Tok()


def test_local_dataset_split_and_features(tmp_path):
    make_dataset(str(tmp_path), 40)
    b = ad.build_datasets(str(tmp_path), min_rows=20).with_processor(FakeProcessor())
    assert (b.n_train, b.n_eval, b.eval_source) == (36, 4, "10% hold-out")
    item = b.train[0]
    assert item["input_features"].shape == (4, 3000)
    assert item["labels"][0] == 50258 and item["labels"][-1] == 50257
    clip, text = b.eval.clip(0)
    assert len(clip) == 8000 and text.startswith("kalimat nomor")
    assert sorted(b.train._indices + b.eval._indices) == list(range(40))


def test_eval_jsonl_is_used_when_present(tmp_path):
    make_dataset(str(tmp_path), 25, eval_rows=3)
    b = ad.build_datasets(str(tmp_path))
    assert (b.n_train, b.n_eval, b.eval_source) == (25, 3, "eval.jsonl")


def test_a_small_dataset_trains_on_everything(tmp_path):
    make_dataset(str(tmp_path), 20)
    b = ad.build_datasets(str(tmp_path), min_rows=5)
    assert b.n_eval == 2  # 20 rows is the hold-out threshold
    make_dataset(str(tmp_path / "small"), 10)
    b2 = ad.build_datasets(str(tmp_path / "small"), min_rows=5)
    assert (b2.n_train, b2.n_eval, b2.eval_source) == (10, 0, "none")


def test_cap_bundle_is_seeded_and_keeps_the_holdout_out(tmp_path):
    make_dataset(str(tmp_path), 60)
    a = ad.build_datasets(str(tmp_path), max_train_rows=10, max_eval_rows=2)
    b = ad.build_datasets(str(tmp_path), max_train_rows=10, max_eval_rows=2)
    assert (a.n_train, a.n_eval) == (10, 2)
    assert a.train._indices == b.train._indices
    assert set(a.train._indices).isdisjoint(a.eval._indices)
    assert a.info["train_rows_available"] == 54 and a.info["eval_rows_available"] == 6


def _plain_dataset(root):
    """All 25 rows, no hold-out, so row numbers are the file numbers."""
    loaded = ad.load_rows(str(root / "train.jsonl"), min_rows=5)
    return ad.AsrDataset(loaded.rows, ad._local_loader(str(root)), "train")


def test_a_broken_clip_names_its_row(tmp_path):
    make_dataset(str(tmp_path), 25)
    (tmp_path / "audio" / "5.wav").write_bytes(b"not a wav")
    ds = _plain_dataset(tmp_path)
    with pytest.raises(ad.DatasetError, match=r"train row 5"):
        ds.clip(5)


def test_measure_counts_unreadable_clips_as_infinite(tmp_path):
    make_dataset(str(tmp_path), 25, seconds=0.5)
    (tmp_path / "audio" / "5.wav").write_bytes(b"not a wav")
    msgs = []
    ds = _plain_dataset(tmp_path)
    durations, lengths, unreadable = ds.measure(FakeProcessor.tokenizer, log=msgs.append)
    assert len(durations) == len(ds) == len(lengths)
    assert len(unreadable) == 1 and durations[unreadable[0]] == float("inf")
    assert all(abs(d - 0.5) < 1e-6 for i, d in enumerate(durations) if i not in unreadable)
    assert msgs and "unreadable" in msgs[0]


# ───────────────────────────── Hugging Face ─────────────────────────────


class Audio:  # the class NAME is what validate_hf_options checks
    pass


class FakeHf(list):
    def __init__(self, rows, features=None):
        super().__init__(rows)
        self.column_names = list(rows[0].keys())
        self.features = features or {"audio": Audio(), "raw_transcription": object()}


def _hf_rows(n):
    return [{"audio": {"array": np.zeros(8000, dtype="float32"), "sampling_rate": 16000}, "raw_transcription": f"Kalimat ke-{i}."} for i in range(n)]


def test_huggingface_dataset_with_columns_and_eval_split():
    calls = []

    def loader(hf_id, config, split, trust):
        calls.append((hf_id, config, split, trust))
        return FakeHf(_hf_rows(30 if split == "train" else 5))

    opts = ad.HfOptions(audio_column="audio", text_column="raw_transcription", config="id_id", split="train", eval_split="validation", trust_remote_code=True)
    b = ad.build_datasets("google/fleurs", hf=opts, hf_loader=loader)
    assert calls == [("google/fleurs", "id_id", "train", True), ("google/fleurs", "id_id", "validation", True)]
    assert (b.n_train, b.n_eval, b.eval_source) == (30, 5, "validation split")
    clip, text = b.train.clip(3)
    assert len(clip) == 8000 and text == "Kalimat ke-3."


def test_huggingface_holdout_without_an_eval_split():
    opts = ad.HfOptions(text_column="raw_transcription")
    b = ad.build_datasets("google/fleurs", hf=opts, hf_loader=lambda *a: FakeHf(_hf_rows(50)))
    assert (b.n_train, b.n_eval, b.eval_source) == (45, 5, "10% hold-out")


def test_huggingface_column_mistakes_name_the_columns():
    loader = lambda *a: FakeHf(_hf_rows(5))  # noqa: E731
    with pytest.raises(ad.DatasetError, match="text_column 'text' is not a column.*audio, raw_transcription"):
        ad.build_datasets("google/fleurs", hf=ad.HfOptions(), hf_loader=loader)
    with pytest.raises(ad.DatasetError, match="audio_column 'wav' is not a column"):
        ad.build_datasets("google/fleurs", hf=ad.HfOptions(audio_column="wav", text_column="raw_transcription"), hf_loader=loader)
    notaudio = lambda *a: FakeHf(_hf_rows(5), features={"audio": object(), "raw_transcription": object()})  # noqa: E731
    with pytest.raises(ad.DatasetError, match="not an Audio column"):
        ad.build_datasets("google/fleurs", hf=ad.HfOptions(text_column="raw_transcription"), hf_loader=notaudio)
    with pytest.raises(ad.DatasetError, match="empty"):
        ad.build_datasets("google/fleurs", hf=ad.HfOptions(text_column="raw_transcription"), hf_loader=lambda *a: [])


def test_hf_row_with_empty_text_is_an_error():
    row = {"audio": {"array": np.zeros(10), "sampling_rate": 16000}, "text": "  "}
    with pytest.raises(ad.DatasetError, match="empty text"):
        ad.hf_row_clip(row, ad.HfOptions())
