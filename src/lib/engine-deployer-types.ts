/**
 * Client-safe types and formatting helpers for the unified engine deployer
 * (`rantai-deployer`) capacity & start/stop controls.
 *
 * Kept free of Node-only imports (`node:fs`, `node:os`, `docker-client`) so
 * React components can import directly without pulling server code into the
 * browser bundle.
 */
import type { EngineId } from "@/lib/engine-catalog";

export const GIB = 1024 ** 3;

export type GuardrailConfig = {
  /** Minimum host memory kept free at all times (GiB). Hard-blocked if violated. */
  minFreeMemoryGiB: number;
  /** Maximum CPU cores allowed for Peregrine (CPU engine). */
  maxPeregrineCpus: number;
  /** Minimum host disk space kept free (GiB). Hard-blocked if violated. */
  minFreeDiskGiB: number;
};

export type GuardrailViolation = {
  code: "memory_low" | "disk_low" | "cpu_cap_exceeded";
  message: string;
};

export type ManagedEngineStatus = {
  id: EngineId;
  containerName: string;
  exists: boolean;
  running: boolean;
  /** Docker container state ("running", "exited", "created", "restarting", "missing"). */
  state: string;
  image: string | null;
  /** Live memory usage in bytes (when running), else 0. */
  memoryBytes: number;
  /** Container HostConfig.Memory limit in bytes, or null if unlimited. */
  memoryLimitBytes: number | null;
  /** Container HostConfig.NanoCpus in cores, or null if unlimited. */
  cpuLimitCores: number | null;
  /** Conservative RAM estimate needed when starting this container from stopped. */
  estimatedStartBytes: number;
  /** Preflight violations if `start` were attempted right now (empty when running or allowed). */
  startViolations: GuardrailViolation[];
};

export type HostCapacity = {
  ts: string;
  memory: {
    totalBytes: number;
    availableBytes: number;
    usedBytes: number;
    reservedBufferBytes: number;
    /** Safe memory available above the mandatory buffer (`max(0, available - buffer)`). */
    allocatableBytes: number;
    /** Sum of live memory used by the 4 managed inference engines. */
    enginesMemoryBytes: number;
    /** Host memory used outside the 4 managed engines (OS, Socratic, RantAI Agents, etc.). */
    otherHostMemoryBytes: number;
  };
  cpu: {
    totalCores: number;
    load1m: number;
    load5m: number;
    load15m: number;
    /** Sum of CPU caps on currently running managed engines with explicit NanoCpus. */
    allocatedEngineCores: number;
    peregrineMaxCores: number;
  };
  disk: {
    totalBytes: number;
    freeBytes: number;
    minFreeBytes: number;
    ok: boolean;
  };
  guardrails: GuardrailConfig;
  engines: ManagedEngineStatus[];
};

export type EngineControlAction = "start" | "stop";

export type EngineControlResult = {
  ok: true;
  engine: EngineId;
  action: EngineControlAction;
  containerName: string;
  alreadyInState: boolean;
  capacity: HostCapacity;
};

export type CapacityApiResponse = {
  configured: boolean;
  reachable: boolean;
  error?: string;
  capacity: HostCapacity | null;
};

export function formatGiB(bytes: number, decimals = 1): string {
  const gib = bytes / GIB;
  if (!Number.isFinite(gib) || gib <= 0) return "0 GiB";
  return `${gib.toFixed(decimals)} GiB`;
}
