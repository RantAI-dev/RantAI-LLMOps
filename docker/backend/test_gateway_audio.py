"""Tests for the gateway in front of the speech server (multipart /v1/audio/transcriptions).

Run: python docker/backend/test_gateway_audio.py   (stdlib only; starts a stub upstream and the gateway)
"""
import glob
import importlib
import json
import os
import socket
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
KEY = "k-test-123456789012"
BOUNDARY = "----rantaiTestBoundary7MA4YWxkTrZu0gW"
# Not valid UTF-8 and with a marker we can search for: this stands in for the audio bytes.
AUDIO = b"RIFF\xff\xfe\x00\x80AUDIO-MARKER-DO-NOT-LOG\x00\x01\x02\xfa\xfb" * 40


class Upstream(BaseHTTPRequestHandler):
    seen = []  # (path, content-type, raw body)

    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", 0) or 0))
        Upstream.seen.append((self.path, self.headers.get("Content-Type", ""), body))
        # What vLLM answers for a transcription: no `usage`, no `choices`.
        reply = json.dumps({"text": "halo dunia"}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(reply)))
        self.end_headers()
        self.wfile.write(reply)

    def do_GET(self):
        reply = json.dumps({"object": "list", "data": [{"id": "whisper-small"}]}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(reply)))
        self.end_headers()
        self.wfile.write(reply)

    def log_message(self, *a):
        pass


def start(handler):
    srv = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def gateway(**env):
    up = start(Upstream)
    Upstream.seen.clear()
    for k in ("GATEWAY_POST_PATHS", "GATEWAY_ALLOWED_MODELS", "GATEWAY_API_KEYS", "GATEWAY_CONFIG_FILE", "GATEWAY_ENGINE",
              "GATEWAY_MAX_BODY_BYTES", "GATEWAY_TRACE_FILE", "GATEWAY_BODY_LOG_DIR"):
        os.environ.pop(k, None)
    os.environ.update({"GATEWAY_UPSTREAM": f"http://127.0.0.1:{up.server_address[1]}", "GATEWAY_API_KEYS": KEY,
                       "GATEWAY_POST_PATHS": "/v1/audio/transcriptions", **env})
    import gateway as gw

    gw = importlib.reload(gw)
    return start(gw.Handler).server_address[1]


def multipart(fields, audio=AUDIO):
    """A multipart/form-data body like the one the BFF (and curl -F) sends: text fields, then the file."""
    out = b""
    for name, value in fields.items():
        out += f'--{BOUNDARY}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode()
    if audio is not None:
        out += (f'--{BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="audio.wav"\r\n'
                f"Content-Type: audio/wav\r\n\r\n").encode() + audio + b"\r\n"
    return out + f"--{BOUNDARY}--\r\n".encode()


def post(port, path, body, content_type=f"multipart/form-data; boundary={BOUNDARY}", key=KEY):
    h = {"Content-Type": content_type}
    if key:
        h["Authorization"] = f"Bearer {key}"
    r = urllib.request.Request(f"http://127.0.0.1:{port}{path}", data=body, method="POST", headers=h)
    try:
        with urllib.request.urlopen(r, timeout=10) as x:
            return x.status, json.loads(x.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read())


def test_multipart_model_is_read():
    port = gateway(GATEWAY_ALLOWED_MODELS="whisper-small")
    body = multipart({"model": "whisper-small", "language": "id", "response_format": "json"})
    status, reply = post(port, "/v1/audio/transcriptions", body)
    assert (status, reply) == (200, {"text": "halo dunia"})
    path, ctype, raw = Upstream.seen[-1]
    assert path == "/v1/audio/transcriptions"
    # forwarded byte for byte, with the boundary the client chose
    assert raw == body and ctype == f"multipart/form-data; boundary={BOUNDARY}"
    assert AUDIO in raw


def test_multipart_model_not_allowed_403():
    port = gateway(GATEWAY_ALLOWED_MODELS="whisper-small")
    n = len(Upstream.seen)
    status, reply = post(port, "/v1/audio/transcriptions", multipart({"model": "nope"}))
    assert status == 403 and reply["error"]["type"] == "model_not_allowed"
    # no model field at all is also not on the allowlist
    assert post(port, "/v1/audio/transcriptions", multipart({"language": "id"}))[0] == 403
    # a file whose own part is called "model" is not a model name
    odd = (f'--{BOUNDARY}\r\nContent-Disposition: form-data; name="model"; filename="whisper-small"\r\n\r\nx\r\n--{BOUNDARY}--\r\n').encode()
    assert post(port, "/v1/audio/transcriptions", odd)[0] == 403
    assert len(Upstream.seen) == n  # nothing reached the speech server


