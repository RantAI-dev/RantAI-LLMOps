import { expect, test, type APIRequestContext } from "@playwright/test";

/**
 * Every API route, swept twice: once with no session to prove the gate holds,
 * and once signed in to prove the handler answers and validates its input.
 *
 * The browser suites exercise the paths a person walks; this one covers the
 * endpoints behind the buttons nobody clicked, including the destructive ones
 * (delete, stop, reconcile) that are easiest to break unnoticed.
 *
 * Nothing here starts a GPU job or downloads a model: every write is either
 * rejected at validation or reverted in the same test.
 */
const BASE = process.env.BASE_URL ?? "http://10.17.254.27:3000";

/** GET routes that must answer 200 for a signed-in caller. */
const READ_ROUTES = [
  "/api/adapters",
  "/api/compute/gpu-metrics",
  "/api/compute/providers",
  "/api/conversations",
  "/api/dashboard/inference-stats",
  "/api/datasets/list",
  "/api/datasets/s3-config",
  "/api/evals/classification",
  "/api/evals/grounding",
  "/api/evals/jobs",
  "/api/evals/options",
  "/api/evals/vlm",
  "/api/evals/vlm/sets",
  "/api/evals/asr",
  "/api/evals/asr/sets",
  "/api/speech/engines",
  "/api/serve/speech/asr",
  "/api/serve/speech/tts",
  "/api/serve/speech/models",
  "/api/evals/tts",
  "/api/evals/tts/sets",
  "/api/finetune/jobs",
  "/api/finetune/options",
  "/api/hub/base-models",
  "/api/hub/datasets",
  "/api/hub/models",
  "/api/models",
  "/api/models/catalog",
  "/api/prompts",
  "/api/serve/gateway",
  "/api/serve/info",
  "/api/serve/vllm",
  "/api/settings",
  "/api/tasks/list",
  "/api/traces",
];

/** POST routes and the field each one must insist on. */
const REQUIRED_FIELD = [
  { path: "/api/chat", missing: /messages/i },
  { path: "/api/datasets/delete", missing: /datasetId/i },
  { path: "/api/evals/submit", missing: /model|benchmark/i },
  { path: "/api/finetune/export", missing: /fusedModelId/i },
  { path: "/api/finetune/submit", missing: /baseModel|dataset|adaptorName/i },
  { path: "/api/generations/complete", missing: /prompt/i },
  { path: "/api/models/delete", missing: /modelIds/i },
  { path: "/api/models/download", missing: /model/i },
  { path: "/api/models/load", missing: /modelId/i },
];

/** Routes that must never be reachable without a session. */
const GATED = [
  ...READ_ROUTES,
  "/api/tasks/does-not-exist/output",
  "/api/prompts/does-not-exist",
  "/api/chat-images/" + "0".repeat(64),
  "/api/evals/vlm/does-not-exist",
  "/api/evals/vlm/sets/does-not-exist",
  "/api/evals/vlm/sets/does-not-exist/image?path=images/a.png",
  "/api/evals/asr/does-not-exist",
  "/api/finetune/does-not-exist/artifacts",
  "/api/finetune/does-not-exist/artifacts/sample_orpheus_after_training.wav",
  "/api/evals/asr/sets/does-not-exist/audio?path=audio/0001.wav",
  // Semantic Duo: the gateway pass-through and the live room relay
  "/api/duo/gw/v1/kb",
  "/api/duo/gw/healthz",
  "/api/duo/gw/metrics",
  "/api/duo/rooms/00000000-0000-0000-0000-000000000000/live",
];

test.describe("Auth gate", () => {
  test("every route refuses an unauthenticated caller", async ({ playwright }) => {
    // `use.storageState` in the config applies to contexts created here too, so
    // the session has to be cleared explicitly — otherwise this "anonymous"
    // caller silently carries the suite's cookie and every route looks open.
    const anon: APIRequestContext = await playwright.request.newContext({
      storageState: { cookies: [], origins: [] },
    });
    const leaks: string[] = [];

    for (const path of GATED) {
      const res = await anon.get(BASE + path);
      if (res.status() !== 401) leaks.push(`GET ${path} -> ${res.status()}`);
    }
    for (const { path } of REQUIRED_FIELD) {
      const res = await anon.post(BASE + path, { data: {} });
      if (res.status() !== 401) leaks.push(`POST ${path} -> ${res.status()}`);
    }
    for (const path of ["/api/adapters/reconcile", "/api/serve/vllm/stop", "/api/chat-images", "/api/evals/vlm", "/api/evals/vlm/sets", "/api/evals/asr", "/api/evals/asr/sets", "/api/speech/transcribe", "/api/speech/speak", "/api/serve/speech/asr", "/api/serve/speech/asr/stop", "/api/serve/speech/tts", "/api/serve/speech/tts/stop", "/api/evals/tts", "/api/evals/tts/sets", "/api/datasets/speech/init", "/api/duo/gw/v1/chat/stream", "/api/duo/gw/v1/kb", "/api/duo/rooms/00000000-0000-0000-0000-000000000000/live"]) {
      const res = await anon.post(BASE + path, { data: {} });
      if (res.status() !== 401) leaks.push(`POST ${path} -> ${res.status()}`);
    }

    await anon.dispose();
    expect(leaks, `routes reachable while signed out:\n${leaks.join("\n")}`).toHaveLength(0);
  });
});

