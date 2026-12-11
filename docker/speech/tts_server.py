"""RantAI text-to-speech server: OpenAI-style `POST /v1/audio/speech` for one to three VITS (MMS-TTS) models.

Run by the deployer as `python3 -c "$TTS_SERVER_PY"` inside the vLLM image (torch and transformers are already there),
and by the tests as a module. Only the standard library is imported at the top: torch and transformers are imported
in `load_models()` / `main()`, so the request logic is unit-tested without them (docker/speech/test_tts_server.py).

Environment: TTS_MODELS (JSON list of {"name", "path"}, 1-3 entries; path is a Hugging Face id or a model under
/root/.transformerlab), TTS_PORT (8300), TTS_DEVICE (cpu|cuda), TTS_THREADS (4), TTS_MAX_CHARS (1000), HF_TOKEN (optional).

API (K5 in docs/RENCANA-TTS.md):
  GET  /health            {"status":"ok","models":[...]} once every model is loaded, 503 while loading
  GET  /v1/models         OpenAI model list
  POST /v1/audio/speech   {model, input, voice?, response_format?: "wav", speed?: 0.5-2, seed?: int}
                          -> audio/wav (PCM16 mono) + X-Audio-Seconds, X-Synth-Ms, X-Dropped-Chars
The text of a request is never logged.
"""

import json
import os
import re
import struct
import sys
import threading
import time
import unicodedata
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# BEGIN shared text functions (verbatim from trainers/vits-tts-train/tts_train_utils.py; test_tts_server.py checks it)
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
# END shared text functions

MAX_BODY_BYTES = 64 * 1024
MAX_MODELS = 3
GAP_SECONDS = 0.15
SPEED_MIN, SPEED_MAX = 0.5, 2.0
SEED_MAX = 2**31 - 1
MODEL_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
HF_MODEL_RE = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")
TL_MODEL_PATH_RE = re.compile(
    r"^/root/\.transformerlab/orgs/[A-Za-z0-9._-]+/workspace/experiments/[A-Za-z0-9._-]+/jobs/[A-Za-z0-9-]+/models/[A-Za-z0-9._-]+$"
)


class RequestError(Exception):
    """An error with the HTTP status and the OpenAI-style error type the client gets."""

    def __init__(self, status, etype, message):
        super().__init__(message)
        self.status, self.etype, self.message = status, etype, message


def parse_models_env(raw):
    """TTS_MODELS -> [(name, path)]. Rejects more than 3 models, duplicate or invalid names and paths outside a
    Hugging Face id or /root/.transformerlab/.../models/<dir>."""
    try:
        items = json.loads(raw or "")
    except ValueError as e:
        raise ValueError("TTS_MODELS is not valid JSON") from e
    if not isinstance(items, list) or not 1 <= len(items) <= MAX_MODELS:
        raise ValueError(f"TTS_MODELS must be a list of 1 to {MAX_MODELS} models")
    out, seen = [], set()
    for item in items:
        name = item.get("name") if isinstance(item, dict) else None
        path = item.get("path") if isinstance(item, dict) else None
        if not isinstance(name, str) or not MODEL_NAME_RE.match(name):
            raise ValueError(f"invalid model name: {name!r}")
        if name in seen:
            raise ValueError(f"duplicate model name: {name}")
        if not isinstance(path, str) or ".." in path or not (HF_MODEL_RE.match(path) or TL_MODEL_PATH_RE.match(path)):
            raise ValueError(f"model path must be a Hugging Face id or a model under /root/.transformerlab: {path!r}")
        seen.add(name)
        out.append((name, path))
    return out


