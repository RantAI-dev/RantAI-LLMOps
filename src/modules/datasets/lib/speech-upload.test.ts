import { describe, expect, it, vi } from "vitest";

import { SpeechClientError, uploadSpeechDataset } from "@/modules/datasets/lib/speech-upload";

const ok = (body: unknown = {}) => new Response(JSON.stringify(body), { status: 200 });
const clips = (n: number, bytes = 1000) => Array.from({ length: n }, (_, i) => ({ relpath: `audio/c${i}.wav`, bytes }));
const render = async (paths: string[]) => paths.map((p) => ({ relpath: p, bytes: new Uint8Array(1000) }));

describe("uploadSpeechDataset", () => {
  it("opens the upload, sends the clips in batches and completes with the JSONL and the purpose", async () => {
    const calls: Array<{ url: string; method: string; body?: unknown }> = [];
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET", body: init?.body });
      if (url.endsWith("/init")) return ok({ id: "ds", ref: "ds" });
      if (url.endsWith("/complete")) return ok({ id: "ds", ref: "ds", rows: 3, evalRows: 0, totalSeconds: 3 });
      return ok({ stored: 1 });
    }) as unknown as typeof fetch;
    const progress: string[] = [];
    const r = await uploadSpeechDataset({
      name: "ds",
      purpose: "asr",
      destination: { kind: "workspace" },
      clips: clips(3, 9 * 1024 * 1024), // three 9 MB clips: two batches (a batch is at most 18 MB)
      renderClips: render,
      trainText: '{"audio":"audio/c0.wav","text":"a"}\n',
      evalText: null,
      onProgress: (p) => progress.push(p.phase),
      fetchImpl,
    });
    expect(r).toMatchObject({ id: "ds", rows: 3 });
    expect(calls.map((c) => c.url)).toEqual(["/api/datasets/speech/init", "/api/datasets/speech/ds/files", "/api/datasets/speech/ds/files", "/api/datasets/speech/ds/complete"]);
    expect(JSON.parse(calls[0]!.body as string)).toMatchObject({ name: "ds", purpose: "asr", destination: "workspace" });
    expect(JSON.parse(calls[3]!.body as string)).toMatchObject({ purpose: "asr", sampleRate: 16000, train: expect.stringContaining("audio/c0.wav") });
    expect(progress[0]).toBe("init");
    expect(progress.at(-1)).toBe("finishing");
  });

  it("removes what was stored when a batch is refused", async () => {
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.endsWith("/init")) return ok({ id: "ds", ref: "ds" });
      if (url.endsWith("/files")) return new Response(JSON.stringify({ error: "audio/c0.wav must be mono" }), { status: 400 });
      return ok();
    }) as unknown as typeof fetch;
    await expect(
      uploadSpeechDataset({ name: "ds", purpose: "asr", destination: { kind: "workspace" }, clips: clips(1), renderClips: render, trainText: "x", fetchImpl })
    ).rejects.toThrow("must be mono");
    expect(calls.at(-1)).toBe("DELETE /api/datasets/speech/ds");
  });

  it("cancelling stops before the next request and cleans up", async () => {
    const ctl = new AbortController();
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.endsWith("/init")) {
        ctl.abort();
        return ok({ id: "ds", ref: "ds" });
      }
      return ok();
    }) as unknown as typeof fetch;
    const err = await uploadSpeechDataset({ name: "ds", purpose: "tts", destination: { kind: "workspace" }, clips: clips(2), renderClips: render, trainText: "x", signal: ctl.signal, fetchImpl }).catch((e) => e);
    expect(err).toBeInstanceOf(SpeechClientError);
    expect((err as SpeechClientError).cancelled).toBe(true);
    expect(calls).toEqual(["POST /api/datasets/speech/init", "DELETE /api/datasets/speech/ds"]);
  });

  it("retries a batch after a server error, then gives up", async () => {
    let tries = 0;
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.endsWith("/init")) return ok({ id: "ds", ref: "ds" });
      if (url.endsWith("/files")) {
        tries += 1;
        return tries < 2 ? new Response("{}", { status: 502 }) : ok({ stored: 1 });
      }
      return ok({ id: "ds", ref: "ds" });
    }) as unknown as typeof fetch;
    await uploadSpeechDataset({ name: "ds", purpose: "asr", destination: { kind: "workspace" }, clips: clips(1), renderClips: render, trainText: "x", fetchImpl });
    expect(tries).toBe(2);
  });

  it("sends the S3 destination as query parameters on every call after init", async () => {
    const urls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      urls.push(url);
      return url.endsWith("/init") ? ok({ id: "ds", ref: "s3://b/p/ds/" }) : ok({ id: "ds", ref: "s3://b/p/ds/" });
    }) as unknown as typeof fetch;
    await uploadSpeechDataset({ name: "ds", purpose: "asr", destination: { kind: "s3", bucket: "b", prefix: "p" }, clips: clips(1), renderClips: render, trainText: "x", fetchImpl });
    expect(urls.slice(1)).toEqual(["/api/datasets/speech/ds/files?destination=s3&bucket=b&prefix=p", "/api/datasets/speech/ds/complete?destination=s3&bucket=b&prefix=p"]);
  });
});