test.describe("Read routes answer", () => {
  for (const path of READ_ROUTES) {
    test(`GET ${path}`, async ({ request }) => {
      const res = await request.get(BASE + path);
      expect(res.status(), await res.text()).toBe(200);
      // A 200 that is not JSON means a handler fell through to an HTML error page.
      expect(res.headers()["content-type"] ?? "").toMatch(/json/);
    });
  }
});

test.describe("Config-dependent routes report cleanly", () => {
  // The grounding eval sets live in an S3 bucket that S3_ALLOWED_BUCKETS does not
  // permit on this deployment. The handler must say so in JSON rather than crash.
  test("GET /api/evals/grounding/eval-sets explains a blocked bucket", async ({ request }) => {
    const res = await request.get(`${BASE}/api/evals/grounding/eval-sets`);
    expect([200, 502]).toContain(res.status());
    const body = await res.text();
    expect(body).toMatch(/^\{/);
    if (res.status() === 502) expect(body).toMatch(/bucket|S3_ALLOWED_BUCKETS/i);
  });
});

test.describe("Write routes validate their input", () => {
  for (const { path, missing } of REQUIRED_FIELD) {
    test(`POST ${path} rejects an empty body`, async ({ request }) => {
      const res = await request.post(BASE + path, { data: {} });
      expect(res.status()).toBe(400);
      expect(await res.text()).toMatch(missing);
    });
  }

  test("malformed JSON is rejected, not crashed on", async ({ request }) => {
    const res = await request.post(`${BASE}/api/finetune/submit`, {
      headers: { "Content-Type": "application/json" },
      data: "{not json",
    });
    expect(res.status()).toBe(400);
  });
});

test.describe("Destructive routes refuse unknown ids", () => {
  test("deleting a dataset that does not exist does not 500", async ({ request }) => {
    const res = await request.post(`${BASE}/api/datasets/delete`, {
      data: { datasetId: "definitely-no-such-dataset-xyz" },
    });
    expect(res.status()).toBeLessThan(500);
  });

  test("deleting a model that does not exist does not 500", async ({ request }) => {
    const res = await request.post(`${BASE}/api/models/delete`, {
      data: { modelIds: ["definitely-no-such-model-xyz"] },
    });
    expect(res.status()).toBeLessThan(500);
  });

  test("exporting an unknown fine-tune does not 500", async ({ request }) => {
    const res = await request.post(`${BASE}/api/finetune/export`, {
      data: { fusedModelId: "definitely-no-such-job-xyz" },
    });
    expect(res.status()).toBeLessThan(500);
  });

  test("a prompt id that does not exist reads as 404", async ({ request }) => {
    const res = await request.get(`${BASE}/api/prompts/definitely-no-such-prompt-xyz`);
    expect(res.status()).toBe(404);
  });
});

test.describe("Chat images", () => {
  // A 1x1 PNG: the smallest real image, so nothing large is stored on the box.
  const PNG_1X1 =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

  test("store, read back with immutable caching, refuse junk", async ({ request }) => {
    const up = await request.post(`${BASE}/api/chat-images`, { data: { dataUrl: PNG_1X1 } });
    expect(up.status(), await up.text()).toBe(200);
    const { ref } = await up.json();
    expect(ref).toMatch(/^\/api\/chat-images\/[a-f0-9]{64}$/);

    const got = await request.get(BASE + ref);
    expect(got.status()).toBe(200);
    expect(got.headers()["content-type"]).toBe("image/png");
    expect(got.headers()["cache-control"]).toMatch(/immutable/);

    expect((await request.get(`${BASE}/api/chat-images/not-a-hash`)).status()).toBe(404);
    const junk = await request.post(`${BASE}/api/chat-images`, { data: { dataUrl: "data:text/html;base64,PGI+" } });
    expect(junk.status()).toBe(400);
  });
});

test.describe("Prompt versions", () => {
  test("a new version is recorded and listed", async ({ request }) => {
    const name = `api-${Date.now().toString(36)}-prompt`;
    const created = await request.post(`${BASE}/api/prompts`, {
      data: { name, text: "Versi pertama." },
    });
    expect(created.status(), await created.text()).toBe(201);
    const id = (await created.json())?.prompt?.id;
    expect(id, "create returned no prompt id").toBeTruthy();

    try {
      // /versions is POST-only: it ADDS a version. Empty text must be refused.
      const blank = await request.post(`${BASE}/api/prompts/${encodeURIComponent(id)}/versions`, {
        data: { text: "   " },
      });
      expect(blank.status()).toBe(400);

      const v2 = await request.post(`${BASE}/api/prompts/${encodeURIComponent(id)}/versions`, {
        data: { text: "Versi kedua.", note: "dari uji API" },
      });
      expect(v2.status(), await v2.text()).toBeLessThan(300);

      // The prompt now carries both versions.
      const read = await request.get(`${BASE}/api/prompts/${encodeURIComponent(id)}`);
      expect(read.status()).toBe(200);
      const detail = await read.text();
      expect(detail).toMatch(/Versi kedua/);
    } finally {
      // Delete even when an assertion above failed, so no test prompt is left on the box.
      await request.delete(`${BASE}/api/prompts/${encodeURIComponent(id)}`);
    }
  });
});

test.describe("Per-id routes", () => {
  // These take an id from live data, so they can only be reached by looking one
  // up first — which is why they had no coverage until now.
  test("a real fine-tune job reads back its detail", async ({ request }) => {
    const list = await (await request.get(`${BASE}/api/finetune/jobs`)).json();
    const jobs = list?.jobs ?? list?.data ?? (Array.isArray(list) ? list : []);
    test.skip(jobs.length === 0, "no fine-tune jobs on this deployment");

    const id = jobs[0].id;
    const res = await request.get(`${BASE}/api/finetune/jobs/${encodeURIComponent(id)}`);
    expect(res.status(), await res.text()).toBe(200);
    expect(await res.text()).toContain(String(id));
  });

  test("a real task reads back its detail and its log", async ({ request }) => {
    const list = await (await request.get(`${BASE}/api/tasks/list`)).json();
    const jobs = list?.jobs ?? [];
    test.skip(jobs.length === 0, "no tasks on this deployment");

    // /api/tasks/[id] is DELETE-only; the readable part is its output.
    const id = jobs[0].id;
    expect(
      (await request.get(`${BASE}/api/tasks/${encodeURIComponent(id)}/output`)).status(),
    ).toBe(200);
    expect((await request.get(`${BASE}/api/tasks/${encodeURIComponent(id)}`)).status()).toBe(405);
  });

  test("eval samples come back for a finished run", async ({ request }) => {
    const list = await (await request.get(`${BASE}/api/evals/jobs`)).json();
    const jobs = (list?.jobs ?? list?.data ?? []) as Array<{ id: string; status: string }>;
    const done = jobs.find((j) => j.status === "COMPLETE");
    test.skip(!done, "no completed eval on this deployment");

    const res = await request.get(
      `${BASE}/api/evals/jobs/${encodeURIComponent(done!.id)}/samples`,
    );
    // Samples may legitimately be absent for an old run; it must not 500.
    expect(res.status()).toBeLessThan(500);
  });

  test("a malformed eval job id is refused", async ({ request }) => {
    const res = await request.get(`${BASE}/api/evals/jobs/..%2F..%2Fetc/samples`);
    expect(res.status()).toBeGreaterThanOrEqual(400);
    expect(res.status()).toBeLessThan(500);
  });

  test("speech eval routes answer an unknown or unsafe id without a 5xx", async ({ request }) => {
    expect((await request.get(`${BASE}/api/evals/asr/no-such-run-xyz`)).status()).toBe(404);
    expect([400, 404]).toContain((await request.get(`${BASE}/api/evals/asr/..%2F..%2Fetc`)).status());
    expect([400, 404]).toContain((await request.get(`${BASE}/api/evals/asr/sets/..%2F..%2Fetc/audio?path=audio/0001.wav`)).status());
    // Starting a run needs a model and a set; nothing is started here.
    const bad = await request.post(`${BASE}/api/evals/asr`, { data: {} });
    expect(bad.status()).toBe(400);
    expect(await bad.text()).toMatch(/model/i);
  });

  test("tts eval and speak routes answer an unknown or unsafe id without a 5xx", async ({ request }) => {
    expect((await request.get(`${BASE}/api/evals/tts/no-such-run-xyz`)).status()).toBe(404);
    expect([400, 404]).toContain((await request.get(`${BASE}/api/evals/tts/..%2F..%2Fetc`)).status());
    expect([400, 404]).toContain((await request.get(`${BASE}/api/evals/tts/no-such-run-xyz/audio?n=0`)).status());
    expect([400, 404]).toContain((await request.get(`${BASE}/api/evals/tts/no-such-run-xyz/audio?n=-1`)).status());
    // Starting a run needs a model, a set and a judge; nothing is started here.
    const bad = await request.post(`${BASE}/api/evals/tts`, { data: {} });
    expect(bad.status()).toBe(400);
    expect(await bad.text()).toMatch(/model/i);
    // Nothing is spoken: the body is refused before any engine is called (503 only on an instance without a TTS engine).
    const empty = await request.post(`${BASE}/api/speech/speak`, { data: { model: "any", input: "   " } });
    expect([400, 503]).toContain(empty.status());
    const long = await request.post(`${BASE}/api/speech/speak`, { data: { model: "any", input: "a".repeat(1001) } });
    expect([413, 503]).toContain(long.status());
  });

  test("vision eval routes answer an unknown or unsafe id without a 5xx", async ({ request }) => {
    for (const path of ["/api/evals/vlm/no-such-run-xyz", "/api/evals/vlm/sets/no-such-set-xyz"]) {
      expect((await request.get(BASE + path)).status(), path).toBe(404);
    }
    for (const path of ["/api/evals/vlm/..%2F..%2Fetc", "/api/evals/vlm/sets/..%2F..%2Fetc"]) {
      expect([400, 404], path).toContain((await request.get(BASE + path)).status());
    }
    expect((await request.get(`${BASE}/api/evals/vlm/sets/no-such-set-xyz/image?path=images/a.png`)).status()).toBe(404);
    // Starting a run needs a model and a set; nothing is started here.
    const bad = await request.post(`${BASE}/api/evals/vlm`, { data: {} });
    expect(bad.status()).toBe(400);
    expect(await bad.text()).toMatch(/model/i);
    const noFile = await request.post(`${BASE}/api/evals/vlm/sets`, { multipart: { name: "api-no-file", scoring: "exact" } });
    expect(noFile.status()).toBe(400);
    expect(await noFile.text()).toMatch(/ZIP/i);
  });

  test("classification eval detail handles an unknown id", async ({ request }) => {
    const res = await request.get(`${BASE}/api/evals/classification/no-such-run-xyz`);
    expect(res.status()).toBeLessThan(500);
  });

  test("deleting a provider that does not exist is refused with a message", async ({
    request,
  }) => {
    // The handler answers 502 when the backend refuses the delete — an upstream
    // failure, deliberately distinct from a bad request. What matters is that it
    // says so in JSON rather than throwing.
    const res = await request.delete(`${BASE}/api/compute/providers/no-such-provider-xyz`);
    expect([400, 404, 502]).toContain(res.status());
    expect(await res.text()).toMatch(/^\{/);
  });
});

test.describe("Dataset create", () => {
  test("rejects a body with no rows", async ({ request }) => {
    const res = await request.post(`${BASE}/api/datasets/create`, {
      data: { name: "api-empty-rows" },
    });
    expect(res.status()).toBe(400);
    expect(await res.text()).toMatch(/row|name/i);
  });

  test("builds a dataset from rows, then removes it", async ({ request }) => {
    const name = `api-${Date.now().toString(36)}-built`;
    const created = await request.post(`${BASE}/api/datasets/create`, {
      data: {
        name,
        rows: [
          { prompt: "Apa ibu kota Indonesia?", completion: "Jakarta." },
          { prompt: "Berapa 2+2?", completion: "4." },
        ],
      },
    });
    expect(created.status(), await created.text()).toBeLessThan(300);

    const listed = await (await request.get(`${BASE}/api/datasets/list`)).text();
    expect(listed).toContain(name);

    // The rows must be readable back, not just the name registered.
    const preview = await request.get(
      `${BASE}/api/datasets/preview?id=${encodeURIComponent(name)}&limit=10`,
    );
    expect(preview.status()).toBe(200);
    expect(await preview.text()).toMatch(/Jakarta/);

    const removed = await request.post(`${BASE}/api/datasets/delete`, {
      data: { datasetId: name },
    });
    expect(removed.status()).toBeLessThan(300);
  });
});

test.describe("Session", () => {
  test("logout invalidates the session", async ({ playwright }) => {
    const password = process.env.APP_PASSWORD ?? "";
    // Start genuinely signed out, or the post-logout assertion would be met by
    // the suite's own inherited cookie rather than by a fresh login.
    const ctx = await playwright.request.newContext({
      storageState: { cookies: [], origins: [] },
    });
    const login = await ctx.post(`${BASE}/api/auth/login`, { data: { password } });
    // Skip rather than fail if this run has spent its rate-limit window.
    if (login.status() === 429) {
      await ctx.dispose();
      test.skip();
      return;
    }
    expect(login.status()).toBe(200);
    expect((await ctx.get(`${BASE}/api/tasks/list`)).status()).toBe(200);

    const out = await ctx.post(`${BASE}/api/auth/logout`, { data: {} });
    expect(out.status()).toBeLessThan(400);
    expect((await ctx.get(`${BASE}/api/tasks/list`)).status()).toBe(401);
    await ctx.dispose();
  });
});