def validate_speech_request(body, names, max_chars=1000):
    """The JSON body of POST /v1/audio/speech -> dict(model, text, speed, seed). Raises RequestError."""
    if not isinstance(body, dict):
        raise RequestError(400, "invalid_request_error", "The request body must be a JSON object")
    model = body.get("model")
    if not isinstance(model, str) or not model.strip():
        raise RequestError(400, "invalid_request_error", "`model` is required")
    if model.strip() not in names:
        raise RequestError(404, "model_not_found", f'The model "{model}" is not served. Served: {", ".join(names)}')
    text = body.get("input")
    if not isinstance(text, str) or not text.strip():
        raise RequestError(400, "invalid_request_error", "`input` must be a non-empty string")
    text = text.strip()
    if len(text) > max_chars:
        raise RequestError(413, "invalid_request_error", f"`input` is {len(text)} characters; the limit is {max_chars}")
    fmt = body.get("response_format")
    if fmt not in (None, "", "wav"):
        raise RequestError(400, "unsupported_format", "Only response_format \"wav\" is supported")
    speed = body.get("speed", 1.0)
    if isinstance(speed, bool) or not isinstance(speed, (int, float)) or not SPEED_MIN <= speed <= SPEED_MAX:
        raise RequestError(400, "invalid_request_error", f"`speed` must be a number between {SPEED_MIN} and {SPEED_MAX}")
    seed = body.get("seed", 0)
    if isinstance(seed, bool) or not isinstance(seed, int) or not 0 <= seed <= SEED_MAX:
        raise RequestError(400, "invalid_request_error", f"`seed` must be an integer between 0 and {SEED_MAX}")
    # `voice` is accepted and ignored: every model here has one speaker.
    return {"model": model.strip(), "text": text, "speed": float(speed), "seed": seed}


def float_to_wav_bytes(samples, sample_rate):
    """Mono float samples (clipped to -1..1) -> a PCM16 WAV file as bytes. Accepts a list or a numpy array."""
    try:
        import numpy as np  # present in the image; the fallback keeps the unit tests free of it

        arr = np.clip(np.asarray(samples, dtype=np.float32), -1.0, 1.0)
        pcm = (arr * 32767.0).round().astype("<i2").tobytes()
    except ImportError:
        pcm = b"".join(struct.pack("<h", int(round(max(-1.0, min(1.0, float(x))) * 32767.0))) for x in samples)
    header = (
        b"RIFF" + struct.pack("<I", 36 + len(pcm)) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 1, sample_rate, sample_rate * 2, 2, 16)
        + b"data" + struct.pack("<I", len(pcm))
    )
    return header + pcm


class Backend:
    """What the request logic needs from one loaded model: its tokenizer vocabulary, sample rate and a `speak` call."""

    def __init__(self, vocab, sample_rate, speak):
        self.vocab, self.sample_rate, self._speak = vocab, sample_rate, speak

    def speak(self, text, speed, seed):
        return self._speak(text, speed, seed)


class Engine:
    def __init__(self, backends=None, max_chars=1000):
        self.backends = backends if backends is not None else {}
        self.max_chars = max_chars
        self.ready = False
        self.lock = threading.Lock()  # one synthesis at a time: the model object is shared and the CPU is the limit

    def names(self):
        return list(self.backends)

    def synthesize(self, req):
        """-> (wav bytes, audio seconds, synth ms, dropped characters). Raises RequestError."""
        backend = self.backends[req["model"]]
        started = time.monotonic()
        pieces, dropped = [], 0
        for chunk in split_sentences(req["text"]):
            text, lost = normalize_text_id(chunk, backend.vocab)
            dropped += lost
            if text:
                pieces.append(text)
        if not pieces:
            raise RequestError(400, "invalid_request_error", "The text has nothing that can be spoken (only characters this voice does not know)")
        gap = [0.0] * int(GAP_SECONDS * backend.sample_rate)
        samples = []
        with self.lock:
            for i, text in enumerate(pieces):
                if i:
                    samples.extend(gap)
                samples.extend(backend.speak(text, req["speed"], req["seed"]))
        wav = float_to_wav_bytes(samples, backend.sample_rate)
        return wav, len(samples) / backend.sample_rate, int((time.monotonic() - started) * 1000), dropped


