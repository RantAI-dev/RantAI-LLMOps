// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The real routes and the real speech-dataset library, against a fake Transformer Lab: what matters is what each
// request is answered and what ends up stored.
const tl = vi.hoisted(() => ({
  datasets: new Map<string, Map<string, Uint8Array | string>>(),
  staging: new Map<string, { filename: string; bytes: Uint8Array }>(),
  denied: null as Response | null,
}));

vi.mock("@/lib/auth", () => ({ guardApi: vi.fn(async () => tl.denied) }));
vi.mock("@/lib/tl-fetch", () => ({
  tlFetch: vi.fn(async (url: string, init?: RequestInit) => {
    const u = new URL(url, "http://tl");
    const q = u.searchParams;
    const id = q.get("dataset_id") ?? "";
    if (u.pathname === "/data/list") return Response.json([...tl.datasets.keys()].map((d) => ({ dataset_id: d })));
    if (u.pathname === "/data/new") {
      tl.datasets.set(id, new Map());
      return Response.json({ status: "success", dataset_id: id });
    }
    if (u.pathname === "/data/delete") {
      tl.datasets.delete(id);
      return Response.json({ status: "success" });
    }
    if (u.pathname === "/upload/init") {
      const b = JSON.parse(String(init!.body)) as { filename: string };
      const uid = String(tl.staging.size + 1).padStart(32, "0");
      tl.staging.set(uid, { filename: b.filename, bytes: new Uint8Array() });
      return Response.json({ upload_id: uid });
    }
    const chunk = /^\/upload\/(\w+)\/chunk$/.exec(u.pathname);
    if (chunk) {
      tl.staging.get(chunk[1]!)!.bytes = init!.body as Uint8Array;
      return Response.json({ received: [0] });
    }
    if (/^\/upload\/\w+\/complete$/.test(u.pathname)) return Response.json({ temp_path: "x" });
    if (/^\/upload\/\w+$/.test(u.pathname) && init?.method === "DELETE") return Response.json({ status: "deleted" });
    if (u.pathname === "/data/fileupload") {
      const ds = tl.datasets.get(id);
      if (!ds) return new Response("no dataset", { status: 404 });
      const uid = q.get("upload_id");
      if (uid) {
        ds.set(q.get("relpath")!, tl.staging.get(uid)!.bytes);
        tl.staging.delete(uid);
      } else {
        for (const [, v] of (init!.body as FormData).entries()) ds.set((v as File).name, await (v as File).text());
      }
      return Response.json({ status: "success" });
    }
    if (u.pathname === "/data/files") {
      const ds = tl.datasets.get(id);
      if (!ds) return new Response("nope", { status: 404 });
      return Response.json([...ds].map(([relpath, v]) => ({ relpath, size: typeof v === "string" ? v.length : v.byteLength })));
    }
    if (u.pathname === "/data/file") {
      const v = tl.datasets.get(id)?.get(q.get("relpath")!);
      return v === undefined ? new Response("nf", { status: 404 }) : new Response(v as BodyInit);
    }
    return new Response("not found", { status: 404 });
  }),
  unwrapList: (x: unknown) => x,
}));
vi.mock("@/lib/s3", () => ({
  putObject: vi.fn(),
  listObjects: vi.fn(async () => []),
  deleteObject: vi.fn(),
  s3Configured: () => false,
  assertAllowedBucket: () => undefined,
}));
vi.mock("@/lib/log", () => ({ logServerError: vi.fn() }));
vi.mock("@/lib/tasks-server", () => ({ allExperimentIds: vi.fn(), createTlExperiment: vi.fn(), resolveJobExperiment: vi.fn() }));
vi.mock("@/lib/models-catalog", () => ({ fetchAdaptors: vi.fn() }));

import { GET as audioRoute } from "@/app/api/datasets/speech/[id]/audio/route";
import { POST as completeRoute } from "@/app/api/datasets/speech/[id]/complete/route";
import { POST as filesRoute } from "@/app/api/datasets/speech/[id]/files/route";
import { DELETE as deleteRoute } from "@/app/api/datasets/speech/[id]/route";
import { POST as initRoute } from "@/app/api/datasets/speech/init/route";
import { GET as previewRoute } from "@/app/api/datasets/preview/route";
import { encodeWavPcm16 } from "@/lib/wav";

