import { expect, test, type Page } from "@playwright/test";

/**
 * Online demo smoke: every sidebar page and the tabs a visitor opens must load without a page error, without a
 * failing /api answer, and with real content (no "not set up" empty states, no "Failed to ..." banners).
 * Read-only: it only opens pages and clicks tabs. It skips itself when the target is not a demo build, so it
 * cannot be pointed at a real box by mistake.
 *
 *   NEXT_PUBLIC_DEMO_MODE=true next build && next start -p 3917        (APP_PASSWORD empty, own RANTAI_DATA_DIR)
 *   BASE_URL=http://localhost:3917 APP_PASSWORD=rantai-admin npx playwright test tests/demo-smoke.spec.ts
 *   BASE_URL=https://rant-ai-llm-ops.vercel.app APP_PASSWORD=rantai-admin npx playwright test tests/demo-smoke.spec.ts
 */
const BASE = (process.env.BASE_URL ?? "http://localhost:3917").replace(/\/+$/, "");

const PAGES = [
  "/dashboard",
  "/models",
  "/models?tab=huggingface",
  "/datasets",
  "/datasets?tab=huggingface",
  "/finetune",
  "/finetune?tab=sweep",
  "/finetune?tab=compare",
  "/evals",
  "/evals?tab=grounding",
  "/evals?tab=classification",
  "/evals?tab=side-by-side",
  "/evals?tab=advanced",
  "/evals?tab=advanced&adv=asr",
  "/evals?tab=advanced&adv=tts",
  "/prompts",
  "/playground",
  "/playground?tab=compare",
  "/playground?tab=speech",
  "/deploy",
  "/deploy?tab=adapters",
  "/deploy?tab=speech",
  "/deploy?tab=edge",
  "/deploy?tab=access",
  "/deploy?tab=hardware",
  "/jobs",
  "/monitoring",
  "/learn",
  "/learn/a1",
  "/learn/c3",
  "/learn/c9",
  "/learn/d1",
  "/learn/e1",
  "/learn/f1",
  "/learn/g1",
  "/learn/m1",
  "/learn/p1",
  "/learn/r1",
  "/learn/s1",
  "/learn/w1",
  "/settings",
];

/** Text that means a screen fell back to an empty or error state instead of showing the demo data. */
const BAD_TEXT = /not set up|not configured|not connected|failed to|something went wrong|application error|could not be loaded|unreachable|\bNo [^.\n]{0,40} yet\b|\bNone yet\b/i;
/** Wording that is allowed to match BAD_TEXT on a given page: a real, intended notice rather than a failure. */
const ALLOWED: Record<string, RegExp[]> = {
  "/evals?tab=grounding": [/S3\/MinIO is not configured/i],
  // No fine-tune of the demo has a measured retention result, and none is made up: the empty state is the honest one.
  "Base vs fine-tune": [/No benchmarks for this model yet/i],
};

let isDemo = false;
test.beforeAll(async ({ browser }) => {
  // The login page draws its demo hint in the browser, so look at it in a browser that is not signed in.
  const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await ctx.newPage();
  try {
    await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    isDemo = await page.getByText(/Demo mode/).first().waitFor({ timeout: 10_000 }).then(() => true, () => false);
  } finally {
    await ctx.close();
  }
});
test.beforeEach(() => {
  test.skip(!isDemo, `${BASE} is not a demo build (its login page has no "Demo mode" text)`);
});

function watch(page: Page) {
  const pageErrors: string[] = [];
  const badApi: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  page.on("response", (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith("/api/") && r.status() >= 500) badApi.push(`${r.status()} ${u.pathname}`);
  });
  return { pageErrors, badApi };
}

async function mainText(page: Page): Promise<string> {
  return (await page.locator("main").first().innerText({ timeout: 20_000 })).trim();
}

