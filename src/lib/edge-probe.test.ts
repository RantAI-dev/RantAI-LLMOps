// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { isBlockedHost, isBlockedIp, probeEdge, validateEdgeUrl } from "@/lib/edge-probe";

const ok = (u: string) => validateEdgeUrl(u, { allowInternal: false });

describe("validateEdgeUrl (SSRF)", () => {
  it("accepts LAN addresses and public names, normalised to scheme://host:port", () => {
    expect(ok("http://192.168.1.20:8201")).toEqual({ ok: true, url: "http://192.168.1.20:8201" });
    expect(ok(" http://10.0.0.5:8201/ ")).toEqual({ ok: true, url: "http://10.0.0.5:8201" });
    expect(ok("http://172.16.4.2:8201")).toMatchObject({ ok: true });
    expect(ok("https://edge.example.com")).toEqual({ ok: true, url: "https://edge.example.com" });
    expect(ok("http://pi-kantor:8201")).toMatchObject({ ok: true });
    expect(ok("http://[fd12:3456::1]:8201")).toMatchObject({ ok: true });
  });

  it("refuses this server, loopback, link-local and metadata addresses in every spelling", () => {
    for (const u of [
      "http://localhost:8201",
      "http://LOCALHOST.:8201",
      "http://app.localhost:8201",
      "http://127.0.0.1:8201",
      "http://127.1:8201",
      "http://2130706433:8201",
      "http://0x7f000001:8201",
      "http://0.0.0.0:8201",
      "http://169.254.169.254/",
      "http://[::1]:8201",
      "http://[::]:8201",
      "http://[::ffff:127.0.0.1]:8201",
      "http://[::ffff:7f00:1]:8201",
      "http://[fe80::1]:8201",
    ]) {
      expect(ok(u), u).toMatchObject({ ok: false });
    }
  });

  it("refuses the stack's own service names", () => {
    for (const h of ["rantai-peregrine", "rantai-deployer", "ollama", "peregrine", "vllm", "vllm4b", "sglang", "transformerlab", "deployer", "frontend", "host.docker.internal"]) {
      expect(ok(`http://${h}:8201`), h).toMatchObject({ ok: false });
    }
  });

  it("refuses credentials, other schemes, paths, queries and junk", () => {
    expect(ok("http://user:pw@192.168.1.2:8201")).toMatchObject({ ok: false });
    expect(ok("ftp://192.168.1.2")).toMatchObject({ ok: false });
    expect(ok("file:///etc/passwd")).toMatchObject({ ok: false });
    expect(ok("http://192.168.1.2:8201/v1/models")).toMatchObject({ ok: false });
    expect(ok("http://192.168.1.2:8201/?x=1")).toMatchObject({ ok: false });
    expect(ok("not a url")).toMatchObject({ ok: false });
    expect(ok("")).toMatchObject({ ok: false });
    expect(ok(undefined)).toMatchObject({ ok: false });
  });

  it("lets internal hosts through only when EDGE_ALLOW_INTERNAL says so", () => {
    expect(validateEdgeUrl("http://peregrine:8201", { allowInternal: true })).toEqual({ ok: true, url: "http://peregrine:8201" });
    expect(validateEdgeUrl("http://127.0.0.1:8201", { allowInternal: true })).toMatchObject({ ok: true });
    vi.stubEnv("EDGE_ALLOW_INTERNAL", "true");
    expect(validateEdgeUrl("http://peregrine:8201")).toMatchObject({ ok: true });
    vi.stubEnv("EDGE_ALLOW_INTERNAL", "");
    expect(validateEdgeUrl("http://peregrine:8201")).toMatchObject({ ok: false });
    vi.unstubAllEnvs();
  });

  it("classifies IP literals", () => {
    expect(isBlockedIp("10.1.2.3")).toBe(false);
    expect(isBlockedIp("192.168.0.1")).toBe(false);
    expect(isBlockedIp("8.8.8.8")).toBe(false);
    expect(isBlockedIp("127.255.255.254")).toBe(true);
    expect(isBlockedIp("169.254.1.1")).toBe(true);
    expect(isBlockedIp("::1")).toBe(true);
    expect(isBlockedIp("::ffff:127.0.0.1")).toBe(true);
    expect(isBlockedIp("::ffff:10.0.0.1")).toBe(false);
    expect(isBlockedIp("2001:db8::1")).toBe(false);
    expect(isBlockedHost("")).toBe(true);
  });
});

