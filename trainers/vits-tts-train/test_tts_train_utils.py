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