const ctx = (id = "fleurs") => ({ params: Promise.resolve({ id }) });
const req = (path: string, init?: RequestInit) => new NextRequest(`http://localhost${path}`, init);
const tone = (sec: number, rate: number) => Float32Array.from({ length: Math.round(sec * rate) }, (_, i) => 0.3 * Math.sin(i / 20));
const wav = (sec = 1, rate = 16000) => encodeWavPcm16(tone(sec, rate), rate);

/** A 44.1 kHz stereo WAV: the header says so, the bytes after it do not matter to the check. */
function stereo44k(): Uint8Array {
  const out = new Uint8Array(44 + 4 * 44100);
  const v = new DataView(out.buffer);
  const put = (at: number, s: string) => [...s].forEach((c, i) => (out[at + i] = c.charCodeAt(0)));
  put(0, "RIFF");
  v.setUint32(4, out.length - 8, true);
  put(8, "WAVE");
  put(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 2, true);
  v.setUint32(24, 44100, true);
  v.setUint32(28, 44100 * 4, true);
  v.setUint16(32, 4, true);
  v.setUint16(34, 16, true);
  put(36, "data");
  v.setUint32(40, 4 * 44100, true);
  return out;
}
function monoAt(rate: number): Uint8Array {
  return wav(1, rate);
}

const batch = (pairs: Array<[string, Uint8Array]>) => {
  const form = new FormData();
  for (const [rel, bytes] of pairs) {
    form.append("relpath", rel);
    form.append("file", new Blob([bytes as BlobPart]), rel.split("/").pop() ?? "x");
  }
  return form;
};
const post = (path: string, body: unknown) => req(path, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
const rowsOf = (n: number, prefix = "c") => Array.from({ length: n }, (_, i) => JSON.stringify({ audio: `audio/${prefix}${i}.wav`, text: `kalimat ${i}`, language: "id" })).join("\n") + "\n";
const open = async (name = "fleurs", purpose = "asr") => {
  const res = await initRoute(post("/api/datasets/speech/init", { name, purpose }));
  expect(res.status).toBe(200);
  return (await res.json()) as { id: string; ref: string };
};

beforeEach(() => {
  tl.datasets.clear();
  tl.staging.clear();
  tl.denied = null;
  (globalThis as { __rantaiSpeechUploads?: Map<string, unknown> }).__rantaiSpeechUploads?.clear();
});

describe("auth", () => {
  it("signed-out requests get 401", async () => {
    tl.denied = Response.json({ error: "Unauthorized" }, { status: 401 });
    expect((await initRoute(post("/api/datasets/speech/init", { name: "x" }))).status).toBe(401);
    expect((await filesRoute(req("/api/datasets/speech/x/files", { method: "POST", body: batch([]) }), ctx("x"))).status).toBe(401);
    expect((await completeRoute(post("/api/datasets/speech/x/complete", {}), ctx("x"))).status).toBe(401);
    expect((await deleteRoute(req("/api/datasets/speech/x", { method: "DELETE" }), ctx("x"))).status).toBe(401);
    expect((await audioRoute(req("/api/datasets/speech/x/audio?path=audio/a.wav"), ctx("x"))).status).toBe(401);
    expect(tl.datasets.size).toBe(0);
  });
});

describe("files", () => {
  it("stores a mono 16 kHz WAV under audio/ and counts it", async () => {
    const { id } = await open();
    const res = await filesRoute(req(`/api/datasets/speech/${id}/files`, { method: "POST", body: batch([["audio/c0.wav", wav()], ["audio/c1.wav", wav(2)]]) }), ctx(id));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ stored: 2 });
    expect([...tl.datasets.get(id)!.keys()].sort()).toEqual(["audio/c0.wav", "audio/c1.wav"]);
  });

  it("a non-WAV file is refused 400", async () => {
    const { id } = await open();
    const mp3 = Uint8Array.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0x21, 1, 2, 3, 4]);
    const res = await filesRoute(req(`/api/datasets/speech/${id}/files`, { method: "POST", body: batch([["audio/c0.wav", mp3]]) }), ctx(id));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("not a WAV");
    expect(tl.datasets.get(id)!.size).toBe(0);
  });

  it("a stereo WAV is refused 400", async () => {
    const { id } = await open();
    const res = await filesRoute(req(`/api/datasets/speech/${id}/files`, { method: "POST", body: batch([["audio/c0.wav", stereo44k()]]) }), ctx(id));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("mono");
  });

  it("a 44.1 kHz WAV is refused 400", async () => {
    const { id } = await open();
    const res = await filesRoute(req(`/api/datasets/speech/${id}/files`, { method: "POST", body: batch([["audio/c0.wav", monoAt(44100)]]) }), ctx(id));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("16 kHz");
  });

  it("a 24 kHz clip is refused for a speech recognition dataset", async () => {
    const { id } = await open("asr-ds", "asr");
    const res = await filesRoute(req(`/api/datasets/speech/${id}/files`, { method: "POST", body: batch([["audio/c0.wav", monoAt(24000)]]) }), ctx(id));
    expect(res.status).toBe(400);
    const tts = await open("tts-ds", "tts");
    expect((await filesRoute(req(`/api/datasets/speech/${tts.id}/files`, { method: "POST", body: batch([["audio/c0.wav", monoAt(24000)]]) }), ctx(tts.id))).status).toBe(200);
  });

  it("relpath ../x.wav is refused", async () => {
    const { id } = await open();
    for (const rel of ["audio/../x.wav", "x.wav", "images/x.wav", "audio/x.mp3", "/audio/x.wav"]) {
      const res = await filesRoute(req(`/api/datasets/speech/${id}/files`, { method: "POST", body: batch([[rel, wav()]]) }), ctx(id));
      expect(res.status, rel).toBe(400);
    }
    expect(tl.datasets.get(id)!.size).toBe(0);
  });

  it("refuses a clip over 30 s and one under 0.3 s", async () => {
    const { id } = await open();
    const long = await filesRoute(req(`/api/datasets/speech/${id}/files`, { method: "POST", body: batch([["audio/l.wav", wav(31)]]) }), ctx(id));
    expect((await long.json()).error).toContain("longer than 30 s");
    const short = await filesRoute(req(`/api/datasets/speech/${id}/files`, { method: "POST", body: batch([["audio/s.wav", wav(0.1)]]) }), ctx(id));
    expect((await short.json()).error).toContain("shorter than 0.3 s");
  });

  it("refuses a request over 20 MB with 413 and an unknown upload with 404", async () => {
    const { id } = await open();
    const r = req(`/api/datasets/speech/${id}/files`, { method: "POST", body: batch([["audio/c0.wav", wav()]]), headers: { "content-length": String(23 * 1024 * 1024) } });
    expect((await filesRoute(r, ctx(id))).status).toBe(413);
    expect((await filesRoute(req("/api/datasets/speech/nope/files", { method: "POST", body: batch([["audio/c0.wav", wav()]]) }), ctx("nope"))).status).toBe(404);
  });
});

