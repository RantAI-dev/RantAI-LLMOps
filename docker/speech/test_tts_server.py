"""Tests of docker/speech/tts_server.py. Run: python -m pytest docker/speech (no torch or transformers needed).

The fixtures are shared with the trainer (trainers/vits-tts-train/fixtures): the number and text rules are copied
verbatim into the server, and one of the tests below compares the two copies.
"""

import json
import os
import re
import struct
import sys
import threading
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

import pytest

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)

import tts_server as ts  # noqa: E402

FIX = os.path.join(ROOT, "trainers", "vits-tts-train", "fixtures")


def _load(name):
    with open(os.path.join(FIX, name), encoding="utf-8") as f:
        return json.load(f)


NUMBERS = _load("id_numbers.json")
TEXT = _load("id_text_cases.json")
VOCAB = set(TEXT["vocab"])


def test_number_to_words_matches_fixture():
    for n, words in NUMBERS["cases"]:
        assert ts.number_to_words_id(n) == words, n
    for n in NUMBERS["rejects"]:
        with pytest.raises(ValueError):
            ts.number_to_words_id(n)


def test_normalize_text_id():
    for case in TEXT["normalize"]:
        assert ts.normalize_text_id(case["input"], VOCAB) == (case["text"], case["dropped"]), case["input"]


def test_split_sentences_caps_400():
    for case in TEXT["split"]:
        assert ts.split_sentences(case["input"], case["max"]) == case["chunks"], case["input"]
    long = ("kata " * 300).strip()
    chunks = ts.split_sentences(long)
    assert len(chunks) >= 4 and all(len(c) <= 400 for c in chunks)
    assert ts.split_sentences("   \n  ") == []


def _shared_block(source):
    start = source.index("# ───────────────────────────────── Indonesian numbers")
    sentences = source.index("# ───────────────────────────────── sentences")
    nxt = source.find("\n# ─────", sentences + 10)
    return source[start : nxt if nxt != -1 else len(source)].rstrip()


def test_text_functions_are_a_verbatim_copy_of_the_trainer_helpers():
    with open(os.path.join(ROOT, "trainers", "vits-tts-train", "tts_train_utils.py"), encoding="utf-8") as f:
        trainer = _shared_block(f.read())
    with open(os.path.join(HERE, "tts_server.py"), encoding="utf-8") as f:
        src = f.read()
    server = src[src.index("# BEGIN shared text functions") : src.index("# END shared text functions")]
    server = server[server.index("\n") + 1 :].rstrip()
    assert server == trainer


def test_wav_header_and_clip():
    wav = ts.float_to_wav_bytes([0.0, 0.5, -0.5, 2.0, -3.0], 16000)
    assert wav[:4] == b"RIFF" and wav[8:16] == b"WAVEfmt "
    fmt, channels, rate, byte_rate, align, bits = struct.unpack("<HHIIHH", wav[20:36])
    assert (fmt, channels, rate, byte_rate, align, bits) == (1, 1, 16000, 32000, 2, 16)
    assert wav[36:40] == b"data"
    (size,) = struct.unpack("<I", wav[40:44])
    assert size == 10 and len(wav) == 44 + 10
    assert struct.unpack("<I", wav[4:8])[0] == len(wav) - 8
    assert struct.unpack("<5h", wav[44:]) == (0, 16384, -16384, 32767, -32767)


def test_parse_models_env_rejects_four_and_duplicates():
    one = [{"name": "mms-tts-ind", "path": "facebook/mms-tts-ind"}]
    assert ts.parse_models_env(json.dumps(one)) == [("mms-tts-ind", "facebook/mms-tts-ind")]
    four = [{"name": f"m{i}", "path": "facebook/mms-tts-ind"} for i in range(4)]
    with pytest.raises(ValueError):
        ts.parse_models_env(json.dumps(four))
    with pytest.raises(ValueError):
        ts.parse_models_env(json.dumps(one + one))
    with pytest.raises(ValueError):
        ts.parse_models_env("[]")
    with pytest.raises(ValueError):
        ts.parse_models_env("not json")


def test_parse_models_env_rejects_bad_names_and_paths():
    for bad in [
        {"name": "a b", "path": "facebook/mms-tts-ind"},
        {"name": "", "path": "facebook/mms-tts-ind"},
        {"name": "ok", "path": "/etc/passwd"},
        {"name": "ok", "path": "/root/.transformerlab/../../etc/x"},
        {"name": "ok", "path": "not a repo"},
        {"name": "ok", "path": "/root/.transformerlab/orgs/a/workspace/experiments/e/jobs/1/models/m/../x"},
        {"name": "ok"},
    ]:
        with pytest.raises(ValueError):
            ts.parse_models_env(json.dumps([bad]))
    tl = "/root/.transformerlab/orgs/team-1/workspace/experiments/rantai-ft/jobs/42/models/tts_model"
    assert ts.parse_models_env(json.dumps([{"name": "ft", "path": tl}])) == [("ft", tl)]


def _err(body, names=("mms",), max_chars=1000):
    with pytest.raises(ts.RequestError) as e:
        ts.validate_speech_request(body, list(names), max_chars)
    return e.value


