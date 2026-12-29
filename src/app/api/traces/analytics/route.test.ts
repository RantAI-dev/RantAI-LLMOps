// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/auth", () => ({ guardApi: vi.fn() }));
vi.mock("@/lib/demo", () => ({ DEMO_MODE: false }));
vi.mock("@/lib/inference-log-store", () => ({ readRecentEvents: vi.fn(async () => []) }));
vi.mock("@/lib/engine-metrics-history", () => ({ getEngineMetricsHistory: vi.fn(() => []) }));

import { guardApi } from "@/lib/auth";
import { GET } from "./route";

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(guardApi).mockResolvedValue(null);
});

describe("traces analytics API", () => {
  it("enforces guardApi auth before reading telemetry", async () => {
    vi.mocked(guardApi).mockResolvedValue(Response.json({ error: "Unauthorized" }, { status: 401 }));
    const res = await GET(new NextRequest("http://app/api/traces/analytics?window=24h"));
    expect(res.status).toBe(401);
  });

  it("returns no-store analytics payload with null percentiles on empty log", async () => {
    const res = await GET(new NextRequest("http://app/api/traces/analytics?window=7d"));
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = await res.json();
    expect(body.analytics.window).toBe("7d");
    expect(body.analytics.ttftMs.p50).toBeNull();
    expect(body.analytics.totalRequests).toBe(0);
  });
});