describe("complete", () => {
  const fill = async (id: string, n: number, prefix = "c") => {
    const res = await filesRoute(req(`/api/datasets/speech/${id}/files`, { method: "POST", body: batch(Array.from({ length: n }, (_, i) => [`audio/${prefix}${i}.wav`, wav(1.5)] as [string, Uint8Array])) }), ctx(id));
    expect(res.status).toBe(200);
  };

  it("complete writes speech.json", async () => {
    const { id } = await open();
    await fill(id, 24);
    await fill(id, 6, "e");
    const res = await completeRoute(post(`/api/datasets/speech/${id}/complete`, { train: rowsOf(24), eval: rowsOf(6, "e"), purpose: "asr", sampleRate: 16000 }), ctx(id));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: "fleurs", kind: "speech", purpose: "asr", sampleRate: 16000, rows: 24, evalRows: 6, totalSeconds: 45 });
    const files = tl.datasets.get("fleurs")!;
    expect(files.has("train.jsonl") && files.has("eval.jsonl") && files.has("speech.json")).toBe(true);
    const manifest = JSON.parse(files.get("speech.json") as string);
    expect(manifest).toMatchObject({ kind: "speech", purpose: "asr", sampleRate: 16000, rows: 24, evalRows: 6, totalSeconds: 45 });
    expect(typeof manifest.createdAt).toBe("number");
  });

  it("complete with a missing audio file is 400, and the dataset is deleted", async () => {
    const { id } = await open();
    await fill(id, 24);
    const res = await completeRoute(post(`/api/datasets/speech/${id}/complete`, { train: rowsOf(24) + JSON.stringify({ audio: "audio/lost.wav", text: "hilang" }) + "\n", purpose: "asr", sampleRate: 16000 }), ctx(id));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("audio/lost.wav");
    expect(tl.datasets.has("fleurs")).toBe(false);
  });

  it("refuses the wrong sample rate for the purpose, too few rows, and a body that is not usable", async () => {
    const a = await open("a");
    await fill(a.id, 24);
    expect((await completeRoute(post(`/api/datasets/speech/${a.id}/complete`, { train: rowsOf(24), purpose: "asr", sampleRate: 24000 }), ctx(a.id))).status).toBe(400);
    const b = await open("b");
    await fill(b.id, 5);
    const few = await completeRoute(post(`/api/datasets/speech/${b.id}/complete`, { train: rowsOf(5), purpose: "asr", sampleRate: 16000 }), ctx(b.id));
    expect((await few.json()).error).toContain("at least 20");
    const c = await open("c");
    expect((await completeRoute(post(`/api/datasets/speech/${c.id}/complete`, { purpose: "asr", sampleRate: 16000 }), ctx(c.id))).status).toBe(400);
    expect((await completeRoute(req(`/api/datasets/speech/${c.id}/complete`, { method: "POST", body: "nope" }), ctx(c.id))).status).toBe(400);
  });
});