def test_validate_rejects_empty_long_and_bad_format():
    assert _err({"model": "mms", "input": "   "}).status == 400
    assert _err({"model": "mms"}).status == 400
    assert _err({"model": "mms", "input": 5}).status == 400
    assert _err({"model": "mms", "input": "a" * 1001}).status == 413
    assert _err({"model": "mms", "input": "halo", "response_format": "mp3"}).etype == "unsupported_format"
    assert _err({"model": "mms", "input": "halo", "speed": 3}).status == 400
    assert _err({"model": "mms", "input": "halo", "speed": 0.4}).status == 400
    assert _err({"model": "mms", "input": "halo", "speed": "1"}).status == 400
    assert _err({"model": "mms", "input": "halo", "seed": -1}).status == 400
    assert _err({"model": "mms", "input": "halo", "seed": 1.5}).status == 400
    assert _err({"model": "mms", "input": "halo", "seed": True}).status == 400
    assert _err(["x"]).status == 400
    assert _err({"model": "", "input": "halo"}).status == 400
    ok = ts.validate_speech_request({"model": "mms", "input": " halo ", "voice": "alloy", "response_format": "wav", "speed": 1.5, "seed": 7}, ["mms"])
    assert ok == {"model": "mms", "text": "halo", "speed": 1.5, "seed": 7}
    assert ts.validate_speech_request({"model": "mms", "input": "halo"}, ["mms"]) == {"model": "mms", "text": "halo", "speed": 1.0, "seed": 0}


# ── the HTTP handler with a fake model ──────────────────────────────────────────────────────────────────────────


class Fake:
    """A stand-in for a loaded VITS model: one 0.1 s tone per call, and a record of what it was asked."""

    def __init__(self):
        self.calls = []

    def speak(self, text, speed, seed):
        self.calls.append((text, speed, seed))
        return [0.25] * 1600


@pytest.fixture()
def server():
    fake = Fake()
    engine = ts.Engine({"mms": ts.Backend(VOCAB, 16000, fake.speak), "mms-ft": ts.Backend(VOCAB, 16000, fake.speak)}, max_chars=1000)
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), ts.make_handler(engine))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    yield engine, fake, f"http://127.0.0.1:{httpd.server_address[1]}"
    httpd.shutdown()
    httpd.server_close()


def _post(base, body, raw=None):
    data = raw if raw is not None else json.dumps(body).encode()
    req = urllib.request.Request(base + "/v1/audio/speech", data=data, headers={"Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return r.status, dict(r.headers), r.read()
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), e.read()


def _get(base, path):
    try:
        with urllib.request.urlopen(base + path, timeout=10) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read())


def test_health_is_503_while_loading_and_models_are_listed(server):
    engine, _, base = server
    assert _get(base, "/health")[0] == 503
    assert _post(base, {"model": "mms", "input": "halo"})[0] == 503
    engine.ready = True
    assert _get(base, "/health") == (200, {"status": "ok", "models": ["mms", "mms-ft"]})
    status, models = _get(base, "/v1/models")
    assert status == 200 and [m["id"] for m in models["data"]] == ["mms", "mms-ft"] and models["object"] == "list"


def test_unknown_model_is_404(server):
    engine, fake, base = server
    engine.ready = True
    status, _, body = _post(base, {"model": "nope", "input": "halo"})
    assert status == 404
    assert json.loads(body)["error"]["type"] == "model_not_found"
    assert fake.calls == []


def test_speech_returns_a_wav_with_timing_headers_and_joins_sentences(server):
    engine, fake, base = server
    engine.ready = True
    status, headers, body = _post(base, {"model": "mms", "input": "Selamat pagi. Harganya 2.500 rupiah!", "seed": 5, "speed": 1.25})
    assert status == 200 and headers["Content-Type"] == "audio/wav"
    assert [c[0] for c in fake.calls] == ["selamat pagi", "harganya dua ribu lima ratus rupiah"]
    assert all(c[1:] == (1.25, 5) for c in fake.calls)
    # two 0.1 s pieces and one 0.15 s gap
    assert abs(float(headers["X-Audio-Seconds"]) - 0.35) < 0.001
    assert headers["X-Dropped-Chars"] == "0" and int(headers["X-Synth-Ms"]) >= 0
    assert body[:4] == b"RIFF" and len(body) == 44 + 2 * (1600 * 2 + 2400)


def test_dropped_characters_are_counted_and_unspeakable_text_is_400(server):
    engine, fake, base = server
    engine.ready = True
    status, headers, _ = _post(base, {"model": "mms", "input": "halo 你好 dunia"})
    assert status == 200 and headers["X-Dropped-Chars"] == "2"
    assert fake.calls[0][0] == "halo dunia"
    status, _, body = _post(base, {"model": "mms", "input": "你好"})
    assert status == 400 and "nothing that can be spoken" in json.loads(body)["error"]["message"]


def test_bad_requests_get_json_errors(server):
    engine, _, base = server
    engine.ready = True
    assert _post(base, None, raw=b"{not json")[0] == 400
    assert _post(base, {"model": "mms", "input": ""})[0] == 400
    assert _post(base, {"model": "mms", "input": "a" * 1001})[0] == 413
    status, _, body = _post(base, {"model": "mms", "input": "halo", "response_format": "mp3"})
    assert status == 400 and json.loads(body)["error"]["type"] == "unsupported_format"
    status, _, body = _post(base, None, raw=b"x" * (ts.MAX_BODY_BYTES + 1))
    assert status == 413 and "error" in json.loads(body)


def test_a_model_that_raises_is_a_500_not_a_dead_server(server):
    engine, _, base = server
    engine.ready = True

    def boom(text, speed, seed):
        raise RuntimeError("secret text " + text)

    engine.backends["mms"] = ts.Backend(VOCAB, 16000, boom)
    status, _, body = _post(base, {"model": "mms", "input": "halo"})
    assert status == 500 and "secret" not in body.decode()
    assert _get(base, "/health")[0] == 200


def test_unknown_paths_are_404(server):
    _, _, base = server
    assert _get(base, "/nope")[0] == 404
    assert re.search(r"not_found", json.dumps(_get(base, "/nope")[1]))
