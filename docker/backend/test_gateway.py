"""Tests for gateway.py: auth, the model allowlist, and the extra POST paths.

Run: python docker/backend/test_gateway.py   (stdlib only; starts a stub upstream and the gateway)
"""
import importlib
import json
import os
import sys
import threading
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)


class Upstream(BaseHTTPRequestHandler):
    seen = []

    def _reply(self, obj):
        b = json.dumps(obj).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", 0) or 0))
        Upstream.seen.append((self.path, json.loads(body or b"{}")))
        self._reply({"upstream": self.path})

    def do_GET(self):
        self._reply({"object": "list", "data": [{"id": "decision-a"}, {"id": "decision-b"}]})

    def log_message(self, *a):
        pass


def start(handler, port=0):
    srv = ThreadingHTTPServer(("127.0.0.1", port), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def load_gateway(upstream_port, **env):
    for k in ("GATEWAY_POST_PATHS", "GATEWAY_ALLOWED_MODELS", "GATEWAY_API_KEYS", "GATEWAY_CONFIG_FILE", "GATEWAY_ENGINE", "GATEWAY_MAX_BODY_BYTES"):
        os.environ.pop(k, None)
    os.environ.update({"GATEWAY_UPSTREAM": f"http://127.0.0.1:{upstream_port}", "GATEWAY_API_KEYS": "k-test-123456789012", **env})
    import gateway
    gateway = importlib.reload(gateway)
    return gateway, start(gateway.Handler)


def call(port, method, path, body=None, key="k-test-123456789012"):
    h = {"Content-Type": "application/json"}
    if key:
        h["Authorization"] = f"Bearer {key}"
    r = urllib.request.Request(f"http://127.0.0.1:{port}{path}", data=json.dumps(body).encode() if body is not None else None, method=method, headers=h)
    try:
        with urllib.request.urlopen(r, timeout=10) as x:
            return x.status, json.loads(x.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read())


def test_systemone_is_refused_unless_listed():
    up = start(Upstream)
    _, gw = load_gateway(up.server_address[1])
    assert call(gw.server_address[1], "POST", "/v1/systemone", {"model": "decision-a"})[0] == 404
    assert call(gw.server_address[1], "POST", "/v1/chat/completions", {"model": "decision-a"})[0] == 200


def test_listed_path_is_proxied_with_key_and_allowlist():
    up = start(Upstream)
    Upstream.seen.clear()
    _, gw = load_gateway(up.server_address[1], GATEWAY_POST_PATHS="/v1/systemone", GATEWAY_ALLOWED_MODELS="decision-a")
    port = gw.server_address[1]
    assert call(port, "POST", "/v1/systemone", {"model": "decision-a", "state": "x"}, key=None)[0] == 401
    assert call(port, "POST", "/v1/systemone", {"model": "decision-a"}, key="wrong")[0] == 401
    assert call(port, "POST", "/v1/systemone", {"model": "decision-b"})[0] == 403  # not on the allowlist
    assert call(port, "POST", "/v1/systemone", {"state": "x"})[0] == 403  # no model at all
    status, body = call(port, "POST", "/v1/systemone/", {"model": "decision-a", "state": "x"})
    assert (status, body) == (200, {"upstream": "/v1/systemone/"})
    assert Upstream.seen[-1][1]["model"] == "decision-a"
    # /v1/models is filtered by the allowlist
    assert [m["id"] for m in call(port, "GET", "/v1/models")[1]["data"]] == ["decision-a"]


def test_admin_routes_are_never_reachable_even_if_listed():
    up = start(Upstream)
    _, gw = load_gateway(up.server_address[1], GATEWAY_POST_PATHS="/admin/models,/v1/admin/load,/v1/../admin,/v1/systemone")
    import gateway
    assert gateway._POST_ALLOWED[-1:] == ("/v1/systemone",)
    port = gw.server_address[1]
    for path in ("/admin/models", "/v1/admin/load", "/admin/models/x"):
        assert call(port, "POST", path, {"model": "m"})[0] == 404
    assert call(port, "GET", "/admin/models")[0] == 404


def _raw(port, head):
    """Send raw request bytes (bad Content-Length cannot be made with urllib) and return the status."""
    import socket

    with socket.create_connection(("127.0.0.1", port), timeout=10) as s:
        s.sendall(head)
        data = s.recv(4096).decode("latin-1")
    return int(data.split(" ", 2)[1])


def test_unsafe_bodies_are_refused_before_reading():
    up = start(Upstream)
    _, gw = load_gateway(up.server_address[1], GATEWAY_POST_PATHS="/v1/systemone", GATEWAY_MAX_BODY_BYTES="1000")
    port = gw.server_address[1]
    auth = b"Authorization: Bearer k-test-123456789012\r\n"
    base = b"POST /v1/systemone HTTP/1.1\r\nHost: x\r\n" + auth
    assert _raw(port, base + b"Content-Length: -5\r\n\r\n") == 400
    assert _raw(port, base + b"Content-Length: 99999999\r\n\r\n") == 413
    assert _raw(port, base + b"Transfer-Encoding: chunked\r\n\r\n0\r\n\r\n") == 411
    # under the cap it still works
    assert call(port, "POST", "/v1/systemone", {"model": "decision-a", "state": "x"})[0] == 200


class ErrorUpstream(Upstream):
    def do_POST(self):
        b = json.dumps({"error": {"message": "model 'x' is busy", "type": "busy"}}).encode()
        self.send_response(503)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)


