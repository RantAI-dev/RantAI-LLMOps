import fs from "node:fs";
import path from "node:path";

import { expect, test, type Locator, type Page, type Request } from "@playwright/test";

/**
 * Demo check of the three cherry-pick features (docs/RENCANA-CHERRYPICK.md): the Dashboard "Get started" block,
 * assistant replies rendered as Markdown, and the Playground Compare tab. Read-only: it only opens pages, sends
 * prompts to the demo's canned replies and takes screenshots. It skips itself unless the target is a demo build.
 *
 *   RANTAI_DATA_DIR=$(mktemp -d) APP_PASSWORD= NEXT_PUBLIC_DEMO_MODE=true npx next start -p 3917
 *   BASE_URL=http://localhost:3917 APP_PASSWORD=rantai-admin npx playwright test tests/demo-smoke.spec.ts tests/cherrypick-demo.spec.ts
 *
 * Screenshots go to test-results/cherrypick/ (or to $CHERRYPICK_SHOTS).
 */
const BASE = (process.env.BASE_URL ?? "http://localhost:3917").replace(/\/+$/, "");
const SHOTS = process.env.CHERRYPICK_SHOTS ?? path.join(process.cwd(), "test-results", "cherrypick");

test.use({ viewport: { width: 1440, height: 900 } });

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
  fs.mkdirSync(SHOTS, { recursive: true });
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

async function shot(page: Page, name: string, fullPage = false) {
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage });
}

const LEARN: Array<[string, string]> = [
  ["Prepare a dataset", "/datasets"],
  ["Compare base vs fine-tune", "/evals?tab=retention"],
  ["Compare models side by side", "/playground?tab=compare"],
  ["Serve via the API gateway", "/deploy?tab=access"],
  ["Try speech", "/playground?tab=speech"],
  ["Run on CPU or edge", "/deploy?tab=edge"],
];

async function openDashboard(page: Page, waitUntil: "domcontentloaded" | "networkidle" = "domcontentloaded") {
  await page.goto(`${BASE}/dashboard`, { waitUntil });
}

// ---------- Dashboard: Get started ----------

test("D1 Get started is on the Dashboard at once", async ({ page }) => {
  const w = watch(page);
  await page.emulateMedia({ colorScheme: "light" });
  await openDashboard(page);
  await expect(page.getByRole("heading", { name: "Get started" })).toBeVisible({ timeout: 3_000 });
  for (const name of ["Open Playground", "Start fine-tuning", "Go to Deploy"]) {
    await expect(page.getByRole("link", { name })).toBeVisible();
  }
  const learn = page.getByRole("navigation", { name: "Learn" });
  for (const [name, href] of LEARN) await expect(learn.getByRole("link", { name })).toHaveAttribute("href", href);
  await expect(learn.getByRole("link")).toHaveCount(LEARN.length);
  await shot(page, "cp-01-dashboard-light");
  expect(w.pageErrors).toEqual([]);
  expect(w.badApi).toEqual([]);
});

