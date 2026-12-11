"""Tests of tts_train_utils.py: python -m pytest trainers/vits-tts-train (no torch needed)."""

import json
import os

import pytest

import tts_train_utils as tu

FIX = os.path.join(os.path.dirname(__file__), "fixtures")


def _load(name):
    with open(os.path.join(FIX, name), encoding="utf-8") as f:
        return json.load(f)


NUMBERS = _load("id_numbers.json")
TEXT = _load("id_text_cases.json")


def test_number_to_words_matches_fixture():
    for n, words in NUMBERS["cases"]:
        assert tu.number_to_words_id(n) == words, n


def test_number_to_words_rejects_out_of_range():
    for n in NUMBERS["rejects"]:
        with pytest.raises(ValueError):
            tu.number_to_words_id(n)
    with pytest.raises(ValueError):
        tu.number_to_words_id(True)
    with pytest.raises(ValueError):
        tu.number_to_words_id("5")


def test_normalize_text_id_matches_fixture():
    vocab = set(TEXT["vocab"])
    for case in TEXT["normalize"]:
        assert tu.normalize_text_id(case["input"], vocab) == (case["text"], case["dropped"]), case["input"]


def test_normalize_accepts_a_string_vocab():
    assert tu.normalize_text_id("Halo 5", TEXT["vocab"]) == ("halo lima", 0)


def test_normalize_drops_out_of_vocab_and_counts():
    vocab = set(TEXT["vocab"])
    assert tu.normalize_text_id("halo 你好 dunia", vocab) == ("halo dunia", 2)
    # punctuation is not "dropped": it only becomes a space
    assert tu.normalize_text_id("halo, dunia!", vocab)[1] == 0
    # a vocabulary without "z" drops it and says so
    assert tu.normalize_text_id("zaza", set("a "))[0] == "a a"
    assert tu.normalize_text_id("zaza", set("a "))[1] == 2


def test_normalize_never_leaves_a_digit():
    vocab = set(TEXT["vocab"])
    for text in ["0", "9", "3.7.8", "x9y", "100.000.000.000", "Rp1", "-0", "5%"]:
        out, _ = tu.normalize_text_id(text, vocab)
        assert not any(c.isdigit() for c in out), (text, out)


def test_split_sentences_matches_fixture():
    for case in TEXT["split"]:
        assert tu.split_sentences(case["input"], case["max"]) == case["chunks"], case["input"]


def test_split_sentences_caps_400():
    text = ("kata " * 300).strip()
    chunks = tu.split_sentences(text)
    assert len(chunks) > 1
    assert all(0 < len(c) <= 400 for c in chunks)
    assert " ".join(chunks) == text
    long_unbroken = "a" * 1000
    assert all(len(c) <= 400 for c in tu.split_sentences(long_unbroken))
    assert "".join(tu.split_sentences(long_unbroken)) == long_unbroken


def test_split_sentences_rejects_zero_limit():
    with pytest.raises(ValueError):
        tu.split_sentences("a", 0)


# ───────────────────────────── parameters, rows, marker ─────────────────────────────


def _params(**over):
    cfg = {"dataset": "demo"}
    cfg.update(over)
    return tu.parse_params(cfg)


def test_parse_params_defaults():
    p = _params()
    assert p.model_name == "facebook/mms-tts-ind" and p.language == "ind"
    assert (p.num_train_epochs, p.max_steps, p.batch_size, p.gradient_accumulation_steps) == (200, -1, 16, 1)
    assert (p.learning_rate, p.adam_beta1, p.adam_beta2, p.warmup_ratio) == (2e-5, 0.8, 0.99, 0.01)
    assert (p.weight_mel, p.weight_kl, p.weight_duration, p.weight_disc, p.weight_fmaps, p.weight_gen) == (35.0, 1.5, 1.0, 3.0, 1.0, 1.0)
    assert (p.max_audio_seconds, p.max_train_rows, p.logging_steps, p.seed) == (20.0, 0, 10, 3407)


