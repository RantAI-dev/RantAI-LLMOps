"""Tests for speech_schema (no GPU, no torch). Run: python -m pytest trainers/whisper-asr-train/test_speech_schema.py"""

import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from speech_schema import (  # noqa: E402
    audio_relpath_problem,
    dataset_problem,
    validate_jsonl_text,
    validate_row,
    validate_rows,
)

FIXTURE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures", "speech_cases.jsonl")


def exists(path: str) -> bool:
    """The fixture's convention: an audio path that contains "missing" is not in the dataset."""
    return "missing" not in path


def fixture_cases():
    with open(FIXTURE, encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def test_schema_matches_fixture():
    """src/lib/speech-schema.test.ts reads the same file; the two validators must agree (verdict and reason)."""
    cases = fixture_cases()
    assert len(cases) > 35
    wrong = []
    n_invalid = 0
    for n, case in enumerate(cases, 1):
        meta = case if isinstance(case, dict) else {}
        expected = meta.get("_expect", "invalid")
        ok, why = validate_row(case, audio_exists=exists)
        n_invalid += expected == "invalid"
        if ("valid" if ok else "invalid") != expected:
            wrong.append((n, meta.get("_why"), expected, why))
        elif expected == "invalid" and meta.get("_error") and meta["_error"] not in why:
            wrong.append((n, meta.get("_why"), meta["_error"], why))
        elif expected == "valid" and why != "":
            wrong.append((n, meta.get("_why"), "empty reason", why))
    assert n_invalid > 20
    assert not wrong, wrong


def test_audio_path_rules():
    assert audio_relpath_problem("audio/../x.wav") and ".." in audio_relpath_problem("audio/../x.wav")
    assert audio_relpath_problem("./audio/ok.wav") is None
    assert "absolute" in audio_relpath_problem("/audio/a.wav")
    assert ".wav" in audio_relpath_problem("audio/a.mp3", normalized=True)
    assert audio_relpath_problem("audio/a.wav", normalized=True) is None


def test_language_check_is_a_full_match():
    ok, _ = validate_row({"audio": "audio/a.wav", "text": "x", "language": "id\n"})
    assert not ok  # a trailing newline must not slip past a `$` anchor


def _rows(n, bad=0):
    return [{"audio": "audio/x.wav"} if i < bad else {"audio": f"audio/{i}.wav", "text": f"kalimat {i}"} for i in range(n)]


def test_blocks_more_than_two_percent_invalid():
    over = validate_rows(_rows(100, 3))
    assert over["invalid"] == 3
    assert "3 of 100" in dataset_problem(over)
    assert dataset_problem(validate_rows(_rows(100, 2))) is None


def test_needs_a_minimum_of_valid_rows():
    assert "at least 20" in dataset_problem(validate_rows(_rows(10)))
    assert dataset_problem(validate_rows(_rows(10)), min_rows=5, label="eval file") is None
    assert "empty" in dataset_problem(validate_rows([]))


def test_jsonl_text_reports_real_line_numbers_and_missing():
    text = "\n".join(json.dumps(r) for r in _rows(2)) + "\nnot json\n" + json.dumps({"audio": "audio/missing.wav", "text": "x"})
    r = validate_jsonl_text(text, audio_exists=exists)
    assert [p["line"] for p in r["problems"]] == [3, 4]
    assert r["problems"][0]["why"] == "not valid JSON"
    assert r["missing"] == ["audio/missing.wav"]


def test_json_strings_are_parsed_by_validate_rows():
    r = validate_rows(['{"audio": "audio/a.wav", "text": "x"}', "oops"])
    assert (r["valid"], r["invalid"]) == (1, 1)