describe("abort, preview and playback", () => {
  it("cancel deletes what was stored", async () => {
    const { id } = await open("gone");
    await filesRoute(req(`/api/datasets/speech/${id}/files`, { method: "POST", body: batch([["audio/c0.wav", wav()]]) }), ctx(id));
    expect((await deleteRoute(req(`/api/datasets/speech/${id}`, { method: "DELETE" }), ctx(id))).status).toBe(200);
    expect(tl.datasets.has("gone")).toBe(false);
  });

  it("init refuses a taken name with 409 and a bad purpose with 400", async () => {
    tl.datasets.set("taken", new Map());
    expect((await initRoute(post("/api/datasets/speech/init", { name: "taken" }))).status).toBe(409);
    expect((await initRoute(post("/api/datasets/speech/init", { name: "x", purpose: "music" }))).status).toBe(400);
  });

  it("a finished dataset is previewed with audio paths and its clips are served as audio/wav", async () => {
    const { id } = await open();
    await filesRoute(req(`/api/datasets/speech/${id}/files`, { method: "POST", body: batch(Array.from({ length: 22 }, (_, i) => [`audio/c${i}.wav`, wav()] as [string, Uint8Array])) }), ctx(id));
    await completeRoute(post(`/api/datasets/speech/${id}/complete`, { train: rowsOf(22), purpose: "asr", sampleRate: 16000 }), ctx(id));
    const prev = await previewRoute(req(`/api/datasets/preview?id=${id}`));
    const body = await prev.json();
    expect(body).toMatchObject({ speech: true, columns: ["audio", "text"], purpose: "asr" });
    expect(body.rows).toHaveLength(22);
    expect(body.rows[0]).toEqual({ audio: "audio/c0.wav", text: "kalimat 0" });
    const a = await audioRoute(req(`/api/datasets/speech/${id}/audio?path=audio/c0.wav`), ctx(id));
    expect(a.status).toBe(200);
    expect(a.headers.get("content-type")).toBe("audio/wav");
    expect(a.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await a.arrayBuffer()).byteLength).toBe(wav().byteLength);
  });

  it("the audio route refuses ../ and anything that is not a stored WAV", async () => {
    tl.datasets.set("d", new Map<string, Uint8Array | string>([["audio/a.wav", new TextEncoder().encode("not audio")], ["train.jsonl", "{}"]]));
    for (const p of ["audio/../train.jsonl", "train.jsonl", "audio/a.wav", "audio/none.wav", ""]) {
      expect((await audioRoute(req(`/api/datasets/speech/d/audio?path=${encodeURIComponent(p)}`), ctx("d"))).status, p).toBe(404);
    }
    expect((await audioRoute(req("/api/datasets/speech/..%2Fx/audio?path=audio/a.wav"), ctx("../x"))).status).toBe(404);
  });
});
