// @vitest-environment node
/**
 * Throughput guard for the signed export download. The full chain is real except the Docker daemon and the
 * volume: fake Docker unix socket (archive API, tar in 16 KB writes) -> dockerArchiveStream -> TarFileExtractor
 * -> deployer http response (streamFineTuneExport) -> fetch -> Web ReadableStream, as the frontend route does.
 * A tar parser that copies per chunk, or a write path that stalls per chunk, shows up here as a collapse far
 * below the floor; the real pipeline runs at hundreds of MB/s.
 */
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { header, pad, END } from "@/lib/tar-fixture";
import { TarFileExtractor } from "@/lib/tar-single-file";

const MB = 1024 * 1024;
const FILE_BYTES = 200 * MB;
const WRITE = 16 * 1024;
/** Deliberately loose (CI noise); a regression to per-chunk O(n^2) copying or per-chunk stalls lands in KB/s. */
const MIN_MB_PER_S = 25;

const dir = mkdtempSync(join(tmpdir(), "export-bench-"));
const socketPath = join(dir, "docker.sock");
process.env.DOCKER_SOCKET = socketPath;
const TAG = "rantai-bench-ab12cd34";

const piece = Buffer.alloc(WRITE, 0x5a);
/** Writes the tar for one FILE_BYTES file as WRITE-sized chunks, honouring backpressure. */
function sendTar(res: http.ServerResponse, total = FILE_BYTES) {
  const parts = [header(`${TAG}.q4_k_m.gguf`, total)];
  let sent = 0;
  const body = () => {
    while (sent < total) {
      const n = Math.min(WRITE, total - sent);
      sent += n;
      if (!res.write(n === WRITE ? piece : piece.subarray(0, n))) return void res.once("drain", body);
    }
    res.end(Buffer.concat([pad(total), END]));
  };
  res.writeHead(200, { "Content-Type": "application/x-tar" });
  res.write(parts[0]);
  body();
}

let dockerServer: http.Server;
let deployer: http.Server;
let deployerUrl: string;

beforeAll(async () => {
  dockerServer = http.createServer((req, res) => {
    if (req.method === "GET" && req.url?.includes("/archive")) return sendTar(res);
    res.writeHead(req.method === "POST" ? 201 : 204, { "Content-Type": "application/json" });
    res.end(req.method === "POST" ? JSON.stringify({ Id: "bench" }) : "");
  });
  await new Promise<void>((r) => dockerServer.listen(socketPath, r));

  const { streamFineTuneExport } = await import("@/lib/serve-artifacts");
  deployer = http.createServer((req, res) => {
    const q = new URL(req.url ?? "", "http://deployer").searchParams;
    streamFineTuneExport(q.get("tag") ?? "", q.get("quant") ?? "", req, res).catch((e) => {
      res.writeHead(500);
      res.end(String(e));
    });
  });
  await new Promise<void>((r) => deployer.listen(0, "127.0.0.1", r));
  deployerUrl = `http://127.0.0.1:${(deployer.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((r) => deployer.close(r));
  await new Promise((r) => dockerServer.close(r));
  rmSync(dir, { recursive: true, force: true });
});

describe("export download throughput", () => {
  it(`TarFileExtractor passes ${FILE_BYTES / MB} MB fed in 16 KB chunks at well over ${MIN_MB_PER_S} MB/s`, () => {
    const head = header("model.gguf", FILE_BYTES);
    let got = 0;
    const ex = new TarFileExtractor((c) => void (got += c.length));
    const t0 = performance.now();
    ex.push(head);
    for (let sent = 0; sent < FILE_BYTES; sent += WRITE) ex.push(piece.subarray(0, Math.min(WRITE, FILE_BYTES - sent)));
    ex.push(Buffer.concat([pad(FILE_BYTES), END]));
    const mbps = FILE_BYTES / MB / ((performance.now() - t0) / 1000);
    console.log(`tar parser: ${mbps.toFixed(0)} MB/s`);
    expect(got).toBe(FILE_BYTES);
    expect(ex.complete).toBe(true);
    expect(mbps).toBeGreaterThan(MIN_MB_PER_S);
  }, 60_000);

  it(`whole chain (docker socket -> deployer -> fetch stream) moves ${FILE_BYTES / MB} MB at well over ${MIN_MB_PER_S} MB/s`, async () => {
    const t0 = performance.now();
    const upstream = await fetch(`${deployerUrl}/artifacts/finetune?tag=${TAG}&quant=q4_k_m`);
    expect(upstream.status).toBe(200);
    expect(upstream.headers.get("content-length")).toBe(String(FILE_BYTES));
    // Same hop as the frontend route: wrap the upstream body in a Response and read it out.
    const out = new Response(upstream.body, { status: 200 });
    let got = 0;
    const reader = out.body!.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      got += value.byteLength;
    }
    const mbps = got / MB / ((performance.now() - t0) / 1000);
    console.log(`whole chain: ${mbps.toFixed(0)} MB/s`);
    expect(got).toBe(FILE_BYTES);
    expect(mbps).toBeGreaterThan(MIN_MB_PER_S);
  }, 120_000);
});