function checkText(url: string, text: string) {
  let t = text;
  for (const ok of ALLOWED[url] ?? []) t = t.replace(ok, "");
  const hit = BAD_TEXT.exec(t);
  expect(hit?.[0] ?? null, `${url}: "${hit?.[0]}" appears on the page`).toBeNull();
}

/** Content check that waits for a tab to finish loading (a spinner or "loading" text is not content yet). */
async function expectGoodContent(page: Page, label: string, minChars: number, allowKey = label) {
  await expect(async () => {
    const text = await mainText(page);
    expect(text.length, `${label}: main has content`).toBeGreaterThanOrEqual(minChars);
    checkText(allowKey, text);
  }).toPass({ timeout: 15_000 });
}

test.describe("demo smoke: pages", () => {
  for (const url of PAGES) {
    test(url, async ({ page }) => {
      const w = watch(page);
      await page.goto(`${BASE}${url}`, { waitUntil: "networkidle", timeout: 45_000 });
      expect(new URL(page.url()).pathname, "stayed signed in").not.toBe("/login");
      await expectGoodContent(page, url, 200);
      await expect(page.getByText("Semantic Duo")).toHaveCount(0);
      expect(w.pageErrors, `${url}: page errors`).toEqual([]);
      expect(w.badApi, `${url}: failing API answers`).toEqual([]);
    });
  }
});

test.describe("demo smoke: sub-tabs and entry points", () => {
  test("/ goes to /dashboard", async ({ page }) => {
    await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(/\/dashboard/);
  });

  test("/duo is off (not found, no 503)", async ({ page }) => {
    const res = await page.goto(`${BASE}/duo`, { waitUntil: "domcontentloaded" });
    expect(res?.status()).toBe(404);
  });

  test("Evaluate / Benchmarks: Compare runs, Base vs fine-tune", async ({ page }) => {
    const w = watch(page);
    await page.goto(`${BASE}/evals`, { waitUntil: "networkidle" });
    for (const name of ["Compare runs", "Base vs fine-tune"]) {
      await page.getByRole("tab", { name: new RegExp(name, "i") }).or(page.getByRole("button", { name: new RegExp(name, "i") })).first().click();
      await page.waitForLoadState("networkidle");
      await expectGoodContent(page, name, 200);
    }
    expect(w.pageErrors).toEqual([]);
    expect(w.badApi).toEqual([]);
  });

  test("Evaluate / Advanced: Decision model and Vision model", async ({ page }) => {
    const w = watch(page);
    await page.goto(`${BASE}/evals?tab=advanced`, { waitUntil: "networkidle" });
    for (const name of ["Decision model", "Vision model"]) {
      await page.getByRole("tab", { name: new RegExp(name, "i") }).or(page.getByRole("button", { name: new RegExp(name, "i") })).first().click();
      await page.waitForLoadState("networkidle");
      await expectGoodContent(page, name, 200);
    }
    expect(w.pageErrors).toEqual([]);
    expect(w.badApi).toEqual([]);
  });

  test("Playground / Speech: Speak", async ({ page }) => {
    const w = watch(page);
    await page.goto(`${BASE}/playground?tab=speech`, { waitUntil: "networkidle" });
    await page.getByRole("tab", { name: /^Speak/i }).or(page.getByRole("button", { name: /^Speak/i })).first().click();
    await page.waitForLoadState("networkidle");
    await expectGoodContent(page, "playground speak", 150);
    expect(w.pageErrors).toEqual([]);
    expect(w.badApi).toEqual([]);
  });

  test("a change is refused politely (no 500, nothing saved)", async ({ page }) => {
    await page.goto(`${BASE}/dashboard`, { waitUntil: "networkidle" });
    const res = await page.evaluate(async () => {
      const r = await fetch("/api/edge/machines", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "x", url: "https://x.example.com" }),
      });
      return { status: r.status, body: (await r.json()) as { demo?: boolean } };
    });
    expect(res.status).toBe(200);
    expect(res.body.demo).toBe(true);
  });
});
