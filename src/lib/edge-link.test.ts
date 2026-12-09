// @vitest-environment node
import { describe, expect, it } from "vitest";

import { exportLinkPath, linkSecret, signExportLink, verifyExportLink } from "@/lib/edge-link";

const SECRET = "test-secret-not-a-real-one";
const NOW = Date.UTC(2026, 11, 9, 12, 0, 0);
const TAG = "rantai-ask-ab12cd34";

const q = (p: { tag: string; quant: string; exp: number; sig: string }) => ({ tag: p.tag, quant: p.quant, exp: String(p.exp), sig: p.sig });

describe("signed export links", () => {
  it("accepts a fresh, untouched link", () => {
    const p = signExportLink({ tag: TAG, quant: "q4_k_m" }, SECRET, NOW);
    expect(p.exp).toBe(Math.floor(NOW / 1000) + 3600);
    expect(verifyExportLink(q(p), SECRET, NOW + 1000)).toEqual({ ok: true, tag: TAG, quant: "q4_k_m" });
  });

  it("refuses an expired link, and does so only once the signature is right", () => {
    const p = signExportLink({ tag: TAG, quant: "q4_k_m" }, SECRET, NOW);
    expect(verifyExportLink(q(p), SECRET, NOW + 3600 * 1000)).toEqual({ ok: false, reason: "expired" });
    const forged = { ...q(p), sig: p.sig.slice(0, -2) + (p.sig.endsWith("AA") ? "BB" : "AA") };
    expect(verifyExportLink(forged, SECRET, NOW + 7200 * 1000)).toEqual({ ok: false, reason: "invalid" });
  });

  it("refuses a link whose tag, quant, expiry or signature was changed by one character", () => {
    const p = signExportLink({ tag: TAG, quant: "q4_k_m" }, SECRET, NOW);
    expect(verifyExportLink({ ...q(p), tag: "rantai-ask-ab12cd35" }, SECRET, NOW)).toMatchObject({ ok: false, reason: "invalid" });
    expect(verifyExportLink({ ...q(p), quant: "q8_0" }, SECRET, NOW)).toMatchObject({ ok: false, reason: "invalid" });
    expect(verifyExportLink({ ...q(p), exp: String(p.exp + 1) }, SECRET, NOW)).toMatchObject({ ok: false, reason: "invalid" });
    const flipped = p.sig[0] === "A" ? "B" + p.sig.slice(1) : "A" + p.sig.slice(1);
    expect(verifyExportLink({ ...q(p), sig: flipped }, SECRET, NOW)).toMatchObject({ ok: false, reason: "invalid" });
  });

  it("refuses a signature made under another secret", () => {
    const p = signExportLink({ tag: TAG, quant: "q4_k_m" }, "another-secret", NOW);
    expect(verifyExportLink(q(p), SECRET, NOW)).toMatchObject({ ok: false });
  });

  it("refuses malformed or missing parts without throwing", () => {
    const p = signExportLink({ tag: TAG, quant: "q4_k_m" }, SECRET, NOW);
    for (const bad of [
      { ...q(p), tag: "../etc/passwd" },
      { ...q(p), tag: undefined },
      { ...q(p), quant: "q9_9" },
      { ...q(p), exp: "soon" },
      { ...q(p), exp: undefined },
      { ...q(p), sig: "" },
      { ...q(p), sig: undefined },
      { ...q(p), sig: "x".repeat(500) },
    ]) {
      expect(verifyExportLink(bad as never, SECRET, NOW)).toEqual({ ok: false, reason: "malformed" });
    }
  });

  it("will not sign a name that is not an export tag", () => {
    expect(() => signExportLink({ tag: "../x", quant: "q4_k_m" }, SECRET, NOW)).toThrow();
    expect(() => signExportLink({ tag: TAG, quant: "nope" }, SECRET, NOW)).toThrow();
  });

  it("builds the download path with all four parts", () => {
    const p = signExportLink({ tag: TAG, quant: "f16" }, SECRET, NOW);
    const url = new URL(exportLinkPath(p), "http://x");
    expect(url.pathname).toBe("/api/edge/artifacts/download");
    expect(Object.fromEntries(url.searchParams)).toEqual({ tag: TAG, quant: "f16", exp: String(p.exp), sig: p.sig });
  });
});

describe("linkSecret", () => {
  it("prefers EDGE_LINK_SECRET, then derives from AUTH_SECRET, and refuses to guess in production", () => {
    expect(linkSecret({ EDGE_LINK_SECRET: "explicit" } as never)).toBe("explicit");
    const derived = linkSecret({ AUTH_SECRET: "session-secret" } as never);
    expect(derived).toMatch(/^[0-9a-f]{64}$/);
    expect(derived).not.toContain("session-secret");
    expect(linkSecret({ AUTH_SECRET: "session-secret" } as never)).toBe(derived);
    expect(linkSecret({ NODE_ENV: "production" } as never)).toBeNull();
    expect(linkSecret({ NODE_ENV: "development" } as never)).toBeTruthy();
  });
});