function reply(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("probeEdge", () => {
  const publicLookup = async () => [{ address: "203.0.113.7" }];

  it("is online with the models it serves and the health latency", async () => {
    let t = 1000;
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      t += 40;
      return String(url).endsWith("/health") ? reply({ status: "ok" }) : reply({ data: [{ id: "qwen3-1.7b" }, { id: "second" }, { nope: 1 }] });
    });
    const p = await probeEdge("http://192.168.1.20:8201", "tok", { fetchImpl: fetchImpl as never, now: () => t, allowInternal: false });
    expect(p).toMatchObject({ ok: true, models: ["qwen3-1.7b", "second"], latencyMs: 40 });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const [healthUrl, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(healthUrl).toBe("http://192.168.1.20:8201/health");
    expect(init.redirect).toBe("manual");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
    expect(fetchImpl.mock.calls[1][0]).toBe("http://192.168.1.20:8201/v1/models");
  });

  it("sends no Authorization header without a token", async () => {
    const fetchImpl = vi.fn(async () => reply({ status: "ok" }));
    await probeEdge("http://192.168.1.20:8201", undefined, { fetchImpl: fetchImpl as never });
    expect((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].headers).not.toHaveProperty("Authorization");
  });

  it("is still online when /health answers but the model list does not", async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      if (String(url).endsWith("/health")) return reply({ status: "ok" });
      throw new Error("boom");
    });
    expect(await probeEdge("http://192.168.1.20:8201", undefined, { fetchImpl: fetchImpl as never })).toMatchObject({ ok: true, models: [] });
  });

  it("is offline with a plain reason: refused, timeout, redirect, not Peregrine, HTTP error", async () => {
    const refused = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await probeEdge("http://192.168.1.20:8201", undefined, { fetchImpl: refused as never })).toMatchObject({ ok: false, models: [], error: expect.stringMatching(/Could not connect/) });

    const timeout = vi.fn(async () => {
      throw new DOMException("timed out", "TimeoutError");
    });
    expect(await probeEdge("http://192.168.1.20:8201", undefined, { fetchImpl: timeout as never })).toMatchObject({ ok: false, error: expect.stringMatching(/No answer within 3 s/) });

    const redirect = vi.fn(async () => new Response(null, { status: 302, headers: { location: "http://127.0.0.1/" } }));
    expect(await probeEdge("http://192.168.1.20:8201", undefined, { fetchImpl: redirect as never })).toMatchObject({ ok: false, error: expect.stringMatching(/redirect/) });

    const html = vi.fn(async () => new Response("<html>", { status: 200 }));
    expect(await probeEdge("http://192.168.1.20:8201", undefined, { fetchImpl: html as never })).toMatchObject({ ok: false, error: expect.stringMatching(/Peregrine/) });

    const notOk = vi.fn(async () => reply({ status: "starting" }));
    expect(await probeEdge("http://192.168.1.20:8201", undefined, { fetchImpl: notOk as never })).toMatchObject({ ok: false });

    const e404 = vi.fn(async () => reply({}, 404));
    expect(await probeEdge("http://192.168.1.20:8201", undefined, { fetchImpl: e404 as never })).toMatchObject({ ok: false, error: expect.stringMatching(/HTTP 404/) });
  });

  it("never opens a connection to a blocked address, even one a public name resolves to", async () => {
    const fetchImpl = vi.fn(async () => reply({ status: "ok" }));
    expect(await probeEdge("http://127.0.0.1:8201", undefined, { fetchImpl: fetchImpl as never, allowInternal: false })).toMatchObject({ ok: false });
    const rebinding = await probeEdge("http://edge.example.com:8201", undefined, {
      fetchImpl: fetchImpl as never,
      allowInternal: false,
      lookup: async () => [{ address: "93.184.216.34" }, { address: "127.0.0.1" }],
    });
    expect(rebinding).toMatchObject({ ok: false, error: expect.stringMatching(/resolves to this server/) });
    expect(await probeEdge("http://nxdomain.example:8201", undefined, { fetchImpl: fetchImpl as never, allowInternal: false, lookup: async () => { throw new Error("ENOTFOUND"); } })).toMatchObject({ ok: false, error: expect.stringMatching(/does not resolve/) });
    expect(fetchImpl).not.toHaveBeenCalled();
    // a public name that resolves publicly is probed
    expect(await probeEdge("http://edge.example.com:8201", undefined, { fetchImpl: fetchImpl as never, allowInternal: false, lookup: publicLookup })).toMatchObject({ ok: true });
  });
});
