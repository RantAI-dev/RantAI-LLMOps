import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The demo flag is read when the module loads.
vi.hoisted(() => {
  process.env.NEXT_PUBLIC_DEMO_MODE = "true";
});
const info = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { info, success: vi.fn(), warning: vi.fn(), error: vi.fn() } }));

import { postForm } from "@/modules/datasets/components/add-dataset-dialog";

/** A stand-in for XMLHttpRequest: answers `send` with the given status and text, after reporting upload progress. */
function fakeXhr(status: number, responseText: string) {
  class FakeXhr {
    status = status;
    responseText = responseText;
    upload: { onprogress?: (e: { lengthComputable: boolean; loaded: number; total: number }) => void } = {};
    onload?: () => void;
    onerror?: () => void;
    open = vi.fn();
    send = vi.fn(() => {
      this.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 4 });
      this.onload?.();
    });
  }
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
}

beforeEach(() => info.mockReset());
afterEach(() => vi.unstubAllGlobals());

describe("postForm (dataset upload with progress)", () => {
  it("shows the demo notice when the demo answers a pasted upload with demo: true, and still reports progress", async () => {
    fakeXhr(200, JSON.stringify({ ok: true, demo: true, note: "Demo: changes are not saved" }));
    const pct: number[] = [];
    const out = await postForm("/api/datasets/upload", new FormData(), (p) => pct.push(p));
    expect(out.body).toMatchObject({ demo: true });
    expect(info).toHaveBeenCalledTimes(1);
    expect(info).toHaveBeenCalledWith("Demo: changes are not saved", { id: "demo-not-saved" });
    expect(pct).toEqual([25]);
  });

  it("shows nothing for a normal answer, and for a failure", async () => {
    fakeXhr(200, JSON.stringify({ id: "ds1", ref: "ds1" }));
    expect((await postForm("/api/datasets/upload", new FormData(), () => {})).body.id).toBe("ds1");
    fakeXhr(400, JSON.stringify({ error: "bad" }));
    expect((await postForm("/api/datasets/upload", new FormData(), () => {})).status).toBe(400);
    fakeXhr(502, "<html>not json</html>");
    expect((await postForm("/api/datasets/upload", new FormData(), () => {})).body).toEqual({});
    expect(info).not.toHaveBeenCalled();
  });
});