test("D2 Hide collapses the block and it stays collapsed after a reload", async ({ page }) => {
  const w = watch(page);
  await openDashboard(page);
  await page.getByRole("button", { name: "Hide" }).click();
  await expect(page.getByRole("button", { name: "Show" })).toBeVisible();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("button", { name: "Show" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open Playground" })).toHaveCount(0);
  await shot(page, "cp-02-dashboard-collapsed");
  expect(w.pageErrors).toEqual([]);
});

test("D3 Show brings the cards back; dark theme is readable", async ({ page }) => {
  const w = watch(page);
  await openDashboard(page);
  await page.getByRole("button", { name: "Hide" }).click();
  await page.getByRole("button", { name: "Show" }).click();
  await expect(page.getByRole("link", { name: "Open Playground" })).toBeVisible();
  await page.emulateMedia({ colorScheme: "dark" });
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { name: "Get started" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open Playground" })).toBeVisible();
  await shot(page, "cp-03-dashboard-dark", true);
  expect(w.pageErrors).toEqual([]);
  expect(w.badApi).toEqual([]);
});

test("D4 the cards and Learn links go to the right place", async ({ page }) => {
  const w = watch(page);
  await openDashboard(page);
  const steps: Array<[string, RegExp]> = [
    ["Compare models side by side", /\/playground\?tab=compare$/],
    ["Open Playground", /\/playground$/],
    ["Start fine-tuning", /\/finetune$/],
    ["Go to Deploy", /\/deploy$/],
  ];
  for (const [name, url] of steps) {
    await page.getByRole("link", { name }).click();
    await expect(page).toHaveURL(url);
    await page.goBack({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Get started" })).toBeVisible();
  }
  expect(w.pageErrors).toEqual([]);
});

// ---------- Playground Chat: Markdown ----------

const chatBox = (page: Page) => page.getByPlaceholder("Ask anything…");
const assistantMd = (page: Page) => page.getByTestId("chat-markdown").last();

async function sendChat(page: Page, text: string) {
  await chatBox(page).fill(text);
  await chatBox(page).press("Enter");
}

test("M1 a reply renders as Markdown", async ({ page }) => {
  const w = watch(page);
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto(`${BASE}/playground`, { waitUntil: "networkidle" });
  await sendChat(page, "Show me a table");
  const md = assistantMd(page);
  await expect(md.getByRole("table")).toBeVisible();
  await expect(md.locator("pre")).toBeVisible();
  await expect(md.getByRole("button", { name: "Copy code" })).toBeVisible();
  const link = md.getByRole("link", { name: "vLLM documentation" });
  await expect(link).toBeVisible(); // the last line of the reply: the stream is finished
  await expect(link).toHaveAttribute("target", "_blank");
  expect(await link.getAttribute("rel")).toContain("noopener");
  await shot(page, "cp-04-chat-markdown-light");
  expect(w.pageErrors).toEqual([]);
  expect(w.badApi).toEqual([]);
});

test("M2 a reply that is still streaming renders without error", async ({ page }) => {
  const w = watch(page);
  await page.goto(`${BASE}/playground`, { waitUntil: "networkidle" });
  await sendChat(page, "Show me a table");
  await expect(assistantMd(page)).toContainText("Demo reply");
  await shot(page, "cp-05-chat-streaming");
  await expect(assistantMd(page).getByRole("link", { name: "vLLM documentation" })).toBeVisible();
  expect(w.pageErrors).toEqual([]);
});

test("M3 Copy code says Copied", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(BASE).origin });
  await page.goto(`${BASE}/playground`, { waitUntil: "networkidle" });
  await sendChat(page, "Show me a table");
  const copy = assistantMd(page).getByRole("button", { name: "Copy code" });
  await expect(assistantMd(page).getByRole("link", { name: "vLLM documentation" })).toBeVisible();
  await copy.click();
  await expect(copy).toContainText("Copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("curl -s");
});

test("M4 dark theme; a user message stays plain", async ({ page }) => {
  const w = watch(page);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto(`${BASE}/playground`, { waitUntil: "networkidle" });
  await page.reload({ waitUntil: "networkidle" });
  await sendChat(page, "**not bold**");
  await expect(page.getByText("**not bold**", { exact: true })).toBeVisible();
  await expect(page.locator("strong", { hasText: "not bold" })).toHaveCount(0);
  await expect(assistantMd(page).getByRole("link", { name: "vLLM documentation" })).toBeVisible();
  await shot(page, "cp-06-chat-markdown-dark");
  expect(w.pageErrors).toEqual([]);
});

// ---------- Playground Compare ----------

const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: true });
const columns = (page: Page) => page.getByTestId("compare-column");
const withStatus = (page: Page, status: string) => page.locator(`[data-testid="compare-column"][data-status="${status}"]`);
const stat = (col: Locator, label: string) => col.getByText(label, { exact: true }).locator("xpath=following-sibling::dd[1]");

async function openCompare(page: Page) {
  await page.goto(`${BASE}/playground?tab=compare`, { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { name: "Compare models" })).toBeVisible();
}
async function runCompare(page: Page, prompt: string) {
  await page.getByPlaceholder("Type a prompt to send to every selected model…").fill(prompt);
  await page.getByRole("button", { name: "Run comparison" }).click();
}

test("C1 the Compare tab opens with a demo banner and two different models", async ({ page }) => {
  const w = watch(page);
  await page.emulateMedia({ colorScheme: "light" });
  await openCompare(page);
  await expect(page.getByText(/^Demo: replies and timings below are samples/)).toBeVisible();
  const m1 = await page.getByLabel("Model 1", { exact: true }).inputValue();
  const m2 = await page.getByLabel("Model 2", { exact: true }).inputValue();
  expect(m1).not.toBe("");
  expect(m2).not.toBe("");
  expect(m1).not.toBe(m2);
  await shot(page, "cp-07-compare-empty");
  expect(w.pageErrors).toEqual([]);
  expect(w.badApi).toEqual([]);
});

test("C2-C3 three models run in parallel with the same settings, then every metric is shown", async ({ page }) => {
  const w = watch(page);
  await page.emulateMedia({ colorScheme: "light" });
  await openCompare(page);
  await page.getByRole("button", { name: "Add a model" }).click();
  await page.getByLabel("Model 3", { exact: true }).selectOption("ollama::rantai-sealion-v3-ask:latest");
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByLabel("System prompt").fill("Answer briefly.");
  await page.getByLabel("Temperature").fill("0.2");
  await page.getByRole("button", { name: "Settings" }).click(); // fold it again so the columns fit the screenshots

  const posts: Array<{ at: number; body: Record<string, unknown> }> = [];
  page.on("request", (r: Request) => {
    if (new URL(r.url()).pathname === "/api/chat" && r.method() === "POST") {
      posts.push({ at: Date.now(), body: r.postDataJSON() as Record<string, unknown> });
    }
  });
  await runCompare(page, "What is LoRA?");
  await expect(withStatus(page, "streaming").first()).toBeVisible();
  await shot(page, "cp-08-compare-streaming");

  await expect(withStatus(page, "done")).toHaveCount(3, { timeout: 20_000 });
  expect(posts).toHaveLength(3);
  expect(Math.max(...posts.map((p) => p.at)) - Math.min(...posts.map((p) => p.at))).toBeLessThan(1000);
  for (const p of posts) {
    expect((p.body.messages as Array<Record<string, string>>)[0]).toEqual({ role: "system", content: "Answer briefly." });
    expect(p.body.temperature).toBe(0.2);
    expect(p.body.onlyLoaded).toBe(true);
  }
  expect(new Set(posts.map((p) => p.body.model)).size).toBe(3);

  for (let i = 0; i < 3; i += 1) {
    const col = columns(page).nth(i);
    await expect(col.getByText("Sample", { exact: true })).toBeVisible();
    for (const label of ["First token", "Total time", "Output tokens", "Tokens/s"]) {
      const text = ((await stat(col, label).textContent()) ?? "").trim();
      expect(text, `${label} of column ${i + 1}`).not.toMatch(/^(—|0|0 ms|0\.0)$/);
      expect(text, `${label} of column ${i + 1}`).toMatch(/\d/);
    }
    await expect(col.locator("ul, ol, table").first()).toBeVisible(); // the reply is Markdown
  }
  await shot(page, "cp-09-compare-done-light", true);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveClass(/dark/);
  await shot(page, "cp-10-compare-done-dark", true);
  expect(w.pageErrors).toEqual([]);
  expect(w.badApi).toEqual([]);
});

test("C4 Stop ends the run and Run comes back", async ({ page }) => {
  const w = watch(page);
  await openCompare(page);
  await runCompare(page, "What is LoRA?");
  await expect(withStatus(page, "streaming").first()).toBeVisible();
  await page.getByRole("button", { name: "Stop all" }).click();
  await expect(page.getByRole("button", { name: "Run comparison" })).toBeVisible({ timeout: 3_000 });
  await expect(withStatus(page, "waiting").or(withStatus(page, "streaming"))).toHaveCount(0);
  const stopped = withStatus(page, "stopped");
  expect(await stopped.count()).toBeGreaterThan(0);
  for (let i = 0; i < (await stopped.count()); i += 1) await expect(stat(stopped.nth(i), "Total time")).toHaveText("—");
  await shot(page, "cp-11-compare-stopped");
  expect(w.pageErrors).toEqual([]);
});

test("C5 one model failing does not affect the others", async ({ page }) => {
  const w = watch(page);
  await page.route("**/api/chat", async (route) => {
    const body = route.request().postDataJSON() as { model?: string };
    if (body.model === "learn") {
      await route.fulfill({ status: 502, contentType: "application/json", body: JSON.stringify({ error: "Engine returned 502" }) });
    } else {
      await route.continue();
    }
  });
  await openCompare(page);
  await page.getByLabel("Model 2", { exact: true }).selectOption("vllm::learn");
  await runCompare(page, "What is LoRA?");
  await expect(withStatus(page, "error")).toHaveCount(1);
  await expect(columns(page).nth(1)).toContainText("Engine returned 502");
  await expect(withStatus(page, "done")).toHaveCount(1, { timeout: 20_000 });
  await expect(columns(page).nth(0)).toHaveAttribute("data-status", "done");
  await shot(page, "cp-12-compare-one-fails");
  expect(w.pageErrors).toEqual([]);
});

test("C6 a reply without a metrics frame shows — for tokens and tokens/s", async ({ page }) => {
  const w = watch(page);
  await page.route("**/api/chat", async (route) => {
    const body = route.request().postDataJSON() as { model?: string };
    if (body.model === "base") {
      await route.fulfill({
        status: 200,
        contentType: "text/event-stream",
        body: 'data: {"choices":[{"delta":{"content":"Hi"}}]}\n\ndata: [DONE]\n\n',
      });
    } else {
      await route.continue();
    }
  });
  await openCompare(page);
  await expect(page.getByLabel("Model 1", { exact: true })).toHaveValue("vllm::base");
  await runCompare(page, "What is LoRA?");
  const first = columns(page).nth(0);
  await expect(first).toHaveAttribute("data-status", "done", { timeout: 20_000 });
  await expect(stat(first, "Output tokens")).toHaveText("—");
  await expect(stat(first, "Tokens/s")).toHaveText("—");
  const ttft = ((await stat(first, "First token").textContent()) ?? "").trim();
  expect(ttft).not.toMatch(/^0( ms)?$/);
  expect(ttft).toMatch(/\d/);
  await shot(page, "cp-13-compare-missing-metrics");
  expect(w.pageErrors).toEqual([]);
});

test("C7 a running comparison survives a look at Chat", async ({ page }) => {
  const w = watch(page);
  await openCompare(page);
  await runCompare(page, "What is LoRA?");
  await expect(withStatus(page, "streaming").first()).toBeVisible();
  await tab(page, "Chat").click();
  await expect(page.getByPlaceholder("Ask anything…")).toBeVisible();
  await tab(page, "Compare").click();
  await expect(columns(page)).toHaveCount(2);
  await expect(withStatus(page, "done")).toHaveCount(2, { timeout: 20_000 });
  await expect(columns(page).nth(0).getByTestId("chat-markdown")).not.toBeEmpty();
  expect(w.pageErrors).toEqual([]);
});
