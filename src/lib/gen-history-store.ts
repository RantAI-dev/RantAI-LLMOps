/**
 * Saved output-comparison runs (base vs fine-tuned answers to the same prompts), kept on the server
 * so they are shared by everyone using this install and survive a browser change. A finished run is
 * saved so it can be shown again later WITHOUT re-running the models (loading two models + answering
 * every prompt takes minutes).
 *
 * Location: `$RANTAI_DATA_DIR/gen-history.json` (defaults to `.rantai-data/`), newest first, capped at
 * {@link GEN_HISTORY_MAX} entries. Writes go through a temp file + rename and are serialised in this
 * process so two saves at once cannot drop one another.
 */
import crypto from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

import { atomicWrite, dataDir } from "@/lib/json-dir-store";

export type GenHistoryRow = { prompt: string; base: string; fineTuned: string };

export type GenHistoryEntry = {
  id: string;
  createdAt: number;
  baseLabel: string;
  ftLabel: string;
  rows: GenHistoryRow[];
};

/** Entries kept (newest first). */
export const GEN_HISTORY_MAX = 30;
/** Prompts per run. */
export const GEN_HISTORY_MAX_ROWS = 200;
/** Characters per prompt / answer. */
export const GEN_HISTORY_MAX_TEXT = 50_000;
/** Characters per model label. */
export const GEN_HISTORY_MAX_LABEL = 300;
/** Bytes of one serialised entry. */
export const GEN_HISTORY_MAX_ENTRY_BYTES = 1_000_000;

const file = () => path.join(/*turbopackIgnore: true*/ dataDir(), "gen-history.json");

const ID_RE = /^[A-Za-z0-9-]{1,100}$/;

export function isValidGenHistoryId(id: unknown): id is string {
  return typeof id === "string" && ID_RE.test(id);
}

const str = (v: unknown, max: number): string | null =>
  typeof v === "string" && v.length <= max ? v : null;

/**
 * Checks a run sent by a client. Returns the cleaned run (only the known fields) or an error message.
 * `id` / `createdAt` are optional: the store assigns them for a new run; an imported (migrated) run
 * keeps its own when they are valid.
 */
export function validateGenRun(
  input: unknown
): { ok: true; run: Omit<GenHistoryEntry, "id" | "createdAt"> & { id?: string; createdAt?: number } } | { ok: false; error: string } {
  if (!input || typeof input !== "object") return { ok: false, error: "Expected a JSON object" };
  const o = input as Record<string, unknown>;
  const baseLabel = str(o.baseLabel, GEN_HISTORY_MAX_LABEL);
  const ftLabel = str(o.ftLabel, GEN_HISTORY_MAX_LABEL);
  if (baseLabel === null || ftLabel === null) {
    return { ok: false, error: `\`baseLabel\` and \`ftLabel\` must be strings (max ${GEN_HISTORY_MAX_LABEL} chars)` };
  }
  if (!Array.isArray(o.rows) || o.rows.length === 0 || o.rows.length > GEN_HISTORY_MAX_ROWS) {
    return { ok: false, error: `\`rows\` must be a list of 1–${GEN_HISTORY_MAX_ROWS} rows` };
  }
  const rows: GenHistoryRow[] = [];
  for (const r of o.rows) {
    const row = (r ?? {}) as Record<string, unknown>;
    const prompt = str(row.prompt, GEN_HISTORY_MAX_TEXT);
    const base = str(row.base, GEN_HISTORY_MAX_TEXT);
    const fineTuned = str(row.fineTuned, GEN_HISTORY_MAX_TEXT);
    if (prompt === null || base === null || fineTuned === null) {
      return {
        ok: false,
        error: `Each row needs string \`prompt\`, \`base\` and \`fineTuned\` (max ${GEN_HISTORY_MAX_TEXT} chars each)`,
      };
    }
    rows.push({ prompt, base, fineTuned });
  }
  const run: Omit<GenHistoryEntry, "id" | "createdAt"> & { id?: string; createdAt?: number } = {
    baseLabel,
    ftLabel,
    rows,
  };
  if (isValidGenHistoryId(o.id)) run.id = o.id;
  if (typeof o.createdAt === "number" && Number.isFinite(o.createdAt) && o.createdAt > 0) run.createdAt = o.createdAt;
  if (Buffer.byteLength(JSON.stringify(run), "utf8") > GEN_HISTORY_MAX_ENTRY_BYTES) {
    return { ok: false, error: `The run is too large to save (max ${GEN_HISTORY_MAX_ENTRY_BYTES} bytes)` };
  }
  return { ok: true, run };
}

