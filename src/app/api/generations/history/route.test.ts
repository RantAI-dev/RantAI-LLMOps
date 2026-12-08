// @vitest-environment node
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DELETE, GET, POST } from "@/app/api/generations/history/route";
import { GEN_HISTORY_MAX, type GenHistoryEntry } from "@/lib/gen-history-store";

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "gen-history-"));
  vi.stubEnv("RANTAI_DATA_DIR", dir);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(dir, { recursive: true, force: true });
});

const URL_ = "http://localhost/api/generations/history";
const run = (n = 1) => ({
  baseLabel: "base-model",
  ftLabel: `ft-${n}`,
  rows: [{ prompt: "hi", base: "hello", fineTuned: `hello ${n}` }],
});
const post = (body: unknown) =>
  POST(
    new NextRequest(URL_, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    })
  );
const list = async () => ((await (await GET()).json()) as { entries: GenHistoryEntry[] }).entries;
const del = (qs = "") => DELETE(new NextRequest(`${URL_}${qs}`, { method: "DELETE" }));

describe("/api/generations/history", () => {
  it("starts empty", async () => {
    expect(await list()).toEqual([]);
  });

  it("saves a run on the server and lists it newest first", async () => {
    const r1 = await post(run(1));
    expect(r1.status).toBe(200);
    const { entry } = (await r1.json()) as { entry: GenHistoryEntry };
    expect(entry.id).toMatch(/^[A-Za-z0-9-]+$/);
    expect(entry.rows).toEqual(run(1).rows);
    await new Promise((r) => setTimeout(r, 2));
    await post(run(2));
    const entries = await list();
    expect(entries.map((e) => e.ftLabel)).toEqual(["ft-2", "ft-1"]);
    // Really on disk under the data dir.
    const disk = JSON.parse(await fs.readFile(path.join(dir, "gen-history.json"), "utf8")) as unknown[];
    expect(disk).toHaveLength(2);
  });

  it("drops unknown fields instead of storing them", async () => {
    const res = await post({ ...run(), extra: "x", rows: [{ ...run().rows[0], junk: 1 }] });
    const { entry } = (await res.json()) as { entry: Record<string, unknown> };
    expect(entry.extra).toBeUndefined();
    expect((entry.rows as Record<string, unknown>[])[0].junk).toBeUndefined();
  });

  it("rejects invalid input", async () => {
    expect((await post("{not json")).status).toBe(400);
    expect((await post({ ...run(), rows: [] })).status).toBe(400);
    expect((await post({ ...run(), baseLabel: 3 })).status).toBe(400);
    expect((await post({ ...run(), rows: [{ prompt: "x", base: 1, fineTuned: "y" }] })).status).toBe(400);
    expect((await post({ ...run(), rows: [{ prompt: "x".repeat(50_001), base: "", fineTuned: "" }] })).status).toBe(
      400
    );
    expect(await list()).toEqual([]);
  });

  it("refuses an oversized body", async () => {
    const big = { ...run(), rows: [{ prompt: "x".repeat(4_100_000), base: "", fineTuned: "" }] };
    expect((await post(big)).status).toBe(413);
  });

  it("caps the history", async () => {
    for (let i = 0; i < GEN_HISTORY_MAX + 3; i++) await post(run(i));
    expect(await list()).toHaveLength(GEN_HISTORY_MAX);
  });

  it("deletes one run, then clears all", async () => {
    await post(run(1));
    await post(run(2));
    const [first] = await list();
    const res = await del(`?id=${first.id}`);
    expect(res.status).toBe(200);
    expect((await list()).map((e) => e.id)).not.toContain(first.id);
    expect((await del("?id=../../etc")).status).toBe(400);
    expect((await del()).status).toBe(200);
    expect(await list()).toEqual([]);
  });

  it("imports old browser-saved runs once, keeping their id and time and skipping bad ones", async () => {
    const legacy = [
      { id: "1700000000000-abc", createdAt: 1_700_000_000_000, ...run(1) },
      { id: "legacy-2", createdAt: 1_700_000_100_000, ...run(2) },
      { id: "broken", createdAt: 1, baseLabel: "x" },
    ];
    const res = await post({ entries: legacy });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { imported: number; entries: GenHistoryEntry[] };
    expect(body.imported).toBe(2);
    expect(body.entries.map((e) => e.id)).toEqual(["legacy-2", "1700000000000-abc"]);
    expect(body.entries[1].createdAt).toBe(1_700_000_000_000);
    // A second import of the same runs adds nothing.
    await post({ entries: legacy });
    expect(await list()).toHaveLength(2);
  });

  it("rejects an import batch that is not a list", async () => {
    expect((await post({ entries: "nope" })).status).toBe(400);
  });
});