def test_upstream_json_errors_pass_through_with_their_type():
    up = start(ErrorUpstream)
    _, gw = load_gateway(up.server_address[1], GATEWAY_POST_PATHS="/v1/systemone")
    status, body = call(gw.server_address[1], "POST", "/v1/systemone", {"model": "x", "state": "s"})
    assert status == 503 and body == {"error": {"message": "model 'x' is busy", "type": "busy"}}


class SglangUpstream(Upstream):
    """SGLang's /v1/models: the base, then adapters carrying `parent`."""
    served = ["ask"]

    def do_GET(self):
        self._reply({"object": "list", "data": [{"id": "base"}] + [{"id": a, "parent": "base"} for a in SglangUpstream.served]})


def test_sglang_names_are_mapped_and_unknown_names_refused():
    up = start(SglangUpstream)
    SglangUpstream.served = ["ask"]
    Upstream.seen.clear()
    _, gw = load_gateway(up.server_address[1], GATEWAY_ENGINE="sglang")
    port = gw.server_address[1]
    for sent, upstream in (("ask", "base:ask"), ("base:ask", "base:ask"), ("base", "base")):
        assert call(port, "POST", "/v1/chat/completions", {"model": sent, "messages": []})[0] == 200
        assert Upstream.seen[-1][1]["model"] == upstream, (sent, Upstream.seen[-1])
    n = len(Upstream.seen)
    for bad in ("nope", "base:nope", "learn"):
        status, body = call(port, "POST", "/v1/chat/completions", {"model": bad})
        assert status == 404 and body["error"]["type"] == "model_not_found", (bad, status, body)
    assert len(Upstream.seen) == n  # refused names never reach SGLang (it would answer with the base)
    # An adapter loaded after the cache was filled is found by the forced re-read.
    SglangUpstream.served = ["ask", "learn"]
    assert call(port, "POST", "/v1/chat/completions", {"model": "learn"})[0] == 200
    assert Upstream.seen[-1][1]["model"] == "base:learn"


def test_sglang_allowlist_uses_the_client_name():
    up = start(SglangUpstream)
    SglangUpstream.served = ["ask", "learn"]
    _, gw = load_gateway(up.server_address[1], GATEWAY_ENGINE="sglang", GATEWAY_ALLOWED_MODELS="base,ask")
    port = gw.server_address[1]
    assert call(port, "POST", "/v1/chat/completions", {"model": "base:ask"})[0] == 200
    assert call(port, "POST", "/v1/chat/completions", {"model": "learn"})[0] == 403
    assert call(port, "POST", "/v1/chat/completions", {"model": "base:learn"})[0] == 403


class PeregrineUpstream(Upstream):
    """Peregrine serves one model (its alias) and would answer any name with it."""
    alias = "qwen3-1.7b"

    def do_GET(self):
        self._reply({"object": "list", "data": [{"id": PeregrineUpstream.alias, "object": "model"}]})


