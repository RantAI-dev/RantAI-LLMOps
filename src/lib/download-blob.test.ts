import { afterEach, describe, expect, it, vi } from "vitest";

import { downloadBlob, slug, stamp } from "@/lib/download-blob";

afterEach(() => vi.restoreAllMocks());

describe("stamp / slug", () => {
  it("stamps local time as YYYYMMDD-HHmm", () => {
    expect(stamp(new Date(2026, 11, 17, 14, 5))).toBe("20261217-1405");
    expect(stamp(new Date(2026, 0, 2, 3, 4))).toBe("20260102-0304");
  });
  it("slugs a title to [a-z0-9-], at most 40, and falls back to chat", () => {
    expect(slug("Rencana / Q4 *report*")).toBe("rencana-q4-report");
    expect(slug("!!!")).toBe("chat");
    expect(slug("a".repeat(80))).toHaveLength(40);
    expect(slug("ab cd ".repeat(20)).endsWith("-")).toBe(false);
  });
});

describe("downloadBlob", () => {
  it("clicks an anchor with a download name, then releases the URL", () => {
    vi.useFakeTimers();
    const create = vi.fn(() => "blob:fake");
    const revoke = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke }));
    const clicked: Array<{ href: string; download: string }> = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push({ href: this.href, download: this.download });
    });
    downloadBlob(new Blob(["x"]), "reply-20261217-1405.docx");
    expect(create).toHaveBeenCalledTimes(1);
    expect(clicked).toEqual([{ href: "blob:fake", download: "reply-20261217-1405.docx" }]);
    expect(document.querySelector("a[download]")).toBeNull(); // removed again
    expect(revoke).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(revoke).toHaveBeenCalledWith("blob:fake");
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
});
