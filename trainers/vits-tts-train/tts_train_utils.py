"""Pure helpers of the VITS text-to-speech trainer (standard library only: no torch, transformers or numpy import),
so the parts that decide whether a run is right are unit-tested on a CPU box (test_tts_train_utils.py).

  number_to_words_id, digits_to_words_id, normalize_text_id, split_sentences
                                 Indonesian text normalisation for the MMS-TTS vocabulary. THE SAME FUNCTIONS are
                                 copied verbatim into docker/speech/tts_server.py (the server cannot import from a
                                 trainer folder). Both test files read fixtures/id_numbers.json and
                                 fixtures/id_text_cases.json, so a change on one side fails the other side's test.
  (later sections)               parameters, row filtering, split, marker and saved-model check.

Text rules (K8 in docs/RENCANA-TTS.md). MMS-TTS Indonesian has a 35-symbol vocabulary with NO digits that matter
(its `vocab.json` lists 0 1 2 4 5 6 and no 3 7 8 9), no punctuation except `-` `'` `—`, and no `q` or `x`. A digit that
reached the tokenizer would be dropped silently ("2026" -> nothing), so every number is spoken as words first.

  * `2.500` is two thousand five hundred (Indonesian thousands dot: groups of exactly three digits), `3,5` is "tiga
    koma lima" (decimal comma), `3.14` is a decimal as well (one dot that is not a thousands group), `1.234.567,89`
    combines both. English thousands commas (`2,500`) are read as a decimal: this is an Indonesian text rule.
  * a number that starts with 0 ("007"), is longer than 9 digits, or does not parse is read digit by digit.
  * `%` -> "persen", `&` -> "dan", `Rp 25.000` -> "dua puluh lima ribu rupiah", `-5` -> "minus lima".
  * accents are stripped (é -> e), `q` -> `k`, `x` -> `ks`. Curly apostrophes become `'`.
  * a letter or number that cannot be said (another script, a stray digit) is dropped and COUNTED; punctuation and
    symbols are not counted, they become a space.
"""

from __future__ import annotations

import re
import unicodedata

# ───────────────────────────────── Indonesian numbers ─────────────────────────────────

_ONES = ["nol", "satu", "dua", "tiga", "empat", "lima", "enam", "tujuh", "delapan", "sembilan"]
MAX_SPOKEN_NUMBER = 999_999_999


def _below_1000(n: int) -> str:
    """1..999 as words ("seratus dua puluh tiga"); 0 is not spoken inside a larger number."""
    parts = []
    h, r = divmod(n, 100)
    if h == 1:
        parts.append("seratus")
    elif h > 1:
        parts.append(f"{_ONES[h]} ratus")
    if r == 10:
        parts.append("sepuluh")
    elif r == 11:
        parts.append("sebelas")
    elif 12 <= r <= 19:
        parts.append(f"{_ONES[r - 10]} belas")
    elif r >= 20:
        t, u = divmod(r, 10)
        parts.append(f"{_ONES[t]} puluh")
        if u:
            parts.append(_ONES[u])
    elif r > 0:
        parts.append(_ONES[r])
    return " ".join(parts)


def number_to_words_id(n: int) -> str:
    """0..999 999 999 as Indonesian words. 1000 is "seribu", 100 is "seratus", 1 000 000 is "satu juta"."""
    if isinstance(n, bool) or not isinstance(n, int) or n < 0 or n > MAX_SPOKEN_NUMBER:
        raise ValueError(f"number_to_words_id handles 0..{MAX_SPOKEN_NUMBER}, got {n!r}")
    if n == 0:
        return "nol"
    parts = []
    millions, rest = divmod(n, 1_000_000)
    thousands, units = divmod(rest, 1000)
    if millions:
        parts.append(f"{_below_1000(millions)} juta")
    if thousands == 1:
        parts.append("seribu")
    elif thousands:
        parts.append(f"{_below_1000(thousands)} ribu")
    if units:
        parts.append(_below_1000(units))
    return " ".join(parts)


def digits_to_words_id(digits: str) -> str:
    """"007" -> "nol nol tujuh" (each ASCII digit by name)."""
    return " ".join(_ONES[int(c)] for c in digits if "0" <= c <= "9")


def _integer_part_words(digits: str) -> str:
    """An integer written with plain digits: as a number, or digit by digit when it has a leading zero or is too long."""
    if len(digits) > 1 and digits[0] == "0":
        return digits_to_words_id(digits)
    if len(digits) > len(str(MAX_SPOKEN_NUMBER)):
        return digits_to_words_id(digits)
    return number_to_words_id(int(digits))


_THOUSANDS_RE = re.compile(r"^[0-9]{1,3}(?:\.[0-9]{3})+(?:,[0-9]+)?$")
_NUMBER_RE = re.compile(r"[0-9]+(?:[.,][0-9]+)*")
_RUPIAH_RE = re.compile(r"\brp\.?\s*([0-9]+(?:[.,][0-9]+)*)")
_MINUS_RE = re.compile(r"(?<![\w-])-(?=[0-9])")