def test_peregrine_refuses_names_it_does_not_serve():
    up = start(PeregrineUpstream)
    PeregrineUpstream.alias = "qwen3-1.7b"
    Upstream.seen.clear()
    _, gw = load_gateway(up.server_address[1], GATEWAY_ENGINE="peregrine")
    port = gw.server_address[1]
    assert call(port, "POST", "/v1/chat/completions", {"model": "qwen3-1.7b", "messages": []})[0] == 200
    assert Upstream.seen[-1][1]["model"] == "qwen3-1.7b"
    n = len(Upstream.seen)
    status, body = call(port, "POST", "/v1/chat/completions", {"model": "gpt-4"})
    assert status == 404 and body["error"]["type"] == "model_not_found"
    assert len(Upstream.seen) == n
    # After a model switch the new alias is found by the forced re-read, and the old one is refused.
    PeregrineUpstream.alias = "rantai-ask-ab12cd34"
    assert call(port, "POST", "/v1/chat/completions", {"model": "rantai-ask-ab12cd34"})[0] == 200
    assert call(port, "POST", "/v1/chat/completions", {"model": "qwen3-1.7b"})[0] == 404


def test_other_engines_pass_names_through():
    up = start(SglangUpstream)
    Upstream.seen.clear()
    _, gw = load_gateway(up.server_address[1])
    assert call(gw.server_address[1], "POST", "/v1/chat/completions", {"model": "ask"})[0] == 200
    assert Upstream.seen[-1][1]["model"] == "ask"


def _vision_body(model, nbytes):
    """A chat request with a text part and an image_url data URL of about `nbytes` of base64."""
    import base64

    url = "data:image/jpeg;base64," + base64.b64encode(os.urandom(nbytes * 3 // 4)).decode()
    return {
        "model": model,
        "messages": [
            {"role": "system", "content": "be brief"},
            {"role": "user", "content": [{"type": "text", "text": "apa ini?"}, {"type": "image_url", "image_url": {"url": url}}]},
        ],
    }


def test_a_5mb_image_request_reaches_the_engine_intact():
    up = start(Upstream)
    Upstream.seen.clear()
    _, gw = load_gateway(up.server_address[1])
    body = _vision_body("ask", 5 * 1024 * 1024)
    assert len(json.dumps(body)) > 5 * 1024 * 1024
    assert call(gw.server_address[1], "POST", "/v1/chat/completions", body)[0] == 200
    path, seen = Upstream.seen[-1]
    assert path == "/v1/chat/completions"
    assert seen == body  # array content, the data URL and the plain-string system message are untouched


def test_sglang_rewrites_model_without_touching_array_content():
    up = start(SglangUpstream)
    SglangUpstream.served = ["ask"]
    Upstream.seen.clear()
    _, gw = load_gateway(up.server_address[1], GATEWAY_ENGINE="sglang")
    body = _vision_body("ask", 512 * 1024)
    assert call(gw.server_address[1], "POST", "/v1/chat/completions", body)[0] == 200
    seen = Upstream.seen[-1][1]
    assert seen["model"] == "base:ask"
    assert seen["messages"] == body["messages"]
    assert {k: v for k, v in seen.items() if k not in ("model", "messages")} == {}


def test_a_body_over_32mb_is_refused_before_it_is_read():
    up = start(Upstream)
    Upstream.seen.clear()
    _, gw = load_gateway(up.server_address[1])  # GATEWAY_MAX_BODY_BYTES unset: the 32 MB default
    port = gw.server_address[1]
    head = b"POST /v1/chat/completions HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer k-test-123456789012\r\n"
    assert _raw(port, head + f"Content-Length: {32 * 1024 * 1024 + 1}\r\n\r\n".encode()) == 413
    assert Upstream.seen == []
    # an image request a bit under the cap of the BFF (24 MB) is fine
    assert call(port, "POST", "/v1/chat/completions", _vision_body("ask", 1024 * 1024))[0] == 200


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for fn in fns:
        fn()
    print(f"{len(fns)} tests ok")
