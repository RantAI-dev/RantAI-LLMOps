"use client";

import type { GenRow } from "@/modules/generations/hooks/use-generations";

/**
 * Saved output-comparison runs. A finished comparison is saved so it can be revisited / shown later
 * WITHOUT re-running the models (loading two models + answering every prompt takes minutes).
 *
 * Stored on the server (`/api/generations/history`, see `@/lib/gen-history-store`). Older versions kept
 * them in this browser's localStorage; {@link loadGenHistory} moves those to the server once.
 */
export type GenHistoryEntry = {
  id: string;
  createdAt: number;
  baseLabel: string;
  ftLabel: string;
  rows: GenRow[];
};

const API = "/api/generations/history";
/** The old per-browser store, read only to migrate it. */
export const LEGACY_KEY = "nqllmops-gen-history-v1";

type ListResponse = { entries?: GenHistoryEntry[]; error?: string };

async function call(input: string, init?: RequestInit): Promise<GenHistoryEntry[]> {
  const res = await fetch(input, { cache: "no-store", ...init });
  const data = (await res.json().catch(() => ({}))) as ListResponse;
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return Array.isArray(data.entries) ? data.entries : [];
}

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

function readLegacy(): GenHistoryEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(LEGACY_KEY) ?? "[]") as unknown;
    return Array.isArray(parsed) ? (parsed as GenHistoryEntry[]) : [];
  } catch {
    return [];
  }
}

function clearLegacy(): void {
  try {
    window.localStorage.removeItem(LEGACY_KEY);
  } catch {
    // storage blocked: nothing to clear
  }
}

/**
 * Saved runs from the server, newest first. When the server has none but this browser still holds
 * runs from the old localStorage history, they are uploaded once and the local copy is removed.
 */
export async function loadGenHistory(): Promise<GenHistoryEntry[]> {
  const entries = await call(API);
  if (entries.length > 0) return entries;
  const legacy = readLegacy();
  if (legacy.length === 0) return entries;
  try {
    const migrated = await call(API, jsonInit("POST", { entries: legacy.slice(0, 30) }));
    clearLegacy();
    return migrated;
  } catch {
    // Keep the local copy so the next load can try again.
    return entries;
  }
}

/** Save a finished run; returns the new (capped) list. */
export function saveGenRun(entry: Omit<GenHistoryEntry, "id" | "createdAt">): Promise<GenHistoryEntry[]> {
  return call(API, jsonInit("POST", entry));
}

export function deleteGenRun(id: string): Promise<GenHistoryEntry[]> {
  return call(`${API}?id=${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function clearGenHistory(): Promise<GenHistoryEntry[]> {
  return call(API, { method: "DELETE" });
}
