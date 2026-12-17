import fs from "node:fs";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

/**
 * Demo check: "New chat" keeps the engine and model picked in the previous chat. Before the fix it fell back to
 * the default Ollama model, so the next message silently loaded that model. Read-only, skips unless the target is
 * a demo build (same setup as tests/cherrypick-demo.spec.ts).
 *
 *   BASE_URL=http://localhost:3917 APP_PASSWORD=rantai-admin npx playwright test tests/chat-newchat-demo.spec.ts
 */
const BASE = (process.env.BASE_URL ?? "http://localhost:3917").replace(/\/+$/, "");
const SHOTS = process.env.CHERRYPICK_SHOTS ?? path.join(process.cwd(), "test-results", "cherrypick");

test.use({ viewport: { width: 1440, height: 900 } });

let isDemo = false;
test.beforeAll(async ({ browser }) => {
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

const chatBox = (page: Page) => page.getByPlaceholder("Ask anything…");

/** Send a message and return the body of its /api/chat request. */
async function send(page: Page, text: string) {
  const req = page.waitForRequest((r) => new URL(r.url()).pathname === "/api/chat" && r.method() === "POST");
  await chatBox(page).fill(text);
  await chatBox(page).press("Enter");
  const body = (await req).postDataJSON() as { model?: string; engine?: string };
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible({ timeout: 20_000 }); // the reply finished
  return body;
}

test("N1 New chat keeps the Ollama model picked before", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${BASE}/playground`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Ollama", exact: true }).click();
  // Nothing picked yet: the picker's button shows the hot default, or "Select model" when nothing is in memory.
  await page.getByRole("button", { name: /Select model|rantai-sealion-v3-ask/ }).first().click();
  await page.getByRole("button", { name: /qwen2\.5:3b-instruct/ }).last().click();
  await expect(page.getByRole("button", { name: /qwen2\.5:3b-instruct/ }).first()).toBeVisible();
  expect((await send(page, "first chat")).model).toBe("qwen2.5:3b-instruct");

  await page.getByRole("button", { name: "New chat" }).click();
  await expect(chatBox(page)).toHaveValue("");
  await expect(page.getByRole("button", { name: /qwen2\.5:3b-instruct/ }).first()).toBeVisible();
  await page.screenshot({ path: path.join(SHOTS, "nc-01-new-chat-keeps-ollama-model.png") });
  expect((await send(page, "second chat")).model).toBe("qwen2.5:3b-instruct");
  expect(errors).toEqual([]);
});

test("N2 New chat keeps the vLLM engine picked before", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${BASE}/playground`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "vLLM", exact: true }).click();
  expect((await send(page, "first chat")).engine).toBe("vllm");

  await page.getByRole("button", { name: "New chat" }).click();
  await page.screenshot({ path: path.join(SHOTS, "nc-02-new-chat-keeps-vllm.png") });
  const second = await send(page, "second chat");
  expect(second.engine).toBe("vllm");
  expect(errors).toEqual([]);
});
