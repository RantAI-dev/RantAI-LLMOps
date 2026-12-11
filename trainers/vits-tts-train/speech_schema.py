"""Dataset schema for speech rows (speech recognition and text to speech). Pure stdlib: importable anywhere,
no torch / transformers / numpy.

TypeScript twin: src/lib/speech-schema.ts (the upload form and the upload routes). Keep the two in step: the
upload accepts what this accepts, so a dataset that was stored never fails here minutes into a GPU job. Both
read the same fixture, fixtures/speech_cases.jsonl (convention there: an audio path that contains "missing"
is not in the dataset), and the error messages are identical so the fixture can check a substring.

One JSONL line:

    {"audio": "audio/0001.wav", "text": "Saya pergi ke pasar kemarin sore.", "speaker": "spk03", "language": "id"}

Rules (the first failure is the reason):
  * ``audio`` is a relative path under ``audio/``: no "..", not absolute, no backslash, at most 300 characters.
    Before the browser normalises a ZIP the extension may be wav, mp3, flac, ogg, m4a or webm; what the server
    stores is always ``.wav`` (``normalized=True``).
  * ``text`` is a string with something in it after trimming, at most 1000 characters.
  * ``speaker`` and ``language`` are optional strings; ``language`` looks like "id" or "eng" (``^[a-z]{2,3}$``).
  * other keys are ignored.

Known difference from the TypeScript twin: the 1000-character limit counts code points here and UTF-16 units
there, so they only disagree for text with characters outside the Basic Multilingual Plane (emoji).
"""

from __future__ import annotations

import json
import re
from typing import Callable, Iterable, Optional

AUDIO_EXTENSIONS = ("wav", "mp3", "flac", "ogg", "m4a", "webm")
MAX_AUDIO_PATH = 300
MAX_TEXT_CHARS = 1000
MAX_INVALID_RATIO = 0.02
MIN_ROWS = 20
MIN_EVAL_ROWS = 5
MAX_PROBLEMS = 20

_SCHEME_RE = re.compile(r"^[a-z][a-z0-9+.-]+:", re.IGNORECASE)
_DRIVE_RE = re.compile(r"^[A-Za-z]:[\\/]")
_LANG_RE = re.compile(r"[a-z]{2,3}")

AudioExists = Optional[Callable[[str], bool]]


def normalize_audio_path(ref: str) -> str:
    """Relative path as looked up in the dataset: a leading "./" is not part of the name."""
    p = ref
    while p.startswith("./"):
        p = p[2:]
    return p


def audio_relpath_problem(ref: str, normalized: bool = False) -> str | None:
    """None when ``ref`` is a usable audio path; else why not (twin of audioRelpathProblem)."""
    if ref.strip() == "":
        return "is empty"
    if len(ref) > MAX_AUDIO_PATH:
        return f"is longer than {MAX_AUDIO_PATH} characters"
    if _DRIVE_RE.match(ref) or ref.startswith("/") or ref.startswith("\\"):
        return "is an absolute path"
    if _SCHEME_RE.match(ref):
        return "uses a URL scheme (use a relative path inside the dataset)"
    if "\\" in ref or "\0" in ref:
        return "has a backslash or NUL in the path"
    segments = normalize_audio_path(ref).split("/")
    if ".." in segments:
        return 'must not contain ".."'
    if any(s in ("", ".") for s in segments):
        return 'has an empty or "." path segment'
    if segments[0] != "audio" or len(segments) < 2:
        return 'must be inside the "audio/" folder'
    exts = ("wav",) if normalized else AUDIO_EXTENSIONS
    if not re.search(r"\.(" + "|".join(exts) + r")$", ref, re.IGNORECASE):
        return "must end in " + ", ".join(f".{e}" for e in exts)
    return None


