import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The demo flag is read when the module loads.
vi.hoisted(() => {
  process.env.NEXT_PUBLIC_DEMO_MODE = "true";
});
const info = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { info } }));

import { DemoWriteNotice } from "@/components/layout/demo-write-notice";

const realFetch = window.fetch;
let calls: string[];
beforeEach(() => {
  calls = [];
  info.mockReset();
  window.fetch = vi.fn(async (input: RequestInfo | URL) => {
    calls.push(String(input));
    return Response.json({ document: { name: "a.pdf" } });
  }) as typeof fetch;
});
afterEach(() => {
  window.fetch = realFetch;
});

const form = () => {
  const f = new FormData();
  f.set("file", new File(["x"], "a.pdf"));
  return f;
};

describe("DemoWriteNotice", () => {
  it("does not send an upload to the server, and says so", async () => {
    render(<DemoWriteNotice />);
    const res = await window.fetch("/api/chat-images", { method: "POST", body: form() });
    expect(await res.json()).toMatchObject({ demo: true });
    expect(calls).toEqual([]);
    expect(info).toHaveBeenCalledTimes(1);
  });

  it("lets a chat document through: it is read in memory and nothing is stored", async () => {
    render(<DemoWriteNotice />);
    const res = await window.fetch("/api/chat-documents", { method: "POST", body: form() });
    expect(await res.json()).toEqual({ document: { name: "a.pdf" } });
    expect(calls).toEqual(["/api/chat-documents"]);
    expect(info).not.toHaveBeenCalled();
  });
});