function isEntry(v: unknown): v is GenHistoryEntry {
  const r = validateGenRun(v);
  return r.ok && isValidGenHistoryId((v as GenHistoryEntry).id) && typeof (v as GenHistoryEntry).createdAt === "number";
}

async function readAll(): Promise<GenHistoryEntry[]> {
  try {
    const parsed = JSON.parse(await fs.readFile(/*turbopackIgnore: true*/ file(), "utf8")) as unknown;
    return Array.isArray(parsed) ? parsed.filter(isEntry) : [];
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") console.error("[gen-history] read failed:", err);
    return [];
  }
}

const sortCap = (entries: GenHistoryEntry[]) =>
  [...entries].sort((a, b) => b.createdAt - a.createdAt).slice(0, GEN_HISTORY_MAX);

// Serialise read-modify-write cycles within this process.
let queue: Promise<unknown> = Promise.resolve();
function mutate(fn: (entries: GenHistoryEntry[]) => GenHistoryEntry[]): Promise<GenHistoryEntry[]> {
  const next = queue.then(async () => {
    const out = sortCap(fn(await readAll()));
    await atomicWrite(file(), JSON.stringify(out));
    return out;
  });
  queue = next.catch(() => undefined);
  return next;
}

/** All saved runs, newest first. */
export async function listGenHistory(): Promise<GenHistoryEntry[]> {
  if (process.env.NEXT_PUBLIC_DEMO_MODE === "true") return (await import("@/lib/demo/evals")).demoGenHistory();
  await queue;
  return sortCap(await readAll());
}

/** Saves a finished run; returns it and the new (capped) list. */
export async function addGenRun(
  run: Omit<GenHistoryEntry, "id" | "createdAt">
): Promise<{ entry: GenHistoryEntry; entries: GenHistoryEntry[] }> {
  const entry: GenHistoryEntry = {
    id: crypto.randomUUID(),
    createdAt: Date.now(),
    baseLabel: run.baseLabel,
    ftLabel: run.ftLabel,
    rows: run.rows,
  };
  const entries = await mutate((all) => [entry, ...all]);
  return { entry, entries };
}

/**
 * Adds runs saved elsewhere (the old per-browser history). Keeps their id / time when valid, skips
 * ids already stored, so importing the same runs twice adds nothing.
 */
export async function importGenRuns(
  runs: Array<Omit<GenHistoryEntry, "id" | "createdAt"> & { id?: string; createdAt?: number }>
): Promise<GenHistoryEntry[]> {
  return mutate((all) => {
    const ids = new Set(all.map((e) => e.id));
    const added: GenHistoryEntry[] = [];
    for (const r of runs) {
      const id = r.id && !ids.has(r.id) ? r.id : r.id ? null : crypto.randomUUID();
      if (!id) continue;
      ids.add(id);
      added.push({
        id,
        createdAt: r.createdAt ?? Date.now(),
        baseLabel: r.baseLabel,
        ftLabel: r.ftLabel,
        rows: r.rows,
      });
    }
    return [...all, ...added];
  });
}

export async function deleteGenRun(id: string): Promise<GenHistoryEntry[]> {
  return mutate((all) => all.filter((e) => e.id !== id));
}

export async function clearGenHistory(): Promise<GenHistoryEntry[]> {
  return mutate(() => []);
}