def test_no_key_401():
    port = gateway()
    body = multipart({"model": "whisper-small"})
    assert post(port, "/v1/audio/transcriptions", body, key=None)[0] == 401
    assert post(port, "/v1/audio/transcriptions", body, key="wrong")[0] == 401
    assert Upstream.seen == []


def test_path_not_in_post_paths_404():
    port = gateway()
    body = multipart({"model": "whisper-small"})
    assert post(port, "/v1/audio/translations", body)[0] == 404
    assert post(port, "/v1/audio/speech", body)[0] == 404
    assert Upstream.seen == []
    assert post(port, "/v1/audio/transcriptions", body)[0] == 200


def _raw(port, head):
    with socket.create_connection(("127.0.0.1", port), timeout=10) as s:
        s.sendall(head)
        data = s.recv(4096).decode("latin-1")
    return int(data.split(" ", 2)[1])


def test_body_over_max_413():
    port = gateway(GATEWAY_MAX_BODY_BYTES="1000")
    head = (f"POST /v1/audio/transcriptions HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer {KEY}\r\n"
            f"Content-Type: multipart/form-data; boundary={BOUNDARY}\r\n").encode()
    assert _raw(port, head + b"Content-Length: 99999999\r\n\r\n") == 413
    assert Upstream.seen == []
    # a body under the cap still passes
    assert post(port, "/v1/audio/transcriptions", multipart({"model": "m"}, audio=b"\x00" * 100))[0] == 200


def test_json_chat_unchanged():
    port = gateway(GATEWAY_ALLOWED_MODELS="m1")
    body = json.dumps({"model": "m1", "messages": [{"role": "user", "content": "hi"}]}).encode()
    assert post(port, "/v1/chat/completions", body, content_type="application/json")[0] == 200
    path, ctype, raw = Upstream.seen[-1]
    assert (path, ctype, raw) == ("/v1/chat/completions", "application/json", body)
    bad = json.dumps({"model": "other"}).encode()
    assert post(port, "/v1/chat/completions", bad, content_type="application/json")[0] == 403
    # a JSON body sent to the audio path still has its model read as JSON
    assert post(port, "/v1/audio/transcriptions", json.dumps({"model": "m1"}).encode(), content_type="application/json")[0] == 200
    assert post(port, "/v1/audio/transcriptions", json.dumps({"model": "zz"}).encode(), content_type="application/json")[0] == 403


def test_body_log_has_no_audio_bytes():
    d = os.path.join(tempfile.mkdtemp(), "logs")
    port = gateway(GATEWAY_BODY_LOG_DIR=d)
    body = multipart({"model": "whisper-small", "language": "id"})
    assert post(port, "/v1/audio/transcriptions", body)[0] == 200
    (f,) = glob.glob(os.path.join(d, "bodies-*.jsonl"))
    raw = open(f, "rb").read()
    assert b"AUDIO-MARKER" not in raw and b"RIFF" not in raw
    rec = json.loads(raw.splitlines()[0])
    import hashlib

    assert rec["request"] == {"multipart": True, "bytes": len(body), "sha256": hashlib.sha256(body).hexdigest(), "model": "whisper-small"}
    assert rec["reply"] == {"text": "halo dunia"} and rec["path"] == "/v1/audio/transcriptions" and rec["status"] == "ok"


def test_reply_without_usage_is_traced():
    d = tempfile.mkdtemp()
    trace = os.path.join(d, "inference-log.jsonl")
    port = gateway(GATEWAY_TRACE_FILE=trace)
    assert post(port, "/v1/audio/transcriptions", multipart({"model": "whisper-small"}))[0] == 200
    deadline = time.time() + 5
    while not os.path.exists(trace) and time.time() < deadline:
        time.sleep(0.05)
    (line,) = open(trace, encoding="utf-8").read().splitlines()
    event = json.loads(line)
    assert event["model"] == "whisper-small" and event["status"] == "ok"
    assert event["tokens"] == 0 and event["promptTokens"] == 0 and event["completionTokens"] == 0


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for fn in fns:
        fn()
    print(f"{len(fns)} tests ok")
