import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  LEGACY_KEY,
  clearGenHistory,
  deleteGenRun,
  loadGenHistory,
  saveGenRun,
  type GenHistoryEntry,
} from "@/modules/generations/lib/history-storage";

const entry = (id: string): GenHistoryEntry => ({
  id,
  createdAt: 1_700_000_000_000,
  baseLabel: "base",
  ftLabel: "ft",
  rows: [{ prompt: "p", base: "b", fineTuned: "f" }],
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  window.localStorage.clear();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("generations history client", () => {
  it("loads from the server and leaves localStorage alone when the server has runs", async () => {
    window.localStorage.setItem(LEGACY_KEY, JSON.stringify([entry("old")]));
    fetchMock.mockResolvedValueOnce(json({ entries: [entry("srv")] }));
    expect((await loadGenHistory()).map((e) => e.id)).toEqual(["srv"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem(LEGACY_KEY)).not.toBeNull();
  });

  it("migrates old localStorage runs once when the server is empty, then clears the key", async () => {
    window.localStorage.setItem(LEGACY_KEY, JSON.stringify([entry("old")]));
    fetchMock.mockResolvedValueOnce(json({ entries: [] })).mockResolvedValueOnce(json({ entries: [entry("old")] }));
    expect((await loadGenHistory()).map((e) => e.id)).toEqual(["old"]);
    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toBe("/api/generations/history");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ entries: [entry("old")] });
    expect(window.localStorage.getItem(LEGACY_KEY)).toBeNull();
  });

  it("keeps the local copy when the migration fails", async () => {
    window.localStorage.setItem(LEGACY_KEY, JSON.stringify([entry("old")]));
    fetchMock.mockResolvedValueOnce(json({ entries: [] })).mockResolvedValueOnce(json({ error: "disk full" }, 500));
    expect(await loadGenHistory()).toEqual([]);
    expect(window.localStorage.getItem(LEGACY_KEY)).not.toBeNull();
  });

  it("does not call the import when there is nothing to migrate", async () => {
    fetchMock.mockResolvedValueOnce(json({ entries: [] }));
    expect(await loadGenHistory()).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("saves, deletes and clears through the API and surfaces errors", async () => {
    fetchMock.mockResolvedValue(json({ entries: [entry("a")] }));
    await saveGenRun({ baseLabel: "b", ftLabel: "f", rows: [] });
    expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe("POST");
    await deleteGenRun("a");
    expect(fetchMock.mock.calls[1][0]).toBe("/api/generations/history?id=a");
    expect((fetchMock.mock.calls[1][1] as RequestInit).method).toBe("DELETE");
    await clearGenHistory();
    expect(fetchMock.mock.calls[2][0]).toBe("/api/generations/history");

    fetchMock.mockResolvedValueOnce(json({ error: "nope" }, 400));
    await expect(saveGenRun({ baseLabel: "b", ftLabel: "f", rows: [] })).rejects.toThrow("nope");
  });
});
