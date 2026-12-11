/**
 * Edge machine registry: one JSON file per machine under the data dir (`edge-machines/`). A machine may carry a
 * Bearer token (for a reverse proxy in front of Peregrine). The token stays on the server: every function the
 * routes use for output returns the public shape (`hasToken` instead of the token); only `getMachine` hands out
 * the secret, for the probe.
 */
import crypto from "node:crypto";

import type { EdgeProbe } from "@/lib/edge-probe";
import { createJsonDirStore, type StoredRecord } from "@/lib/json-dir-store";

export const MAX_MACHINES = 200;

export type EdgeMachine = StoredRecord & {
  name: string;
  url: string;
  notes: string;
  token?: string;
  hasToken: boolean;
  createdAt: number;
  lastProbe?: EdgeProbe;
  /** When a probe last found the machine online. */
  lastSeenAt?: number;
};

/** What the browser gets: no token, no store bookkeeping. */
export type EdgeMachinePublic = Omit<EdgeMachine, "token" | "status" | "updatedAt" | "error">;

const store = createJsonDirStore<EdgeMachine>({
  dirName: "edge-machines",
  keep: MAX_MACHINES,
  staleMs: 60_000,
  heavy: ["token"],
  sortKey: "createdAt",
});

export function toPublic(m: EdgeMachine | (StoredRecord & Partial<EdgeMachine>)): EdgeMachinePublic {
  const { token: _token, status: _status, updatedAt: _updatedAt, error: _error, ...rest } = m as EdgeMachine;
  void _token;
  void _status;
  void _updatedAt;
  void _error;
  return { ...rest, hasToken: Boolean(_token) || Boolean(rest.hasToken) };
}

/** All machines, oldest first, without tokens. */
export async function listMachines(): Promise<EdgeMachinePublic[]> {
  if (process.env.NEXT_PUBLIC_DEMO_MODE === "true") return (await import("@/lib/demo/edge")).demoMachines();
  const all = await store.list(); // newest first, `token` left out by the store
  return all.map((m) => toPublic(m)).sort((a, b) => a.createdAt - b.createdAt);
}

/** One machine WITH its token (server-side use only). Throws on a malformed id. */
export const getMachine = (id: string) => store.read(id);

export async function createMachine(input: { name: string; url: string; notes: string; token?: string }): Promise<EdgeMachinePublic> {
  const now = Date.now();
  const rec: EdgeMachine = {
    id: crypto.randomUUID(),
    status: "ok",
    updatedAt: now,
    createdAt: now,
    name: input.name,
    url: input.url,
    notes: input.notes,
    hasToken: Boolean(input.token),
    ...(input.token ? { token: input.token } : {}),
  };
  await store.create(rec);
  return toPublic(rec);
}

/** `token`: a string sets it, null removes it, undefined leaves it. A new URL forgets the old probe. */
export async function updateMachine(
  id: string,
  patch: { name?: string; url?: string; notes?: string; token?: string | null }
): Promise<EdgeMachinePublic | null> {
  const rec = await store.read(id);
  if (!rec) return null;
  const next: EdgeMachine = { ...rec };
  if (patch.name !== undefined) next.name = patch.name;
  if (patch.notes !== undefined) next.notes = patch.notes;
  if (patch.url !== undefined && patch.url !== rec.url) {
    next.url = patch.url;
    delete next.lastProbe;
    delete next.lastSeenAt;
  }
  if (patch.token === null) {
    delete next.token;
    next.hasToken = false;
  } else if (typeof patch.token === "string") {
    next.token = patch.token;
    next.hasToken = true;
  }
  await store.save(next);
  return toPublic(next);
}

export async function recordProbe(id: string, probe: EdgeProbe): Promise<EdgeMachinePublic | null> {
  const rec = await store.read(id); // read again: the machine may have been edited while the probe ran
  if (!rec) return null;
  const next: EdgeMachine = { ...rec, lastProbe: probe, ...(probe.ok ? { lastSeenAt: probe.at } : {}) };
  await store.save(next);
  return toPublic(next);
}

export const removeMachine = (id: string) => store.remove(id);
