// @vitest-environment node
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { header } from "@/lib/tar-fixture";

const docker = vi.hoisted(() => ({
  dockerArchiveStream: vi.fn(),
  dockerAvailable: vi.fn(() => true),
  dockerCreate: vi.fn(),
  dockerPull: vi.fn(),
  dockerRemove: vi.fn(),
}));
vi.mock("@/lib/docker-client", () => docker);

import { _resetArtifactLockForTest, streamFineTuneExport } from "@/lib/serve-artifacts";

const content = Buffer.from(Array.from({ length: 3000 }, (_, i) => i % 199));
const tar = Buffer.concat([header("rantai-ask-ab12cd34.q4_k_m.gguf", content.length), content, Buffer.alloc((512 - (content.length % 512)) % 512), Buffer.alloc(1024)]);

function fakeRes() {
  const chunks: Buffer[] = [];
  const res = new EventEmitter() as EventEmitter & {
    headers?: Record<string, string>; status?: number; headersSent: boolean; writableEnded: boolean; destroyed: boolean;
    writeHead: (s: number, h: Record<string, string>) => void; write: (c: Buffer) => boolean; end: () => void; destroy: () => void;
  };
  res.headersSent = false;
  res.writableEnded = false;
  res.destroyed = false;
  res.writeHead = (s, h) => { res.status = s; res.headers = h; res.headersSent = true; };
  res.write = (c) => { chunks.push(Buffer.from(c)); return true; };
  res.end = () => { res.writableEnded = true; };
  res.destroy = () => { res.destroyed = true; };
  return { res, body: () => Buffer.concat(chunks) };
}

function upstreamOf(buf: Buffer, status = 200, split = 700) {
  const stream = new PassThrough();
  const destroy = vi.fn();
  setImmediate(() => {
    for (let i = 0; i < buf.length; i += split) stream.write(buf.subarray(i, i + split));
    stream.end();
  });
  return { status, stream, destroy };
}

describe("streamFineTuneExport", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _resetArtifactLockForTest();
    docker.dockerAvailable.mockReturnValue(true);
    docker.dockerRemove.mockResolvedValue({ status: 204, text: "", json: null });
    docker.dockerCreate.mockResolvedValue({ status: 201, text: "", json: { Id: "x" } });
  });

  it("streams the file out of the tar with its exact Content-Length, from a never-started helper with the TL volume read-only", async () => {
    docker.dockerArchiveStream.mockResolvedValue(upstreamOf(tar));
    const { res, body } = fakeRes();
    await streamFineTuneExport("rantai-ask-ab12cd34", "q4_k_m", new EventEmitter() as never, res as never);
    expect(res.status).toBe(200);
    expect(res.headers).toMatchObject({ "Content-Length": "3000", "Content-Type": "application/octet-stream" });
    expect(res.headers!["Content-Disposition"]).toContain('filename="rantai-ask-ab12cd34.q4_k_m.gguf"');
    expect(body().equals(content)).toBe(true);
    expect(res.writableEnded).toBe(true);

    const [name, cfg] = docker.dockerCreate.mock.calls[0];
    expect((cfg as { HostConfig: { Binds: string[] } }).HostConfig.Binds).toEqual(["rantai-llmops_tl_data:/tl:ro"]);
    expect(docker.dockerArchiveStream).toHaveBeenCalledWith(name, "/tl/rantai_merged/rantai-ask-ab12cd34/rantai-ask-ab12cd34.q4_k_m.gguf");
    expect(docker.dockerRemove).toHaveBeenCalledWith(name); // helper container removed afterwards
  });

  it("answers 404 when the file is not on the volume, before sending any head, and still cleans up", async () => {
    docker.dockerArchiveStream.mockResolvedValue(upstreamOf(Buffer.from('{"message":"not found"}'), 404));
    const { res } = fakeRes();
    await expect(streamFineTuneExport("rantai-ask-ab12cd34", "f16", new EventEmitter() as never, res as never)).rejects.toMatchObject({ status: 404, message: expect.stringContaining("f16") });
    expect(res.headersSent).toBe(false);
    expect(docker.dockerRemove).toHaveBeenCalled();
  });

  it("cuts the connection when the stream ends before the whole file arrived (no short file passed off as complete)", async () => {
    docker.dockerArchiveStream.mockResolvedValue(upstreamOf(tar.subarray(0, 512 + 1200)));
    const { res } = fakeRes();
    await streamFineTuneExport("rantai-ask-ab12cd34", "q4_k_m", new EventEmitter() as never, res as never);
    expect(res.destroyed).toBe(true);
    expect(res.writableEnded).toBe(false);
  });

  it("refuses a bad tag or quant without touching Docker, and a second download while one runs (409)", async () => {
    const { res } = fakeRes();
    await expect(streamFineTuneExport("../etc", "q4_k_m", new EventEmitter() as never, res as never)).rejects.toMatchObject({ status: 400 });
    await expect(streamFineTuneExport("rantai-ask-ab12cd34", "q9", new EventEmitter() as never, res as never)).rejects.toMatchObject({ status: 400 });
    expect(docker.dockerCreate).not.toHaveBeenCalled();

    let release!: () => void;
    docker.dockerCreate.mockImplementationOnce(() => new Promise((r) => { release = () => r({ status: 201, text: "", json: {} }); }));
    docker.dockerArchiveStream.mockResolvedValue(upstreamOf(tar));
    const first = streamFineTuneExport("rantai-ask-ab12cd34", "q4_k_m", new EventEmitter() as never, fakeRes().res as never);
    await expect(streamFineTuneExport("rantai-ask-ab12cd34", "q4_k_m", new EventEmitter() as never, res as never)).rejects.toMatchObject({ status: 409 });
    release();
    await first;
    // the lock is free again
    docker.dockerArchiveStream.mockResolvedValue(upstreamOf(tar));
    await streamFineTuneExport("rantai-ask-ab12cd34", "q4_k_m", new EventEmitter() as never, fakeRes().res as never);
  });

  it("answers 503 without a Docker socket", async () => {
    docker.dockerAvailable.mockReturnValue(false);
    await expect(streamFineTuneExport("rantai-ask-ab12cd34", "q4_k_m", new EventEmitter() as never, fakeRes().res as never)).rejects.toMatchObject({ status: 503 });
  });
});