def test_parse_params_coerces_strings_from_the_lab():
    p = _params(batch_size="8", max_steps="20", learning_rate="1e-4", num_train_epochs=3.0, unknown_key="ignored")
    assert (p.batch_size, p.max_steps, p.learning_rate, p.num_train_epochs) == (8, 20, 1e-4, 3)


def test_parse_params_rejects_non_vits_base():
    for bad in ["unsloth/orpheus-3b-0.1-ft", "openai/whisper-small", "justaname", "", "unsloth/csm-1b"]:
        with pytest.raises(tu.ParamError):
            _params(model_name=bad)
    assert _params(model_name="facebook/mms-tts-eng").model_name == "facebook/mms-tts-eng"
    assert tu.mms_language("facebook/mms-tts-eng") == "eng" and tu.mms_language("facebook/mms-tts") is None
    # a saved model of this trainer (a folder) is accepted by name; train.py checks its config.model_type later
    assert _params(model_name="/root/.transformerlab/orgs/x/workspace/experiments/e/jobs/1/models/vits_tts_model").language == "ind"


def test_parse_params_rejects_bad_values():
    for over in [{"dataset": ""}, {"batch_size": 0}, {"max_steps": 0}, {"learning_rate": -1}, {"language": "id"}, {"warmup_ratio": 1.5},
                 {"max_audio_seconds": 100}, {"batch_size": "x"}, {"num_train_epochs": 2.5}]:
        with pytest.raises(tu.ParamError):
            _params(**over)


def _rows(seconds, text="selamat pagi apa kabar"):
    return [{"seconds": s, "text": text} for s in seconds]


def test_filter_rows_drops_long_and_fails_over_5_percent():
    vocab = set(TEXT["vocab"])
    rows = _rows([3.0] * 98 + [25.0, 0.2])  # one too long, one too short: 2 % bad
    kept, report = tu.filter_rows(rows, vocab)
    assert len(kept) == 98 and report["dropped"] == 2 and report["reasons"] == {"too_short": 1, "too_long": 1}
    with pytest.raises(tu.FilterError, match="more than 5 %"):
        tu.filter_rows(_rows([3.0] * 90 + [25.0] * 10), vocab)
    with pytest.raises(tu.FilterError):
        tu.filter_rows([], vocab)


def test_filter_rows_reasons_for_text_and_unreadable_clips():
    vocab = set(TEXT["vocab"])
    rows = _rows([3.0] * 60) + [{"seconds": None, "text": "x" * 5}, {"seconds": 3.0, "text": "a"}, {"seconds": 3.0, "text": "a" * 301},
                                {"seconds": 3.0, "text": "你好你好你好你好"}]
    kept, report = tu.filter_rows(rows, vocab, max_bad_fraction=0.5)
    assert len(kept) == 60
    assert report["reasons"] == {"unreadable": 1, "text_short": 1, "text_long": 1, "unspeakable": 1}


def test_filter_rows_counts_dropped_characters_in_kept_rows():
    vocab = set(TEXT["vocab"])
    _kept, report = tu.filter_rows(_rows([3.0, 3.0], text="halo dunia 你"), vocab)
    assert report["dropped_chars"] == 2 and report["kept"] == 2


def test_split_indices_deterministic():
    a = tu.split_indices(170)
    assert a == tu.split_indices(170)
    train, held = a
    assert len(held) == 8 and len(train) == 162 and not set(train) & set(held) and sorted(train + held) == list(range(170))
    assert a != tu.split_indices(170, seed=1)
    assert len(tu.split_indices(1000)[1]) == 20  # capped at 20
    assert len(tu.split_indices(60)[1]) == 8  # at least 8


def test_split_indices_needs_enough_training_rows():
    with pytest.raises(tu.FilterError, match="at least 40"):
        tu.split_indices(47)
    assert len(tu.split_indices(48)[0]) == 40