def make_handler(engine):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        server_version = "rantai-tts"

        def log_message(self, fmt, *args):  # method, path and status only: never the request text
            sys.stderr.write("%s %s\n" % (self.address_string(), fmt % args if args else fmt))

        def _json(self, status, payload, headers=None):
            raw = json.dumps(payload).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            for k, v in (headers or {}).items():
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(raw)

        def _error(self, status, etype, message):
            self._json(status, {"error": {"message": message, "type": etype}})

        def do_GET(self):
            path = self.path.split("?", 1)[0]
            if path == "/health":
                if engine.ready:
                    return self._json(200, {"status": "ok", "models": engine.names()})
                return self._json(503, {"status": "loading", "models": []})
            if path == "/v1/models":
                data = [{"id": n, "object": "model", "owned_by": "rantai"} for n in engine.names()]
                return self._json(200, {"object": "list", "data": data})
            self._error(404, "not_found", "Not found")

        def do_POST(self):
            path = self.path.split("?", 1)[0]
            if path != "/v1/audio/speech":
                return self._error(404, "not_found", "Not found")
            try:
                length = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                length = -1
            if length < 0:
                return self._error(400, "invalid_request_error", "Content-Length is required")
            if length > MAX_BODY_BYTES:
                self.close_connection = True
                return self._error(413, "invalid_request_error", f"The request body is larger than {MAX_BODY_BYTES // 1024} KB")
            raw = self.rfile.read(length)
            if not engine.ready:
                return self._error(503, "engine_loading", "The models are still loading")
            try:
                try:
                    body = json.loads(raw.decode("utf-8"))
                except ValueError:
                    raise RequestError(400, "invalid_request_error", "The request body is not valid JSON")
                req = validate_speech_request(body, engine.names(), engine.max_chars)
                wav, seconds, ms, dropped = engine.synthesize(req)
            except RequestError as e:
                return self._error(e.status, e.etype, e.message)
            except Exception as e:  # a model failure must not kill the server
                sys.stderr.write("synthesis failed: %s: %s\n" % (type(e).__name__, str(e)[:200]))
                return self._error(500, "synthesis_failed", "The model could not speak this text")
            self.send_response(200)
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Content-Length", str(len(wav)))
            self.send_header("X-Audio-Seconds", f"{seconds:.3f}")
            self.send_header("X-Synth-Ms", str(ms))
            self.send_header("X-Dropped-Chars", str(dropped))
            self.end_headers()
            self.wfile.write(wav)

    return Handler


def load_models(specs, device, threads):
    """Load every VITS model and wrap it as a Backend. Imports torch and transformers here, not at the top."""
    import torch
    from transformers import VitsModel, VitsTokenizer

    torch.set_num_threads(threads)
    backends = {}
    for name, path in specs:
        print(f"loading {name} from {path} on {device}", flush=True)
        t0 = time.monotonic()
        tokenizer = VitsTokenizer.from_pretrained(path)
        model = VitsModel.from_pretrained(path).to(device).eval()
        vocab = set(tokenizer.get_vocab())

        def speak(text, speed, seed, model=model, tokenizer=tokenizer):
            inputs = tokenizer(text, return_tensors="pt").to(device)
            model.speaking_rate = speed
            torch.manual_seed(seed)
            with torch.inference_mode():
                wave = model(**inputs).waveform[0]
            return wave.float().cpu().tolist()

        backends[name] = Backend(vocab, int(model.config.sampling_rate), speak)
        print(f"loaded {name} in {time.monotonic() - t0:.1f}s", flush=True)
    return backends


def main():
    specs = parse_models_env(os.environ.get("TTS_MODELS", ""))
    port = int(os.environ.get("TTS_PORT", "8300"))
    device = os.environ.get("TTS_DEVICE", "cpu")
    if device not in ("cpu", "cuda"):
        raise SystemExit("TTS_DEVICE must be cpu or cuda")
    threads = max(1, int(os.environ.get("TTS_THREADS", "4")))
    engine = Engine(max_chars=int(os.environ.get("TTS_MAX_CHARS", "1000")))
    server = ThreadingHTTPServer(("0.0.0.0", port), make_handler(engine))
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, daemon=True).start()
    engine.backends = load_models(specs, device, threads)  # /health answers 503 until this is done
    engine.ready = True
    print(f"ready: {', '.join(engine.names())} on :{port}", flush=True)
    threading.Event().wait()


if __name__ == "__main__":
    main()
