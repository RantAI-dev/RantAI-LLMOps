// @vitest-environment node
import { describe, expect, it } from "vitest";

import nextConfig from "../../next.config";

async function headers(): Promise<Record<string, string>> {
  const rules = await nextConfig.headers!();
  const all = rules.find((r) => r.source === "/:path*")!.headers;
  return Object.fromEntries(all.map((h) => [h.key, h.value]));
}

describe("security headers", () => {
  it("Permissions-Policy allows microphone for self", async () => {
    const h = await headers();
    expect(h["Permissions-Policy"]).toContain("microphone=(self)");
    // Everything else stays off.
    expect(h["Permissions-Policy"]).toContain("camera=()");
    expect(h["Permissions-Policy"]).toContain("geolocation=()");
  });

  it("CSP has media-src blob: data:", async () => {
    const csp = (await headers())["Content-Security-Policy"]!;
    expect(csp).toContain("media-src 'self' blob: data:");
    // The rest of the policy is not loosened for it.
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
  });
});