def test_pick_sample_texts_is_seeded_and_falls_back():
    texts = ["kalimat satu yang cukup panjang.", "kalimat dua yang cukup panjang.", "x" * 500]
    default, ds = tu.pick_sample_texts(texts, seed=3)
    assert default == tu.DEFAULT_SAMPLE_TEXT and ds in texts[:2]
    assert tu.pick_sample_texts(texts, seed=3) == (default, ds)
    assert tu.pick_sample_texts([], seed=3) == (tu.DEFAULT_SAMPLE_TEXT, None)


def test_sample_names_match_player_regex():
    names = [tu.sample_file_name(w, s) for w in ("default", "dataset") for s in ("before", "after")]
    assert names == ["sample_default_before_training.wav", "sample_default_after_training.wav", "sample_dataset_before_training.wav", "sample_dataset_after_training.wav"]
    assert all(tu.SAMPLE_NAME_RE.match(n) for n in names)
    with pytest.raises(ValueError):
        tu.sample_file_name("other", "before")


def test_build_marker_fields():
    m = tu.build_marker(base="facebook/mms-tts-ind", language="ind", train_rows=150, train_seconds=541.23, holdout_rows=20, speaker="SPK00_F",
                        transformers_version="5.17.0", created_at="2026-12-11T12:00:00")
    assert m == {"kind": "tts", "arch": "vits", "base": "facebook/mms-tts-ind", "language": "ind", "sample_rate": 16000, "merged": True,
                 "dtype": "float32", "train_rows": 150, "train_seconds": 541.2, "holdout_rows": 20, "speaker": "SPK00_F",
                 "transformers_version": "5.17.0", "trainer": "vits-tts-train", "created_at": "2026-12-11T12:00:00"}


def _saved(tmp_path, **over):
    d = tmp_path / "m"
    d.mkdir()
    files = {"config.json": json.dumps({"model_type": "vits", "sampling_rate": 16000}), "model.safetensors": "x", "vocab.json": "{}", "tokenizer_config.json": "{}",
             tu.MARKER_FILE: json.dumps(tu.build_marker(base="b", language="ind", train_rows=1, train_seconds=1, holdout_rows=1, speaker=None, transformers_version="5", created_at="t"))}
    files.update(over)
    for name, content in files.items():
        if content is not None:
            (d / name).write_text(content)
    return str(d)


def test_check_saved_requires_vits_files(tmp_path):
    ok = _saved(tmp_path)
    assert tu.check_saved(ok)["model_type"] == "vits"


@pytest.mark.parametrize(
    "over,needle",
    [
        ({"config.json": None}, "config.json is missing"),
        ({"config.json": json.dumps({"model_type": "whisper", "sampling_rate": 16000})}, "model_type"),
        ({"config.json": json.dumps({"model_type": "vits", "sampling_rate": 22050})}, "sampling_rate"),
        ({"model.safetensors": None}, "model.safetensors"),
        ({"vocab.json": None}, "vocab.json"),
        ({"tokenizer_config.json": None}, "tokenizer_config.json"),
        ({tu.MARKER_FILE: None}, tu.MARKER_FILE),
        ({tu.MARKER_FILE: json.dumps({"kind": "asr", "merged": True, "base": "b", "sample_rate": 16000})}, "kind 'tts'"),
        ({"adapter_config.json": "{}"}, "adapter"),
        ({tu.MARKER_FILE: "not json"}, "not valid JSON"),
    ],
)
def test_check_saved_refuses(tmp_path, over, needle):
    with pytest.raises(tu.SavedModelError, match=needle):
        tu.check_saved(_saved(tmp_path, **over))


def test_loss_line_is_the_canonical_form():
    assert tu.loss_line("loss", 1.23456, 10) == "{'loss': 1.2346, 'step': 10}"
    assert tu.loss_line("loss", float("nan"), 1) is None
    assert tu.loss_line("loss", "x", 1) is None