def _check_row(row, audio_exists: AudioExists, normalized: bool, referenced: set | None, missing: set | None) -> str:
    if not isinstance(row, dict):
        return "row is not a JSON object"
    audio = row.get("audio")
    if not isinstance(audio, str):
        return 'needs an "audio" string'
    problem = audio_relpath_problem(audio, normalized)
    if problem:
        return f"audio {json.dumps(audio)} {problem}"
    text = row.get("text")
    if not isinstance(text, str):
        return 'needs a "text" string'
    if text.strip() == "":
        return "text is empty"
    if len(text) > MAX_TEXT_CHARS:
        return f"text is longer than {MAX_TEXT_CHARS} characters"
    if "speaker" in row and not isinstance(row["speaker"], str):
        return "speaker must be a string"
    if "language" in row:
        lang = row["language"]
        if not isinstance(lang, str) or not _LANG_RE.fullmatch(lang):
            return 'language must be a code like "id" or "en"'
    path = normalize_audio_path(audio)
    if referenced is not None:
        referenced.add(path)
    if audio_exists is not None and not audio_exists(path):
        if missing is not None:
            missing.add(path)
        return f"audio {json.dumps(audio)} is not in the dataset"
    return ""


def validate_row(row, audio_exists: AudioExists = None, normalized: bool = False) -> tuple[bool, str]:
    """(valid, why). ``why`` is "" when valid. ``audio_exists(path)`` gets the normalised relative path."""
    why = _check_row(row, audio_exists, normalized, None, None)
    return why == "", why


def validate_rows(rows: Iterable, audio_exists: AudioExists = None, normalized: bool = False) -> dict:
    """Validate rows (dicts, or JSON strings as read from a JSONL file); never raises on a bad row.

    Returns {total, valid, invalid, invalid_ratio, problems, referenced, missing}. ``line`` in a problem is the
    1-based position among the rows given.
    """
    report: dict = {"total": 0, "valid": 0, "invalid": 0, "invalid_ratio": 0.0, "problems": [], "referenced": [], "missing": []}
    referenced: set[str] = set()
    missing: set[str] = set()
    for n, row in enumerate(rows, 1):
        report["total"] += 1
        if isinstance(row, (str, bytes)):
            try:
                row = json.loads(row)
            except ValueError:
                why = "not valid JSON"
            else:
                why = _check_row(row, audio_exists, normalized, referenced, missing)
        else:
            why = _check_row(row, audio_exists, normalized, referenced, missing)
        if why == "":
            report["valid"] += 1
            continue
        report["invalid"] += 1
        if len(report["problems"]) < MAX_PROBLEMS:
            report["problems"].append({"line": n, "why": why})
    report["invalid_ratio"] = report["invalid"] / report["total"] if report["total"] else 0.0
    report["referenced"] = sorted(referenced)
    report["missing"] = sorted(missing)
    return report


def validate_jsonl_text(text: str, audio_exists: AudioExists = None, normalized: bool = False) -> dict:
    """Like validate_rows over a JSONL text, with real (1-based) file line numbers; blank lines are skipped."""
    if text.startswith("﻿"):
        text = text[1:]
    report: dict = {"total": 0, "valid": 0, "invalid": 0, "invalid_ratio": 0.0, "problems": [], "referenced": [], "missing": []}
    referenced: set[str] = set()
    missing: set[str] = set()
    for lineno, raw in enumerate(re.split(r"\r?\n", text), 1):
        line = raw.strip()
        if not line:
            continue
        report["total"] += 1
        try:
            why = _check_row(json.loads(line), audio_exists, normalized, referenced, missing)
        except ValueError:
            why = "not valid JSON"
        if why == "":
            report["valid"] += 1
            continue
        report["invalid"] += 1
        if len(report["problems"]) < MAX_PROBLEMS:
            report["problems"].append({"line": lineno, "why": why})
    report["invalid_ratio"] = report["invalid"] / report["total"] if report["total"] else 0.0
    report["referenced"] = sorted(referenced)
    report["missing"] = sorted(missing)
    return report


def dataset_problem(report: dict, min_rows: int = MIN_ROWS, max_invalid_ratio: float = MAX_INVALID_RATIO, label: str = "dataset") -> str | None:
    """Why a validated dataset cannot be trained on, or None when it can (twin of speechDatasetProblem)."""
    first = " | ".join(f"line {p['line']}: {p['why']}" for p in report["problems"][:3])
    if report["total"] == 0:
        return f"The {label} is empty"
    if report["valid"] < min_rows:
        tail = f" {first}" if first else ""
        return f"The {label} has {report['valid']} valid rows; at least {min_rows} are needed.{tail}"
    if report["invalid_ratio"] > max_invalid_ratio:
        return (
            f"{report['invalid']} of {report['total']} {label} rows are invalid "
            f"(the trainer stops above {round(max_invalid_ratio * 100)}%). {first}"
        )
    return None
