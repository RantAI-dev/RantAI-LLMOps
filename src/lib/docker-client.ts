/**
 * Minimal Docker Engine API client over the local unix socket — the portable way
 * for the app to manage containers (any Docker host, not Portainer-specific).
 *
 * Enabled only when the socket is mounted into the app (DOCKER_SOCKET, default
 * /var/run/docker.sock). Used by the GB10 container-launcher (serve-vllm-container)
 * to run vLLM as a pre-built container — the reliable path on GB10, where pip
 * vLLM has no working aarch64/Blackwell build.
 *
 * SECURITY: the Docker socket is root-equivalent on the host. Only the app's
 * server (never the browser) talks to it, and the container spec is built by us,
 * not from raw user input. Gate the feature off (leave the socket unmounted)
 * where that access is not wanted.
 */
import { existsSync } from "node:fs";
import http from "node:http";

const SOCKET = process.env.DOCKER_SOCKET ?? "/var/run/docker.sock";

/** True when the Docker socket is present (feature can be used). */
export function dockerAvailable(): boolean {
  try {
    return existsSync(/*turbopackIgnore: true*/ SOCKET);
  } catch {
    return false;
  }
}

type DockerResult = { status: number; text: string; json: unknown };

/** One request to the Docker API over the socket. `stream` drains chunked
 *  responses (image pull / logs) to completion. */
function dockerRequest(
  method: string,
  path: string,
  body?: unknown,
  opts: { timeoutMs?: number } = {}
): Promise<DockerResult> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request(
      {
        socketPath: SOCKET,
        method,
        path,
        headers: {
          "Content-Type": "application/json",
          ...(payload ? { "Content-Length": Buffer.byteLength(payload) } : {}),
        },
        timeout: opts.timeoutMs ?? 60_000,
      },
      (res) => {
        let data = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (data += c));
        res.on("end", () => {
          let json: unknown = null;
          try {
            json = data ? JSON.parse(data) : null;
          } catch {
            /* non-JSON (streamed) — leave null, text has it */
          }
          resolve({ status: res.statusCode ?? 0, text: data, json });
        });
      }
    );
    req.on("timeout", () => req.destroy(new Error("docker socket timeout")));
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

export type DockerCreateConfig = Record<string, unknown>;

export async function dockerInspect(nameOrId: string): Promise<DockerResult> {
  return dockerRequest("GET", `/containers/${encodeURIComponent(nameOrId)}/json`);
}

export async function dockerCreate(name: string, config: DockerCreateConfig): Promise<DockerResult> {
  return dockerRequest("POST", `/containers/create?name=${encodeURIComponent(name)}`, config);
}

export async function dockerStart(nameOrId: string): Promise<DockerResult> {
  return dockerRequest("POST", `/containers/${encodeURIComponent(nameOrId)}/start`);
}

export async function dockerStop(nameOrId: string, t = 10): Promise<DockerResult> {
  return dockerRequest("POST", `/containers/${encodeURIComponent(nameOrId)}/stop?t=${t}`);
}

export async function dockerRemove(nameOrId: string): Promise<DockerResult> {
  return dockerRequest("DELETE", `/containers/${encodeURIComponent(nameOrId)}?force=1`);
}

/** Pull an image (best-effort; the request completes when the pull finishes). */
export async function dockerPull(image: string): Promise<DockerResult> {
  const [name, tag = "latest"] = image.split(":");
  return dockerRequest(
    "POST",
    `/images/create?fromImage=${encodeURIComponent(name)}&tag=${encodeURIComponent(tag)}`,
    undefined,
    { timeoutMs: 600_000 }
  );
}

/** Connect a container to a network with optional aliases. */
export async function dockerConnectNetwork(
  network: string,
  containerId: string,
  aliases?: string[]
): Promise<DockerResult> {
  return dockerRequest("POST", `/networks/${encodeURIComponent(network)}/connect`, {
    Container: containerId,
    EndpointConfig: aliases && aliases.length ? { Aliases: aliases } : {},
  });
}

export async function dockerRename(nameOrId: string, newName: string): Promise<DockerResult> {
  return dockerRequest("POST", `/containers/${encodeURIComponent(nameOrId)}/rename?name=${encodeURIComponent(newName)}`);
}

/** Change a container's restart policy (or other updatable HostConfig fields). */
export async function dockerUpdate(nameOrId: string, body: Record<string, unknown>): Promise<DockerResult> {
  return dockerRequest("POST", `/containers/${encodeURIComponent(nameOrId)}/update`, body);
}

/** Host-level Docker daemon info (MemTotal, NCPU, etc.). */
export async function dockerInfo(): Promise<DockerResult> {
  return dockerRequest("GET", "/info", undefined, { timeoutMs: 10_000 });
}

/** List containers on the host (all=true includes stopped ones). */
export async function dockerListContainers(all = true): Promise<DockerResult> {
  return dockerRequest("GET", `/containers/json?all=${all ? 1 : 0}`, undefined, { timeoutMs: 10_000 });
}

/** One-shot container resource stats (fast, no 1s CPU delta wait). */
export async function dockerStats(nameOrId: string): Promise<DockerResult> {
  return dockerRequest(
    "GET",
    `/containers/${encodeURIComponent(nameOrId)}/stats?stream=false&one-shot=true`,
    undefined,
    { timeoutMs: 10_000 }
  );
}

/** Wait for a container to exit and return its StatusCode. */
export async function dockerWait(nameOrId: string, timeoutMs = 600_000): Promise<DockerResult> {
  return dockerRequest("POST", `/containers/${encodeURIComponent(nameOrId)}/wait`, undefined, { timeoutMs });
}

/** Read container logs tail (plain text). `tail: "all"` returns the whole log. */
export async function dockerLogs(nameOrId: string, tail: number | "all" = 40): Promise<DockerResult> {
  return dockerRequest(
    "GET",
    `/containers/${encodeURIComponent(nameOrId)}/logs?stdout=1&stderr=1&tail=${tail}`,
    undefined,
    { timeoutMs: 10_000 }
  );
}

/** Check whether a Docker image already exists locally on the host. */
export async function dockerInspectImage(image: string): Promise<DockerResult> {
  return dockerRequest("GET", `/images/${encodeURIComponent(image)}/json`, undefined, { timeoutMs: 10_000 });
}

/**
 * Stream a file or folder out of a container as a tar (`docker cp`): GET /containers/<id>/archive?path=...
 * Works on a container that was only created, with its volumes mounted. Unlike `dockerRequest` this returns the
 * response stream untouched (bytes, not text), so a multi-GiB file never sits in memory. The caller must consume
 * or destroy `stream`. `timeout` is the idle time allowed between chunks.
 */
export function dockerArchiveStream(
  nameOrId: string,
  path: string
): Promise<{ status: number; stream: http.IncomingMessage; destroy: () => void }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        socketPath: SOCKET,
        method: "GET",
        path: `/containers/${encodeURIComponent(nameOrId)}/archive?path=${encodeURIComponent(path)}`,
        timeout: 120_000,
      },
      (res) => resolve({ status: res.statusCode ?? 0, stream: res, destroy: () => req.destroy() })
    );
    req.on("timeout", () => req.destroy(new Error("docker socket timeout")));
    req.on("error", reject);
    req.end();
  });
}