def _number_token_words(token: str) -> str:
    """Words for one numeric token as written in Indonesian text (see the module docstring)."""
    if re.fullmatch(r"[0-9]+", token):
        return _integer_part_words(token)
    if _THOUSANDS_RE.match(token):
        whole, _, frac = token.partition(",")
        words = _integer_part_words(whole.replace(".", ""))
        return f"{words} koma {digits_to_words_id(frac)}" if frac else words
    m = re.fullmatch(r"([0-9]+)[.,]([0-9]+)", token)
    if m:  # one separator that is not a thousands group: a decimal
        return f"{_integer_part_words(m.group(1))} koma {digits_to_words_id(m.group(2))}"
    # "1.2.3", "1,2,3": say each part on its own
    return " ".join(_integer_part_words(p) for p in re.split(r"[.,]", token) if p)


def _speak_numbers(text: str) -> str:
    text = _RUPIAH_RE.sub(lambda m: f" {_number_token_words(m.group(1))} rupiah ", text)
    text = _MINUS_RE.sub(" minus ", text)

    def spoken(m: "re.Match[str]") -> str:
        words = _number_token_words(m.group(0))
        # "ke-2" stays one word ("ke-dua"): no space after a hyphen that follows a letter
        glued = m.start() >= 2 and m.string[m.start() - 1] == "-" and m.string[m.start() - 2].isalpha()
        return f"{'' if glued else ' '}{words} "

    return _NUMBER_RE.sub(spoken, text)


# ───────────────────────────────── text normalisation ─────────────────────────────────

_APOSTROPHES = str.maketrans({"’": "'", "‘": "'", "`": "'", "´": "'", "ʼ": "'"})
_LETTER_MAP = {"q": "k", "x": "ks"}


def normalize_text_id(text: str, vocab) -> "tuple[str, int]":
    """Indonesian text -> the string the tokenizer is given, and how many letters/numbers had to be dropped.

    `vocab` is the set (or string) of characters the tokenizer knows (`vocab.json` keys). Everything else is
    removed: whitespace and punctuation become a single space and are not counted; a letter or number that is not
    in the vocabulary after the mappings is dropped and counted. The result is lower case, single-spaced, trimmed."""
    s = unicodedata.normalize("NFKC", text).lower().translate(_APOSTROPHES)
    s = s.replace("%", " persen ").replace("&", " dan ")
    s = _speak_numbers(s)
    # strip accents (é -> e) but keep characters that have their own vocabulary entry
    decomposed = unicodedata.normalize("NFKD", s)
    out = []
    dropped = 0
    for ch in decomposed:
        if unicodedata.combining(ch):
            continue
        ch = _LETTER_MAP.get(ch, ch)
        for c in ch:
            if c in "_—":  # in the vocabulary, but pad / dash symbols: treated as punctuation
                out.append(" ")
            elif c in vocab and not c.isspace():
                out.append(c)
            elif c.isspace():
                out.append(" ")
            elif unicodedata.category(c)[0] in ("L", "N"):
                dropped += 1
                out.append(" ")
            else:
                out.append(" ")
    joined = "".join(out)
    # a hyphen or apostrophe stays only between two letters ("ke-dua", "don't"); at a word edge it is a space
    joined = re.sub(r"(?<![a-z])[-']|[-'](?![a-z])", " ", joined)
    return re.sub(r" {2,}", " ", joined).strip(), dropped


# ───────────────────────────────── sentences ─────────────────────────────────

MAX_CHUNK_CHARS = 400
_SENTENCE_END_RE = re.compile(r"(?<=[.!?;:…])\s+|\n+")


def split_sentences(text: str, max_chars: int = MAX_CHUNK_CHARS) -> "list[str]":
    """Split RAW text (before normalisation: punctuation is still there) into chunks of at most `max_chars`.

    Sentences end at . ! ? ; : or a line break (followed by a space or the end, so `2.500` is not split). A sentence
    longer than the limit is cut at its last comma before the limit, else at its last space, else hard. Each
    chunk is synthesised on its own (a natural pause between them); an empty or blank result is an empty list."""
    if max_chars < 1:
        raise ValueError("max_chars must be at least 1")
    chunks: list[str] = []
    for sentence in _SENTENCE_END_RE.split(text):
        rest = sentence.strip()
        while len(rest) > max_chars:
            window = rest[:max_chars]
            cut = max(window.rfind(", "), window.rfind(","))
            if cut < max_chars // 4:  # a comma too early makes a tiny chunk: prefer the last space
                cut = window.rfind(" ")
            if cut <= 0:
                cut = max_chars - 1  # no break at all: hard cut
            head, rest = rest[: cut + 1].strip(), rest[cut + 1 :].strip()
            if head:
                chunks.append(head)
        if rest:
            chunks.append(rest)
    return chunks
