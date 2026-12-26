import fs from "node:fs";
import path from "node:path";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { TRACKS } from "../src/modules/learn/content/course";
import { SCHEDULES } from "../src/modules/learn/lib/diffusion";

/**
 * Demo check of the Learn menu (docs/RENCANA-LEARN.md section 7.2): overview, lesson page, progress, search,
 * keyboard, 404s and "nothing leaves this origin". Read-only apart from the browser's own localStorage. It skips itself
 * unless the target is a demo build.
 *
 *   RANTAI_DATA_DIR=$(mktemp -d) APP_PASSWORD= NEXT_PUBLIC_DEMO_MODE=true npx next start -p 3917
 *   BASE_URL=http://localhost:3917 APP_PASSWORD=rantai-admin npx playwright test tests/demo-smoke.spec.ts tests/learn-demo.spec.ts
 *
 * Screenshots go to test-results/learn/ (or to $LEARN_SHOTS).
 */
const BASE = (process.env.BASE_URL ?? "http://localhost:3917").replace(/\/+$/, "");
const SHOTS = process.env.LEARN_SHOTS ?? path.join(process.cwd(), "test-results", "learn");

test.use({ viewport: { width: 1440, height: 900 } });

/** Lessons that exist in this build; the "finished" state of the Continue card needs all of them completed. */
const AVAILABLE = TRACKS.flatMap((t) => t.lessons).filter((l) => l.status === "available").map((l) => l.id);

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
  const badResponses: string[] = [];
  const requests: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  page.on("response", (r) => {
    if (r.status() >= 500) badResponses.push(`${r.status()} ${new URL(r.url()).pathname}`);
  });
  page.on("request", (r) => requests.push(r.url()));
  return { pageErrors, badResponses, requests };
}

async function shot(page: Page, name: string, fullPage = false) {
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage });
}

/** Opens a Learn page with an empty progress store (each test gets a fresh browser context, but be explicit). */
async function open(page: Page, url: string, clear = true) {
  await page.goto(`${BASE}${url}`, { waitUntil: "domcontentloaded" });
  if (clear) {
    await page.evaluate(() => window.localStorage.removeItem("rantai.learn.v1"));
    await page.reload({ waitUntil: "domcontentloaded" });
  }
}

const figure = (page: Page, id: string): Locator => page.locator(`figure[data-figure="${id}"]`);

async function expectNoMathErrors(page: Page) {
  await expect(page.locator(".katex-error")).toHaveCount(0);
  await expect(page.locator("[data-figure-error]")).toHaveCount(0);
}

// ---------- overview ----------

test("L1 Sidebar -> Learn opens the course overview", async ({ page }) => {
  const w = watch(page);
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto(`${BASE}/dashboard`, { waitUntil: "domcontentloaded" });
  await page.getByRole("complementary").getByRole("link", { name: "Learn", exact: true }).click();
  await expect(page).toHaveURL(/\/learn$/);
  await expect(page.getByRole("heading", { level: 1, name: "Learn", exact: true })).toBeVisible();
  await expect(page.getByText("Based on Smiley Learn (ParagonCorp): tracks A–C adapted, tracks D–W reproduced with permission.").first()).toBeVisible();

  const a = page.locator('section[data-track="a"]');
  await expect(a.getByRole("link", { name: /Numbers in, numbers out/ })).toHaveAttribute("href", "/learn/a1");
  await expect(a.getByRole("link", { name: /The neuron, and the bend/ })).toHaveAttribute("href", "/learn/a2");

  // The course is finished: every lesson of every track is linked exactly once from its track, and nothing is labelled as coming later.
  for (const t of TRACKS) {
    const sec = page.locator(`section[data-track="${t.id}"]`);
    for (const l of t.lessons) await expect(sec.locator(`a[href="/learn/${l.id}"]`), l.id).toHaveCount(1);
  }
  await expect(page.getByText("Coming in a later update")).toHaveCount(0);
  await expect(page.locator("section[data-track]")).toHaveCount(TRACKS.length);
  await expect(page.getByTestId("course-stats")).toContainText(`${AVAILABLE.length} lessons`);
  await expect(page.getByTestId("course-stats")).toContainText("85 lessons");
  await shot(page, "learn-01-overview-empty");
  expect(w.pageErrors).toEqual([]);
});

test("L2 header search for 'course' lands on /learn", async ({ page }) => {
  await page.goto(`${BASE}/dashboard`, { waitUntil: "domcontentloaded" });
  const box = page.getByRole("combobox", { name: "Go to a page" });
  await box.fill("course");
  await expect(page.getByRole("listbox").getByRole("option", { name: "Learn" })).toBeVisible();
  await box.press("Enter");
  await expect(page).toHaveURL(/\/learn$/);
});

// ---------- a lesson ----------

test("L3 A1 opens with its kicker, table of contents and typeset maths", async ({ page }) => {
  const w = watch(page);
  await page.emulateMedia({ colorScheme: "light" });
  await open(page, "/learn/a1");
  await expect(page.getByTestId("lesson-kicker")).toContainText("A1 · Lesson 1 of 8");
  await expect(page.getByTestId("lesson-footer").locator("xpath=following-sibling::p")).toHaveText("Adapted from Smiley Learn (ParagonCorp)");
  await expect(page.getByTestId("lesson-kicker")).toContainText("min read");
  await expect(page.getByRole("heading", { level: 1, name: "Numbers in, numbers out" })).toBeVisible();
  const toc = page.getByRole("navigation", { name: "On this page" });
  for (const h of ["A matrix is many dot products", "The limit of a matrix", "Key takeaways", "Check your understanding", "Exercises", "Further reading"]) {
    await expect(toc.getByRole("link", { name: h })).toBeVisible();
  }
  expect(await page.locator(".katex").count()).toBeGreaterThan(5);
  await expect(figure(page, "a1-dot")).toBeVisible();
  await expect(figure(page, "a1-matmul")).toBeVisible();
  await expect(figure(page, "a1-space")).toBeVisible();
  await expectNoMathErrors(page);
  await shot(page, "learn-04-a1-top");
  expect(w.pageErrors).toEqual([]);
  expect(w.badResponses).toEqual([]);
});

test("L4 a1-dot: moving a slider changes the sum", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await open(page, "/learn/a1");
  const fig = figure(page, "a1-dot");
  await fig.scrollIntoViewIfNeeded();
  const sum = fig.getByTestId("dot-sum");
  await expect(sum).toHaveText("3.70");
  await fig.getByRole("slider", { name: /^x1/ }).fill("2");
  await expect(sum).toHaveText("4.50");
  await fig.getByRole("button", { name: "Opposite" }).click();
  expect(Number(await sum.textContent())).toBeLessThan(0);
  await fig.getByRole("button", { name: "Same way" }).click();
  expect(Number(await sum.textContent())).toBeGreaterThan(5);
  await shot(page, "learn-05-a1-figure-dot");
});

test("L5 a check question: wrong, then right, and the choice survives a reload", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await open(page, "/learn/a1");
  const q = page.getByTestId("check-q1");
  await q.scrollIntoViewIfNeeded();
  await q.getByRole("button", { name: "Draw a curved decision boundary" }).click();
  await expect(q.getByRole("status")).toContainText("Not quite.");
  await expect(q.getByTestId("check-why")).toContainText("Composing straight-line maps");
  await shot(page, "learn-06-a1-quiz-wrong");
  await q.getByRole("button", { name: "No: the pair is exactly one matrix in disguise" }).click();
  await expect(q.getByRole("status")).toContainText("Correct.");
  await shot(page, "learn-07-a1-quiz-right");
  await page.reload({ waitUntil: "domcontentloaded" });
  const again = page.getByTestId("check-q1");
  await expect(again.getByRole("status")).toContainText("Correct.");
  await expect(again.getByRole("button", { name: "No: the pair is exactly one matrix in disguise" })).toHaveAttribute("aria-pressed", "true");
});

test("L6 an exercise: wrong, hint, right with Enter, worked solution", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await open(page, "/learn/a1");
  const ex = page.getByTestId("exercise-e1");
  await ex.scrollIntoViewIfNeeded();
  const input = ex.getByLabel(/Your answer to exercise 1/);
  await input.fill("5");
  await ex.getByRole("button", { name: "Check" }).click();
  await expect(ex.getByRole("status")).toContainText("Not yet. Try the hint.");
  await ex.getByRole("button", { name: "Hint" }).click();
  await expect(ex.getByTestId("exercise-hint")).toBeVisible();
  await input.fill("-0.2");
  await input.press("Enter");
  await expect(ex.getByRole("status")).toContainText("Correct.");
  await expect(page.getByTestId("exercise-counter")).toHaveText("1 of 3 solved");
  await ex.getByRole("button", { name: "Show solution" }).click();
  await expect(ex.getByTestId("exercise-solution")).toBeVisible();
  await expect(ex.getByTestId("exercise-solution").locator(".katex").first()).toBeVisible();
  await shot(page, "learn-08-a1-exercise-solution");
  // the number box also reads large-number shorthand
  const e2 = page.getByTestId("exercise-e2");
  await e2.getByLabel(/Your answer to exercise 2/).fill("6,553,600");
  await e2.getByRole("button", { name: "Check" }).click();
  await expect(e2.getByRole("status")).toContainText("Correct.");
  await expect(page.getByTestId("exercise-counter")).toHaveText("2 of 3 solved");
});

test("L7 arrow keys move between lessons", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await open(page, "/learn/a1");
  await expect(page.getByTestId("lesson-view")).toHaveAttribute("data-lesson", "a1");
  await page.locator("article h1").click();
  await page.keyboard.press("ArrowRight");
  await expect(page).toHaveURL(/\/learn\/a2$/);
  await expect(page.getByTestId("lesson-view")).toHaveAttribute("data-lesson", "a2");
  await page.keyboard.press("ArrowLeft");
  await expect(page).toHaveURL(/\/learn\/a1$/);
  // typing in a number box must not change lesson
  await page.getByTestId("exercise-e1").scrollIntoViewIfNeeded();
  await page.getByTestId("exercise-e1").getByLabel(/Your answer/).fill("1");
  await page.getByTestId("exercise-e1").getByLabel(/Your answer/).press("ArrowRight");
  await expect(page).toHaveURL(/\/learn\/a1$/);
});

test("L8 Mark as complete shows up on the overview, with Continue pointing at the lesson", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await open(page, "/learn/a1");
  await page.getByTestId("lesson-footer").scrollIntoViewIfNeeded();
  await shot(page, "learn-09-a1-footer-prevnext");
  await page.getByRole("button", { name: "Mark as complete" }).click();
  await expect(page.getByRole("button", { name: "Completed" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("link", { name: "Learn", exact: true }).first().click();
  await expect(page).toHaveURL(/\/learn$/);
  await expect(page.getByTestId("course-progress-text")).toHaveText(/^1 of \d+ lessons completed$/);
  await expect(page.getByTestId("done-a1")).toBeVisible();
  // A1 is done, so Continue moves on to the next lesson instead of pointing back at A1
  await expect(page.getByTestId("continue-card")).toContainText("Up next: A2 ·");
  await expect(page.getByTestId("continue-card")).not.toContainText("A1 ·");
  await shot(page, "learn-02-overview-progress");
  // reset asks first, then clears
  await page.getByRole("button", { name: "Reset progress" }).click();
  await expect(page.getByText("Progress is stored in this browser only. Reset it?")).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Reset progress" }).click();
  await expect(page.getByTestId("course-progress-text")).toHaveText(/^0 of \d+ lessons completed$/);
  await expect(page.getByTestId("done-a1")).toHaveCount(0);
});

test("L9 search the course from the overview", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await open(page, "/learn");
  const box = page.getByRole("combobox", { name: "Search lessons" });
  await expect(box).toHaveAttribute("placeholder", "Search lessons…");
  await page.keyboard.press("/");
  await expect(box).toBeFocused();
  await box.fill("layer");
  const opts = page.getByRole("listbox").getByRole("option");
  await expect(opts.first()).toBeVisible();
  expect(await opts.count()).toBeGreaterThanOrEqual(2);
  await expect(opts.first()).toContainText("A2");
  await expect(opts.first().locator("mark").first()).toBeVisible();
  await shot(page, "learn-03-search");
  await box.press("Enter"); // the top hit is a heading, so the URL carries its anchor (the search index holds titles, headings, the first sentence of each section and the takeaways)
  await expect(page).toHaveURL(/\/learn\/a2#a-layer-makes-several-cuts$/);

  await open(page, "/learn");
  await box.fill("layer");
  await expect(opts.nth(1)).toBeVisible();
  await box.press("ArrowDown");
  await expect(opts.nth(1)).toHaveAttribute("aria-selected", "true");
  await box.press("Enter");
  await expect(page).toHaveURL(/\/learn\/a8#one-layer-where-the-variance-goes$/);
});

// ---------- not found, themes, and what leaves the page ----------

test("L13 unknown lessons are a 404", async ({ page }) => {
  // Every lesson of the catalogue exists now; an id beyond the last of each track and a made-up one are not pages.
  for (const id of ["zz", "w7", "c13"]) {
    const res = await page.goto(`${BASE}/learn/${id}`, { waitUntil: "domcontentloaded" });
    expect(res?.status(), id).toBe(404);
    await expect(page.getByText("Page not found")).toBeVisible();
  }
});

test("L14 (every lesson of all twelve tracks) every lesson renders without page errors, maths errors or empty figures", async ({ page }) => {
  const w = watch(page);
  await page.emulateMedia({ colorScheme: "light" });
  for (const [id, figs] of [
    ["a1", ["a1-dot", "a1-matmul", "a1-space"]],
    ["a2", ["a2-neuron", "a2-acts", "a2-layer"]],
    ["a3", ["a3-playground"]],
    ["a4", ["a4-descent", "a4-chain"]],
    ["a5", ["a5-softmax", "a5-surprise"]],
    ["a6", ["a6-optim", "a6-schedule"]],
    ["a7", ["a7-gap"]],
    ["a8", ["a8-depth", "a8-curves"]],
    ["b1", ["b1-split", "b1-merge", "b1-encode"]],
    ["b2", ["b2-embed", "b2-arith"]],
    ["b3", ["b3-ngram"]],
    ["b4", ["b4-window"]],
    ["b5", ["b5-bptt"]],
    ["c1", ["c1-bottleneck"]],
    ["c2", ["c2-qkv"]],
    ["c3", ["c3-matrix"]],
    ["c4", ["c4-heads"]],
    ["c5", ["c5-rope"]],
    ["c6", ["c6-resid", "c6-mlp"]],
    ["c7", ["c7-norm"]],
    ["c8", ["c8-flow"]],
    ["c9", ["c9-sample", "c9-generate"]],
    ["c10", ["c10-circuits"]],
    ["c11", ["c11-shape"]],
    ["c12", ["c12-count"]],
    ["d1", ["d1-train"]],
    ["d2", ["d2-scale"]],
    ["d3", ["d3-lora"]],
    ["d4", ["d4-template"]],
    ["d5", ["d5-ppo"]],
    ["d6", ["d6-bench"]],
    ["d7", ["d7-rlvr"]],
    ["d8", ["d8-distil"]],
    ["d9", ["d9-eval"]],
    ["e1", ["e1-quant"]],
    ["e2", ["e2-kv"]],
    ["e3", ["e3-moe"]],
    ["e4", ["e4-spec"]],
    ["e5", ["e5-serve"]],
    ["e6", ["e6-roof"]],
    ["e7", ["e7-flash"]],
    ["f1", ["f1-gguf"]],
    ["f2", ["f2-lens"]],
    ["f3", ["f3-steer"]],
    ["f4", ["f4-calib"]],
    ["g1", ["g1-catalogue"]],
    ["g2", ["g2-shared", "g2-recipe"]],
    ["g3", ["g3-sparse", "g3-routing"]],
    ["g4", ["g4-cache"]],
    ["g5", ["g5-hybrid"]],
    ["g6", ["g6-loop"]],
    ["g7", ["g7-ternary"]],
    ["g8", ["g8-modes"]],
    ["g9", ["g9-draft"]],
    ["g10", ["g10-sealion"]],
    ["g11", ["g1-catalogue"]],
    ["m1", ["m1-conv", "m1-stack"]],
    ["m2", ["m2-patches"]],
    ["m3", ["m3-clip"]],
    ["m4", ["m4-vlm"]],
    ["m5", ["m5-diffusion"]],
    ["p1", ["p1-icl"]],
    ["p2", ["p2-vote"]],
    ["p3", ["p3-rag"]],
    ["p4", ["p4-agent"]],
    ["p5", ["p5-judge"]],
    ["p6", ["p6-inject"]],
    ["r1", ["r1-grid"]],
    ["r2", ["r2-qlearn"]],
    ["r3", ["r3-pg"]],
    ["r4", ["r4-race"]],
    ["r5", ["r5-dagger", "r5-bt"]],
    ["r6", ["r6-mcts"]],
    ["s1", ["s1-cost"]],
    ["s2", ["s2-fuse"]],
    ["s3", ["s3-formats"]],
    ["s4", ["s4-plan"]],
    ["s5", ["s5-crawl"]],
    ["s6", ["s6-fit"]],
    ["w1", ["w1-map"]],
    ["w2", ["w2-superposition"]],
    ["w3", ["w3-patching"]],
    ["w4", ["w4-grid"]],
    ["w5", ["w5-gate"]],
    ["w6", ["w6-objective"]],
  ] as const) {
    await open(page, `/learn/${id}`, false);
    for (const f of figs) {
      const fig = figure(page, f);
      await fig.scrollIntoViewIfNeeded();
      await expect(fig).toBeVisible();
      // most figures draw an svg or canvas; the text-based ones (b1, b3, b4) show a readout instead
      await expect(fig.locator("svg, canvas, [data-testid]").first()).toBeVisible();
      await expect(fig.locator("figcaption")).not.toBeEmpty();
    }
    await expectNoMathErrors(page);
    await expect(page.locator("[data-figure-loading]")).toHaveCount(0);
  }
  expect(w.pageErrors).toEqual([]);
  expect(w.badResponses).toEqual([]);
});

test("L10 a3 playground: training lowers the loss, Pause stops it, and the page survives a held-out switch", async ({ page }) => {
  const w = watch(page);
  await page.emulateMedia({ colorScheme: "light" });
  await open(page, "/learn/a3");
  const fig = figure(page, "a3-playground");
  await fig.scrollIntoViewIfNeeded();
  await expect(fig.locator("canvas").first()).toBeVisible();
  // the spiral is the slow dataset, so the loss is still moving after a few seconds
  await fig.getByLabel("Dataset").selectOption({ label: "Spiral" });
  await fig.getByRole("button", { name: "Wide" }).click();
  const loss = async () => Number((await fig.getByTestId("play-loss").innerText()).replace(/[^0-9.]/g, ""));
  const epoch = async () => Number((await fig.getByTestId("play-epoch").innerText()).replace(/[^0-9]/g, ""));
  const before = await loss();
  await fig.getByRole("button", { name: "Train", exact: true }).click();
  await page.waitForTimeout(2500);
  await shot(page, "learn-10-a3-playground-training");
  await page.waitForTimeout(2500);
  const mid = await loss();
  expect(mid).toBeLessThan(before);
  await page.waitForTimeout(2000);
  expect(await loss()).toBeLessThanOrEqual(mid + 0.02);
  await shot(page, "learn-10-a3-playground-trained");
  await fig.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(fig.getByRole("button", { name: "Resume", exact: true })).toBeVisible();
  const e1 = await epoch();
  await page.waitForTimeout(800);
  expect(await epoch()).toBe(e1);
  expect(e1).toBeGreaterThan(20);
  await fig.getByRole("checkbox", { name: /Gradients/ }).check();
  await fig.getByRole("checkbox", { name: /Held-out/ }).check();
  await shot(page, "learn-10-a3-playground-overlays");
  await expectNoMathErrors(page);
  expect(w.pageErrors).toEqual([]);
});

test("L22 a4 to a8 figures respond to their controls", async ({ page }) => {
  const w = watch(page);
  await page.emulateMedia({ colorScheme: "light" });

  await open(page, "/learn/a4");
  const descent = figure(page, "a4-descent");
  await descent.scrollIntoViewIfNeeded();
  const dr = descent.getByTestId("descent-readout");
  await expect(dr).toContainText("step 0");
  await descent.getByRole("button", { name: "Step", exact: true }).click();
  await expect(dr).toContainText("step 1");
  await descent.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(dr).toContainText("step 0");
  await shot(page, "learn-22-a4-descent");
  const chain = figure(page, "a4-chain");
  await chain.scrollIntoViewIfNeeded();
  const before = await chain.getByTestId("chain-text").innerText();
  await chain.getByRole("button", { name: "Next", exact: true }).click();
  expect(await chain.getByTestId("chain-text").innerText()).not.toBe(before);
  await shot(page, "learn-22-a4-chain");

  await open(page, "/learn/a5", false);
  const sm = figure(page, "a5-softmax");
  await sm.scrollIntoViewIfNeeded();
  await expect(sm.getByTestId("softmax-readout")).toContainText("nats");
  await shot(page, "learn-22-a5-softmax");
  const sur = figure(page, "a5-surprise");
  await sur.scrollIntoViewIfNeeded();
  await sur.getByRole("slider", { name: /probability/ }).fill("0.5");
  await expect(sur.getByTestId("surprise-readout")).toContainText("0.69 nats");
  await shot(page, "learn-22-a5-surprise");

  await open(page, "/learn/a6", false);
  const op = figure(page, "a6-optim");
  await op.scrollIntoViewIfNeeded();
  await expect(op.locator("canvas").first()).toBeVisible();
  await shot(page, "learn-22-a6-optim");
  const sch = figure(page, "a6-schedule");
  await sch.scrollIntoViewIfNeeded();
  await expect(sch.getByTestId("schedule-readout")).toContainText("learning rate");
  await shot(page, "learn-22-a6-schedule");

  await open(page, "/learn/a7", false);
  const gap = figure(page, "a7-gap");
  await gap.scrollIntoViewIfNeeded();
  await gap.getByRole("button", { name: "Train", exact: true }).click();
  await page.waitForTimeout(6000);
  await shot(page, "learn-22-a7-gap-training");
  await gap.getByRole("button", { name: "Pause", exact: true }).click();
  expect(Number((await gap.getByTestId("gap-epoch").innerText()).replace(/[^0-9]/g, ""))).toBeGreaterThan(10);

  await open(page, "/learn/a8", false);
  const depth = figure(page, "a8-depth");
  await depth.scrollIntoViewIfNeeded();
  await expect(depth.getByTestId("depth-readout")).not.toBeEmpty();
  await shot(page, "learn-22-a8-depth");
  const curves = figure(page, "a8-curves");
  await curves.scrollIntoViewIfNeeded();
  await curves.getByRole("button", { name: "Over-fitting", exact: true }).click();
  await expect(curves.getByTestId("curves-verdict")).toContainText("Not that one.");
  await curves.getByRole("button", { name: "Finished: nothing wrong", exact: true }).click();
  await expect(curves.getByTestId("curves-verdict")).toContainText("Yes.");
  await expect(curves.getByTestId("curves-solved")).toContainText("1 of 5");
  await shot(page, "learn-22-a8-curves");
  await expectNoMathErrors(page);
  expect(w.pageErrors).toEqual([]);
});

test("L23 b1 to b5 figures respond to their controls", async ({ page }) => {
  const w = watch(page);
  await page.emulateMedia({ colorScheme: "light" });

  await open(page, "/learn/b1");
  const split = figure(page, "b1-split");
  await split.scrollIntoViewIfNeeded();
  await expect(split.getByTestId("split-count-characters")).toContainText("33 pieces");
  await split.getByRole("textbox", { name: /Your text/ }).fill("Zebra crossing");
  await expect(split.getByTestId("split-count-characters")).toContainText("14 pieces");
  await expect(split.getByTestId("split-count-words")).toContainText("2 pieces");
  await shot(page, "learn-23-b1-split");
  const merge = figure(page, "b1-merge");
  await merge.scrollIntoViewIfNeeded();
  await expect(merge.getByTestId("merge-readout")).toContainText("After 6 merges");
  await merge.getByRole("button", { name: /Next merge/ }).click();
  await expect(merge.getByTestId("merge-readout")).toContainText("After 7 merges");
  await shot(page, "learn-23-b1-merge");
  const enc = figure(page, "b1-encode");
  await enc.scrollIntoViewIfNeeded();
  await enc.getByRole("textbox", { name: /Word/ }).fill("the");
  await expect(enc.getByTestId("encode-result")).toContainText("1 piece");
  await shot(page, "learn-23-b1-encode");

  await open(page, "/learn/b2", false);
  const emb = figure(page, "b2-embed");
  await emb.scrollIntoViewIfNeeded();
  await expect(emb.getByTestId("embed-plot")).toHaveAttribute("data-state", "trained");
  await emb.getByRole("button", { name: /Random start/ }).click();
  await expect(emb.getByTestId("embed-plot")).toHaveAttribute("data-state", "random");
  await shot(page, "learn-23-b2-embed");
  const ar = figure(page, "b2-arith");
  await ar.scrollIntoViewIfNeeded();
  await expect(ar.getByTestId("arith-result")).toContainText("santiago");
  await ar.getByRole("button", { name: "capital of Peru" }).click();
  await expect(ar.getByTestId("arith-result")).toContainText("lands nearest to: oslo");
  await shot(page, "learn-23-b2-arith");

  await open(page, "/learn/b3", false);
  const ng = figure(page, "b3-ngram");
  await ng.scrollIntoViewIfNeeded();
  await ng.getByRole("button", { name: "3 words", exact: true }).click();
  await ng.getByRole("button", { name: "oslo reads the", exact: true }).click();
  await expect(ng.getByTestId("ngram-result")).toContainText("never occurred");
  await shot(page, "learn-23-b3-ngram");

  await open(page, "/learn/b4", false);
  const win = figure(page, "b4-window");
  await win.scrollIntoViewIfNeeded();
  await expect(win.getByTestId("window-readout")).toContainText("10 oldest turns dropped");
  await win.getByRole("slider", { name: /Turns so far/ }).fill("10");
  await expect(win.getByTestId("window-readout")).toContainText("0 oldest turns dropped");
  await shot(page, "learn-23-b4-window");

  await open(page, "/learn/b5", false);
  const bp = figure(page, "b5-bptt");
  await bp.scrollIntoViewIfNeeded();
  await expect(bp.getByTestId("bptt-readout")).toContainText("spectral radius 0.90");
  await bp.getByRole("button", { name: "linear", exact: true }).click();
  await bp.getByRole("slider", { name: /RNN radius/ }).fill("1.2");
  await expect(bp.getByTestId("bptt-readout")).toContainText("spectral radius 1.20");
  await shot(page, "learn-23-b5-bptt");
  await expectNoMathErrors(page);
  expect(w.pageErrors).toEqual([]);
});

test("L14b a2 figures respond to their controls", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await open(page, "/learn/a2");
  const neuron = figure(page, "a2-neuron");
  await neuron.scrollIntoViewIfNeeded();
  await neuron.getByRole("slider", { name: /w₁/ }).fill("2");
  await neuron.getByRole("slider", { name: /w₂/ }).fill("-1");
  await neuron.getByRole("slider", { name: /bias/ }).fill("0.5");
  await expect(neuron.getByTestId("neuron-readout")).toContainText("crosses the x₁ axis at -0.25");
  await neuron.getByLabel("Activation function").selectOption("relu");
  await shot(page, "learn-a2-neuron");
  const acts = figure(page, "a2-acts");
  await acts.scrollIntoViewIfNeeded();
  await acts.getByRole("slider", { name: /input x/ }).fill("3");
  await expect(acts.getByTestId("acts-readout")).toContainText(/sigmoid\s*value 0\.95 · slope 0\.05/);
  await shot(page, "learn-a2-acts");
  const layer = figure(page, "a2-layer");
  await layer.scrollIntoViewIfNeeded();
  await layer.getByRole("slider", { name: /neurons/ }).fill("6");
  await expect(layer.getByTestId("layer-thumbs").locator("canvas")).toHaveCount(6);
  await shot(page, "learn-a2-layer");
});

// ---------- fixes from the independent browser test ----------

test("L17 an exercise solved earlier is judged afresh; decimal commas get a format message; counts are exact", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await open(page, "/learn/a1");
  const e1 = page.getByTestId("exercise-e1");
  await e1.scrollIntoViewIfNeeded();
  await e1.getByLabel(/Your answer to exercise 1/).fill("-0.2");
  await e1.getByRole("button", { name: "Check" }).click();
  await expect(e1.getByRole("status")).toContainText("Correct.");
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("exercise-counter")).toHaveText("1 of 3 solved");
  await expect(e1.getByRole("status")).toContainText("Solved earlier.");
  await expect(e1.getByRole("status")).not.toContainText("Correct.");
  await e1.getByLabel(/Your answer to exercise 1/).fill("xyz");
  await e1.getByRole("button", { name: "Check" }).click();
  await expect(e1.getByRole("status")).toContainText("Enter a number");
  await expect(e1.getByRole("status")).not.toContainText("Correct.");
  await e1.getByLabel(/Your answer to exercise 1/).fill("1e6");
  await e1.getByRole("button", { name: "Check" }).click();
  await expect(e1.getByRole("status")).toContainText("Not yet. Try the hint.");
  await expect(e1.getByRole("status")).not.toContainText("Correct.");
  await e1.getByLabel(/Your answer to exercise 1/).fill("-0,2");
  await e1.getByRole("button", { name: "Check" }).click();
  await expect(e1.getByRole("status")).toContainText("Use a dot for decimals, e.g. 0.25.");
  await expect(e1.getByRole("status")).not.toContainText("Not yet");
  // an exact count accepts only the count, with or without thousands separators
  const e2 = page.getByTestId("exercise-e2");
  for (const [text, ok] of [["6553599", false], ["6553601", false], ["6553600", true], ["6,553,600", true]] as const) {
    await e2.getByLabel(/Your answer to exercise 2/).fill(text);
    await e2.getByRole("button", { name: "Check" }).click();
    await expect(e2.getByRole("status"), text).toContainText(ok ? "Correct." : "Not yet. Try the hint.");
  }
});

test("L18 the contents list scrolls only the lesson container, also for the last section", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await open(page, "/learn/a1");
  const toc = page.getByRole("navigation", { name: "On this page" });
  await toc.getByRole("link", { name: "Further reading" }).click();
  await expect.poll(() => page.locator("[data-app-scroll]").evaluate((el) => el.scrollTop)).toBeGreaterThan(500);
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => window.scrollY), "the window never scrolls").toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollTop + document.body.scrollTop)).toBe(0);
  const header = await page.locator("header").first().boundingBox();
  expect(header?.y ?? -1, "the app header is still on screen").toBeGreaterThanOrEqual(0);
  await expect(page.getByRole("heading", { name: "Further reading" })).toBeInViewport();
  const sc = await page.locator("[data-app-scroll]").evaluate((el) => ({ top: el.scrollTop, max: el.scrollHeight - el.clientHeight }));
  expect(sc.top).toBeLessThanOrEqual(sc.max);
  await shot(page, "learn-19-toc-last-section");
  await toc.getByRole("link", { name: "Check your understanding" }).click();
  await expect(page.getByRole("heading", { name: "Check your understanding" })).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test("L19 Continue moves past a completed lesson, and says so when every lesson is completed", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await open(page, "/learn");
  await page.evaluate((ids) => {
    const lessons: Record<string, unknown> = {};
    for (const id of ids) lessons[id] = { completed: Date.now() };
    window.localStorage.setItem("rantai.learn.v1", JSON.stringify({ v: 1, lessons, last: { lessonId: ids[ids.length - 1], at: Date.now() } }));
  }, AVAILABLE);
  await page.reload({ waitUntil: "domcontentloaded" });
  const card = page.getByTestId("continue-card");
  await expect(card).toContainText("You've finished the available lessons");
  await expect(card).toHaveAttribute("data-kind", "finished");
  await shot(page, "learn-20-continue-finished");
});

test("L20 a heading hit in search shows the heading once, with the first sentence under it", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await open(page, "/learn");
  const box = page.getByRole("combobox", { name: "Search lessons" });
  await box.fill("squash");
  const first = page.getByRole("listbox").getByRole("option").first();
  await expect(first).toContainText("A2");
  const text = (await first.innerText()).toLowerCase();
  expect(text.split("why a network needs a squash").length - 1, "heading appears once").toBe(1);
  expect(text).toContain("in: why a network needs a squash");
});

test("L21 figure notes: the matrix columns say where e1 and e2 land; ReLU explains its slope at zero", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await open(page, "/learn/a1");
  const space = figure(page, "a1-space");
  await space.scrollIntoViewIfNeeded();
  await expect(space.getByTestId("space-matrix")).toContainText("column 1: where e₁ lands");
  await expect(space.getByTestId("space-matrix")).toContainText("column 2: where e₂ lands");
  await shot(page, "learn-21-a1-space-labels");
  await open(page, "/learn/a2", false);
  const acts = figure(page, "a2-acts");
  await acts.scrollIntoViewIfNeeded();
  await acts.getByRole("slider", { name: /input x/ }).fill("0");
  await expect(acts.getByTestId("acts-readout")).toContainText(/ReLU\s*value 0\.00 · slope 0\.00/);
  await expect(acts.getByTestId("relu-zero-note")).toContainText("undefined");
  await shot(page, "learn-21-a2-acts-relu-zero");
});

test("L11 c3 attention explorer: a row reads out with weights that add to 1.00, and the upper triangle stays empty", async ({ page }) => {
  const w = watch(page);
  await page.emulateMedia({ colorScheme: "light" });
  await open(page, "/learn/c3");
  const fig = figure(page, "c3-matrix");
  await fig.scrollIntoViewIfNeeded();
  const masked = fig.getByTestId("matrix-masked");
  expect(await masked.count()).toBeGreaterThan(0);
  for (const t of await masked.allTextContents()) expect(t).toBe("");
  await fig.getByRole("button", { name: /^Row 5,/ }).click();
  await expect(fig.getByTestId("matrix-rowsum")).toHaveText("1.00");
  await expect(fig.getByTestId("matrix-readout")).toContainText("Row 5");
  await expect(page.getByText("$-\\infty$")).toHaveCount(0);
  await expect(page.locator(".katex").filter({ hasText: "∞" }).first()).toBeAttached();
  await shot(page, "learn-11-c3-matrix");
  await fig.getByRole("button", { name: "Arrows" }).click();
  await expect(fig.getByTestId("matrix-graph")).toBeVisible();
  await shot(page, "learn-11-c3-arrows");
  expect(w.pageErrors).toEqual([]);
});

test("L12 c9 sampling: a low temperature makes the top word likelier than a high one", async ({ page }) => {
  const w = watch(page);
  await page.emulateMedia({ colorScheme: "light" });
  await open(page, "/learn/c9");
  const fig = figure(page, "c9-sample");
  await fig.scrollIntoViewIfNeeded();
  const share = async () => Number((await fig.getByTestId("sample-top-share").innerText()).replace(/[^\d.]/g, ""));
  const t = fig.getByRole("slider", { name: /^Temperature/ });
  await t.fill("0.2");
  const low = await share();
  await t.fill("2");
  const high = await share();
  expect(low).toBeGreaterThan(high);
  await shot(page, "learn-12-c9-sample");
  const gen = figure(page, "c9-generate");
  await gen.scrollIntoViewIfNeeded();
  await gen.getByRole("button", { name: "Draw next word" }).click();
  await expect(gen.getByTestId("generate-dist")).toBeVisible();
  await shot(page, "learn-12-c9-generate");
  expect(w.pageErrors).toEqual([]);
});

test("L24 c figures respond to their controls", async ({ page }) => {
  const w = watch(page);
  await page.emulateMedia({ colorScheme: "light" });
  await open(page, "/learn/c1");
  const c1 = figure(page, "c1-bottleneck");
  await c1.scrollIntoViewIfNeeded();
  await shot(page, "learn-24-c1");
  await open(page, "/learn/c2", false);
  const c2 = figure(page, "c2-qkv");
  await c2.scrollIntoViewIfNeeded();
  await expect(c2.getByTestId("qkv-sum")).toContainText("add up to 1.00");
  await shot(page, "learn-24-c2");
  await open(page, "/learn/c4", false);
  const c4 = figure(page, "c4-heads");
  await c4.scrollIntoViewIfNeeded();
  await c4.getByRole("button", { name: "Switch off layer 0 head 3" }).click();
  await expect(c4.getByTestId("heads-copy")).toContainText("50 %");
  await shot(page, "learn-24-c4");
  await open(page, "/learn/c5", false);
  const c5 = figure(page, "c5-rope");
  await c5.scrollIntoViewIfNeeded();
  const before = await c5.getByTestId("rope-score").innerText();
  await c5.getByRole("button", { name: "Both 5 later" }).click();
  await expect(c5.getByTestId("rope-score")).toHaveText(before);
  await shot(page, "learn-24-c5");
  await open(page, "/learn/c6", false);
  await figure(page, "c6-resid").scrollIntoViewIfNeeded();
  await shot(page, "learn-24-c6-resid");
  await figure(page, "c6-mlp").scrollIntoViewIfNeeded();
  await shot(page, "learn-24-c6-mlp");
  await open(page, "/learn/c7", false);
  const c7 = figure(page, "c7-norm");
  await c7.scrollIntoViewIfNeeded();
  await c7.getByRole("button", { name: "Input × 10" }).click();
  await expect(c7.getByTestId("norm-readout")).toContainText("output: 1.000");
  await shot(page, "learn-24-c7");
  await open(page, "/learn/c8", false);
  const c8 = figure(page, "c8-flow");
  await c8.scrollIntoViewIfNeeded();
  await c8.getByRole("button", { name: "Next" }).click();
  await expect(c8.getByTestId("flow-panel")).toContainText("Look up embeddings");
  await shot(page, "learn-24-c8");
  await open(page, "/learn/c10", false);
  const c10 = figure(page, "c10-circuits");
  await c10.scrollIntoViewIfNeeded();
  await expect(c10.getByTestId("circuit-prob")).toContainText("without this head");
  await shot(page, "learn-24-c10");
  await open(page, "/learn/c11", false);
  const c11 = figure(page, "c11-shape");
  await c11.scrollIntoViewIfNeeded();
  await c11.getByRole("button", { name: "Llama 3 8B" }).click();
  await expect(c11.getByTestId("shape-total")).toContainText("8,030,261,248");
  await shot(page, "learn-24-c11");
  await open(page, "/learn/c12", false);
  const c12 = figure(page, "c12-count");
  await c12.scrollIntoViewIfNeeded();
  await expect(c12.getByTestId("count-total")).toHaveText("22,048");
  await shot(page, "learn-24-c12");
  expect(w.pageErrors).toEqual([]);
});

test("L15 nothing is fetched from another origin", async ({ page }) => {
  const w = watch(page);
  await open(page, "/learn");
  await page.goto(`${BASE}/learn/a1`, { waitUntil: "networkidle" });
  await figure(page, "a1-space").scrollIntoViewIfNeeded();
  await page.goto(`${BASE}/learn/a2`, { waitUntil: "networkidle" });
  await figure(page, "a2-layer").scrollIntoViewIfNeeded();
  await page.goto(`${BASE}/learn/a3`, { waitUntil: "networkidle" });
  await figure(page, "a3-playground").scrollIntoViewIfNeeded();
  await page.goto(`${BASE}/learn/a8`, { waitUntil: "networkidle" });
  await figure(page, "a8-curves").scrollIntoViewIfNeeded();
  for (const [id, f] of [["b1", "b1-encode"], ["b2", "b2-arith"], ["b3", "b3-ngram"], ["b4", "b4-window"], ["b5", "b5-bptt"], ["c3", "c3-matrix"], ["c9", "c9-generate"], ["c11", "c11-shape"]] as const) {
    await page.goto(`${BASE}/learn/${id}`, { waitUntil: "networkidle" });
    await figure(page, f).scrollIntoViewIfNeeded();
  }
  await page.waitForLoadState("networkidle");
  const origin = new URL(BASE).origin;
  const foreign = w.requests.filter((u) => /^https?:/.test(u) && new URL(u).origin !== origin);
  expect(foreign, "requests to another origin").toEqual([]);
  expect(w.requests.some((u) => /\.woff2(\?|$)/.test(u)), "KaTeX fonts are served from this origin").toBe(true);
  expect(w.pageErrors).toEqual([]);
});

test("L16 dark theme: lesson and overview", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await open(page, "/learn/a1");
  await figure(page, "a1-dot").scrollIntoViewIfNeeded();
  await shot(page, "learn-17-a1-dark");
  await figure(page, "a1-space").scrollIntoViewIfNeeded();
  await shot(page, "learn-17-a1-dark-space");
  await open(page, "/learn/a2", false);
  await figure(page, "a2-neuron").scrollIntoViewIfNeeded();
  await shot(page, "learn-17-a2-dark-neuron");
  await figure(page, "a2-layer").scrollIntoViewIfNeeded();
  await shot(page, "learn-17-a2-dark-layer");
  for (const [id, f] of [
    ["a3", "a3-playground"],
    ["a4", "a4-chain"],
    ["a6", "a6-optim"],
    ["a7", "a7-gap"],
    ["a8", "a8-depth"],
    ["a8", "a8-curves"],
    ["b1", "b1-split"],
    ["b1", "b1-merge"],
    ["b2", "b2-embed"],
    ["b2", "b2-arith"],
    ["b3", "b3-ngram"],
    ["b4", "b4-window"],
    ["b5", "b5-bptt"],
    ["c1", "c1-bottleneck"],
    ["c2", "c2-qkv"],
    ["c3", "c3-matrix"],
    ["c4", "c4-heads"],
    ["c5", "c5-rope"],
    ["c6", "c6-resid"],
    ["c6", "c6-mlp"],
    ["c7", "c7-norm"],
    ["c8", "c8-flow"],
    ["c9", "c9-sample"],
    ["c9", "c9-generate"],
    ["c10", "c10-circuits"],
    ["c11", "c11-shape"],
    ["c12", "c12-count"],
  ] as const) {
    await open(page, `/learn/${id}`, false);
    await figure(page, f).scrollIntoViewIfNeeded();
    await shot(page, `learn-17-${f}-dark`);
  }
  await open(page, "/learn", false);
  await expect(page.getByRole("heading", { level: 1, name: "Learn", exact: true })).toBeVisible();
  await shot(page, "learn-18-overview-dark");
});

test("L23 track D figures respond to their controls", async ({ page }) => {
  const w = watch(page);
  await page.emulateMedia({ colorScheme: "light" });

  await open(page, "/learn/d1");
  const train = figure(page, "d1-train");
  await train.scrollIntoViewIfNeeded();
  await expect(train.getByTestId("train-progress")).toContainText("step 0 of 1500");
  await train.getByRole("button", { name: "Train", exact: true }).click();
  await expect(train.getByTestId("train-progress")).not.toContainText("step 0 of");
  const lossOf = async () => Number(/loss ([0-9.]+)/.exec(await train.getByTestId("train-readout").innerText())![1]);
  await page.waitForFunction(() => /step [3-9][0-9]{2,} of 1500/.test(document.querySelector('[data-testid="train-progress"]')?.textContent ?? ""), null, { timeout: 60_000 });
  expect(await lossOf()).toBeLessThan(3);
  await shot(page, "learn-23-d1-training");
  await train.getByRole("button", { name: "Pause", exact: true }).click();
  await train.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(train.getByTestId("train-progress")).toContainText("step 0 of 1500");

  await open(page, "/learn/d2", false);
  const scale = figure(page, "d2-scale");
  await scale.scrollIntoViewIfNeeded();
  await scale.getByRole("slider", { name: /budget/ }).fill("20");
  await expect(scale.getByTestId("scale-readout")).toContainText("40.1");
  await scale.getByRole("slider", { name: /budget/ }).fill("23");
  await expect(scale.getByTestId("scale-readout")).toContainText("78.");

  await open(page, "/learn/d3", false);
  const lora = figure(page, "d3-lora");
  await lora.scrollIntoViewIfNeeded();
  await lora.getByRole("slider", { name: /rank/ }).fill("1");
  await expect(lora.getByTestId("lora-readout")).toContainText("rank 1 keeps 32.2 %");
  await lora.getByRole("slider", { name: /rank/ }).fill("8");
  await expect(lora.getByTestId("lora-readout")).toContainText("rank 8 keeps 76.3 %");

  await open(page, "/learn/d4", false);
  const tpl = figure(page, "d4-template");
  await tpl.scrollIntoViewIfNeeded();
  await tpl.getByRole("button", { name: "Llama 3", exact: true }).click();
  await expect(tpl.getByTestId("template-output")).toContainText("<|begin_of_text|>");

  await open(page, "/learn/d5", false);
  const ppo = figure(page, "d5-ppo");
  await ppo.scrollIntoViewIfNeeded();
  await expect(ppo.getByTestId("ppo-p0")).toContainText("91.8 %");
  await ppo.getByRole("slider", { name: /flawed reward/ }).fill("1.2");
  await expect(ppo.getByTestId("ppo-p1")).toContainText("91.8 %");
  await ppo.getByRole("button", { name: "Play", exact: true }).click();
  await expect(ppo.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await ppo.getByRole("button", { name: "Pause", exact: true }).click();

  await open(page, "/learn/d6", false);
  const bench = figure(page, "d6-bench");
  await bench.scrollIntoViewIfNeeded();
  await expect(bench.locator("[data-path]")).toHaveCount(5);
  await expect(bench.getByTestId("bench-pa-pg")).toContainText("90.5 %");
  await shot(page, "learn-23-d6-bench");

  await open(page, "/learn/d7", false);
  const rl = figure(page, "d7-rlvr");
  await rl.scrollIntoViewIfNeeded();
  await expect(rl.getByTestId("rlvr-readout")).toContainText("41 % of all 384 draws pass");
  await rl.getByRole("slider", { name: /samples per prompt/ }).fill("1");
  await expect(rl.getByTestId("rlvr-readout")).toContainText("pass@1 = 41 %");

  await open(page, "/learn/d8", false);
  const dist = figure(page, "d8-distil");
  await dist.scrollIntoViewIfNeeded();
  await expect(dist.getByTestId("distil-status")).toContainText("press Train both");
  await dist.getByRole("button", { name: "Train both", exact: true }).click();
  await expect(dist.getByTestId("distil-status")).toContainText("after", { timeout: 30_000 });
  await dist.getByRole("button", { name: "Pause", exact: true }).click();

  await open(page, "/learn/d9", false);
  const ev = figure(page, "d9-eval");
  await ev.scrollIntoViewIfNeeded();
  await expect(ev.getByTestId("eval-readout")).toContainText("mean of 20 runs39.0 %");
  await shot(page, "learn-23-d9-eval");
  await expectNoMathErrors(page);
  expect(w.pageErrors).toEqual([]);
});

test("L25 track E and F figures respond to their controls", async ({ page }) => {
  const w = watch(page);
  await page.emulateMedia({ colorScheme: "light" });

  await open(page, "/learn/e1");
  const quant = figure(page, "e1-quant");
  await quant.scrollIntoViewIfNeeded();
  await expect(quant.getByTestId("quant-readout")).toContainText("relative error 7.53 % · 5.00 bits per weight");
  await quant.getByRole("slider", { name: /^bits/ }).fill("8");
  await expect(quant.getByTestId("quant-readout")).toContainText("relative error 0.44 %");
  await shot(page, "learn-25-e1-quant");

  await open(page, "/learn/e2", false);
  const kv = figure(page, "e2-kv");
  await kv.scrollIntoViewIfNeeded();
  await expect(kv.getByTestId("kv-rows")).toContainText("144.0 KiB");
  await kv.getByRole("button", { name: "8-bit", exact: true }).click();
  await expect(kv.getByTestId("kv-rows")).toContainText("72.0 KiB");

  await open(page, "/learn/e3", false);
  const moe = figure(page, "e3-moe");
  await moe.scrollIntoViewIfNeeded();
  await expect(moe.getByTestId("moe-cache")).toContainText("19 hits, 25 loads from disk, 25 evictions");
  await moe.getByRole("slider", { name: /resident experts/ }).fill("8");
  await expect(moe.getByTestId("moe-cache")).toContainText("0 loads from disk");

  await open(page, "/learn/e4", false);
  const spec = figure(page, "e4-spec");
  await spec.scrollIntoViewIfNeeded();
  await expect(spec.getByTestId("spec-readout")).toContainText("1.71 tokens committed per pass");
  await expect(spec.getByTestId("spec-check")).toContainText("identical to plain greedy decoding");
  await spec.getByRole("button", { name: "ratio test", exact: true }).click();
  await expect(spec.getByTestId("spec-readout")).not.toContainText("1.71 tokens");

  await open(page, "/learn/e5", false);
  const serve = figure(page, "e5-serve");
  await serve.scrollIntoViewIfNeeded();
  await expect(serve.getByTestId("serve-readout")).toContainText("3.89× the work done in the same time");
  await serve.getByRole("button", { name: "Play", exact: true }).click();
  await expect(serve.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await serve.getByRole("button", { name: "Pause", exact: true }).click();

  await open(page, "/learn/e6", false);
  const roof = figure(page, "e6-roof");
  await roof.scrollIntoViewIfNeeded();
  await expect(roof.getByTestId("roof-readout")).toContainText("= 12.00 FLOP per byte");
  await roof.getByRole("slider", { name: /batch/ }).fill("4");
  await expect(roof.getByTestId("roof-table")).toContainText("decode, batch 4");
  await shot(page, "learn-25-e6-roof");

  await open(page, "/learn/e7", false);
  const flash = figure(page, "e7-flash");
  await flash.scrollIntoViewIfNeeded();
  await expect(flash.getByTestId("flash-readout")).toContainText("the square, 268 MB per head");
  await flash.getByRole("slider", { name: /context/ }).fill("65536");
  await expect(flash.getByTestId("flash-readout")).toContainText("17 GB");

  await open(page, "/learn/f1", false);
  const gguf = figure(page, "f1-gguf");
  await gguf.scrollIntoViewIfNeeded();
  await expect(gguf.getByTestId("gguf-part")).toContainText("header");
  await gguf.getByRole("slider", { name: /^Time/ }).fill("7");
  await expect(gguf.getByTestId("gguf-part")).toContainText("tensor data");

  await open(page, "/learn/f2", false);
  const lens = figure(page, "f2-lens");
  await lens.scrollIntoViewIfNeeded();
  await expect(lens.getByTestId("lens-grid").locator("tbody tr")).toHaveCount(3);
  await shot(page, "learn-25-f2-lens");

  await open(page, "/learn/f3", false);
  const steer = figure(page, "f3-steer");
  await steer.scrollIntoViewIfNeeded();
  await steer.getByRole("slider", { name: /strength/ }).fill("1");
  await expect(steer.getByTestId("steer-verdict")).toContainText("“lamp” → “map”");
  await shot(page, "learn-25-f3-steer");

  await open(page, "/learn/f4", false);
  const calib = figure(page, "f4-calib");
  await calib.scrollIntoViewIfNeeded();
  await expect(calib.getByTestId("calib-readout")).toContainText("expected calibration error 2.2 points over 3,360 predictions");
  await shot(page, "learn-25-f4-calib");
  await expectNoMathErrors(page);
  expect(w.pageErrors).toEqual([]);
});

test("L26 track G figures respond to their controls", async ({ page }) => {
  const w = watch(page);
  await page.emulateMedia({ colorScheme: "light" });

  await open(page, "/learn/g1");
  const cat = figure(page, "g1-catalogue");
  await cat.scrollIntoViewIfNeeded();
  await expect(cat.getByTestId("catalogue-plot").locator("circle")).toHaveCount(33);
  await expect(cat.getByTestId("key-count-dense")).toHaveText("19");
  await cat.getByRole("button", { name: "licence", exact: true }).click();
  await expect(cat.getByTestId("key-count-open")).toHaveText("22");
  await cat.getByRole("checkbox", { name: /datacentre/ }).check();
  await expect(cat.getByTestId("catalogue-plot").locator("circle")).toHaveCount(29);
  await cat.getByRole("combobox", { name: "inspect" }).selectOption("qwen3-4b");
  await expect(cat.getByTestId("catalogue-detail")).toContainText("4.02 B total");
  await shot(page, "learn-26-g1-catalogue");
  await expect(page.getByRole("link", { name: "Open Models" })).toHaveAttribute("href", "/models");

  await open(page, "/learn/g2", false);
  const shared = figure(page, "g2-shared");
  await shared.scrollIntoViewIfNeeded();
  await shared.getByRole("slider", { name: /^Time/ }).fill("4.5");
  await expect(shared.getByTestId("shared-stage")).toHaveCount(6);
  const recipe = figure(page, "g2-recipe");
  await recipe.scrollIntoViewIfNeeded();
  await expect(recipe).toContainText("Qwen3 4B");
  await recipe.getByRole("combobox", { name: "left" }).selectOption("kimi-k3");
  await expect(recipe).toContainText("Kimi K3 License");
  await shot(page, "learn-26-g2-recipe");

  await open(page, "/learn/g3", false);
  const sparse = figure(page, "g3-sparse");
  await sparse.scrollIntoViewIfNeeded();
  await expect(sparse.getByTestId("sparse-name")).toHaveCount(10);
  await sparse.getByRole("button", { name: "by sparsity", exact: true }).click();
  await expect(sparse.getByTestId("sparse-name").first()).toHaveText("DeepSeek-V4.1-Flash");
  const routing = figure(page, "g3-routing");
  await routing.scrollIntoViewIfNeeded();
  await expect(routing.getByTestId("router-softmax").getByTestId("router-pct").first()).toHaveText("67%");
  await routing.getByRole("slider", { name: /top-k/ }).fill("4");
  await expect(routing.getByTestId("router-sigmoid")).toContainText("all eight add to 3.70");
  await shot(page, "learn-26-g3-routing");

  await open(page, "/learn/g4", false);
  const cache = figure(page, "g4-cache");
  await cache.scrollIntoViewIfNeeded();
  await expect(cache.getByTestId("cache-nums").filter({ hasText: "144 KiB/token · 2.25 GiB" })).toHaveCount(1);
  await cache.getByRole("slider", { name: /conversation length/ }).fill("131072");
  await expect(cache.getByTestId("cache-nums").filter({ hasText: "144 KiB/token · 18.00 GiB" })).toHaveCount(1);
  await shot(page, "learn-26-g4-cache");

  await open(page, "/learn/g5", false);
  const hybrid = figure(page, "g5-hybrid");
  await hybrid.scrollIntoViewIfNeeded();
  await expect(hybrid.getByTestId("hybrid-gb").first()).toHaveText("9.00 GiB of cache");
  await hybrid.getByRole("slider", { name: /conversation length/ }).fill("262144");
  await expect(hybrid.getByTestId("hybrid-gb").first()).toHaveText("36.00 GiB of cache");
  await shot(page, "learn-26-g5-hybrid");

  await open(page, "/learn/g6", false);
  const loop = figure(page, "g6-loop");
  await loop.scrollIntoViewIfNeeded();
  await expect(loop.getByTestId("loop-rows")).toContainText("5.4 B");
  await loop.getByRole("slider", { name: /times round the loop/ }).fill("5");
  await expect(loop.getByTestId("loop-rows")).toContainText("7.4 B");
  await loop.getByRole("button", { name: "Play", exact: true }).click();
  await loop.getByRole("button", { name: "Pause", exact: true }).click();
  await shot(page, "learn-26-g6-loop");

  await open(page, "/learn/g7", false);
  const tern = figure(page, "g7-ternary");
  await tern.scrollIntoViewIfNeeded();
  await expect(tern).toContainText("press Train");
  await tern.getByRole("button", { name: "Train", exact: true }).click();
  await expect(tern.getByTestId("ternary-epoch")).not.toHaveText("epoch 0", { timeout: 20_000 });
  await expect(tern.getByTestId("acc-rounded")).toContainText("50.0 %", { timeout: 20_000 });
  await tern.getByRole("button", { name: "Pause", exact: true }).click();
  await shot(page, "learn-26-g7-ternary");
  await tern.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(tern.getByTestId("ternary-epoch")).toHaveText("epoch 0");

  await open(page, "/learn/g8", false);
  const modes = figure(page, "g8-modes");
  await modes.scrollIntoViewIfNeeded();
  await expect(modes.getByTestId("mode-card")).toHaveCount(4);
  await shot(page, "learn-26-g8-modes");

  await open(page, "/learn/g9", false);
  const draft = figure(page, "g9-draft");
  await draft.scrollIntoViewIfNeeded();
  await expect(draft.getByTestId("draft-committed")).toContainText("4 tokens committed");
  await draft.getByRole("slider", { name: /acceptance rate/ }).fill("1");
  await expect(draft.getByTestId("draft-committed")).toContainText("8 tokens committed");
  await shot(page, "learn-26-g9-draft");

  await open(page, "/learn/g10", false);
  const sea = figure(page, "g10-sealion");
  await sea.scrollIntoViewIfNeeded();
  await expect(sea.getByTestId("lineage").locator("tbody tr")).toHaveCount(6);
  await expect(sea).not.toContainText("probes");
  await shot(page, "learn-26-g10-sealion");

  await open(page, "/learn/g11", false);
  const lic = figure(page, "g1-catalogue");
  await lic.scrollIntoViewIfNeeded();
  await expect(lic.getByRole("button", { name: "licence", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(lic.getByTestId("key-count-community")).toHaveText("5");
  await shot(page, "learn-26-g11-licence");
  await expect(page.getByRole("link", { name: "Open Models" })).toHaveAttribute("href", "/models");
  await expectNoMathErrors(page);
  expect(w.pageErrors).toEqual([]);
});

/** The caption of a figure ends inside its frame: nothing is cut off at the bottom, whatever the colour scheme. */
async function expectCaptionWhole(fig: Locator) {
  const r = await fig.evaluate((el) => {
    const cap = el.querySelector("figcaption")!;
    const f = el.getBoundingClientRect();
    const c = cap.getBoundingClientRect();
    return { clipped: cap.scrollHeight > cap.clientHeight + 1, overflow: c.bottom - f.bottom, lines: Math.round(c.height / 24) };
  });
  expect(r.clipped, "the caption is not scrolled or cut inside its own box").toBe(false);
  expect(r.overflow, "the caption ends inside the figure").toBeLessThanOrEqual(1);
  expect(r.lines).toBeGreaterThan(0);
}

test("L27 track R and S figures respond to their controls, and the E-G fixes hold in both themes", async ({ page }) => {
  const w = watch(page);
  await page.emulateMedia({ colorScheme: "light" });

  // R1: five sweeps of value iteration reproduce the numbers in the lesson
  await open(page, "/learn/r1");
  const grid = figure(page, "r1-grid");
  await grid.scrollIntoViewIfNeeded();
  await expect(grid.getByTestId("r1-readout")).toContainText("0.047");
  await grid.getByRole("slider", { name: /sweeps/ }).fill("1");
  await expect(grid.getByTestId("r1-readout")).toContainText("0.076");
  await grid.getByRole("slider", { name: /sweeps/ }).fill("5");
  await expect(grid.getByTestId("r1-readout")).toContainText("0.187");
  await shot(page, "learn-27-r1-grid");

  // R2: run more episodes and the greedy policy agrees with the optimal one in more cells
  await open(page, "/learn/r2", false);
  const q = figure(page, "r2-qlearn");
  await q.scrollIntoViewIfNeeded();
  await expect(q.getByTestId("r2-readout")).toContainText("12 of 16");
  await q.getByRole("button", { name: "Run 50 episodes" }).click();
  await expect(q.getByTestId("r2-readout")).toContainText("episodes run100");
  await q.getByRole("button", { name: "Reset" }).click();
  await expect(q.getByTestId("r2-readout")).toContainText("episodes run0");
  await shot(page, "learn-27-r2-qlearn");

  // R3: a baseline keeps the variance small when the rewards are shifted
  await open(page, "/learn/r3", false);
  const pg = figure(page, "r3-pg");
  await pg.scrollIntoViewIfNeeded();
  await expect(pg.getByTestId("r3-readout")).toContainText("37.6");
  await pg.getByRole("slider", { name: /reward offset/ }).fill("5");
  await expect(pg.getByTestId("r3-readout")).toContainText(/ratio1\d\d/);
  await shot(page, "learn-27-r3-pg");

  // R4: UCB1 loses less than epsilon-greedy at the defaults
  await open(page, "/learn/r4", false);
  const race = figure(page, "r4-race");
  await race.scrollIntoViewIfNeeded();
  const regrets = async () => {
    const t = (await race.getByTestId("r4-readout").textContent()) ?? "";
    return [...t.matchAll(/regret([\d.]+)/g)].map((m) => Number(m[1]));
  };
  await expect.poll(async () => (await regrets()).length).toBe(3);
  const [eps, ucb, ts] = await regrets();
  expect(ucb).toBeLessThan(eps);
  expect(ts).toBeLessThan(ucb);
  await shot(page, "learn-27-r4-race");

  // R5: behaviour cloning crashes where DAgger does not; the Bradley-Terry fit gets the order right
  await open(page, "/learn/r5", false);
  const dag = figure(page, "r5-dagger");
  await dag.scrollIntoViewIfNeeded();
  await expect(dag.getByTestId("r5-readout")).toContainText("behaviour cloning60 %");
  await expect(dag.getByTestId("r5-readout")).toContainText("DAgger0 %");
  const bt = figure(page, "r5-bt");
  await bt.scrollIntoViewIfNeeded();
  await expect(bt.getByTestId("r5bt-readout")).toContainText("14 of 15");
  await shot(page, "learn-27-r5-bt");

  // R6: at 12 iterations the search would play c; with 40 it has moved to b, the minimax move
  await open(page, "/learn/r6", false);
  const mc = figure(page, "r6-mcts");
  await mc.scrollIntoViewIfNeeded();
  await expect(mc.getByTestId("r6-readout")).toContainText("c (most visited)");
  await mc.getByRole("slider", { name: /iterations/ }).fill("40");
  await expect(mc.getByTestId("r6-readout")).toContainText("b (most visited)");
  await shot(page, "learn-27-r6-mcts");

  // S1: 6ND for 7B on 2T tokens
  await open(page, "/learn/s1", false);
  const cost = figure(page, "s1-cost");
  await cost.scrollIntoViewIfNeeded();
  await expect(cost.getByTestId("s1-flops")).toContainText("8.40 × 10");
  await expect(cost.getByTestId("s1-gpudays")).toContainText("2,458");
  await cost.getByRole("button", { name: "A100" }).click();
  await expect(cost.getByTestId("s1-gpudays")).not.toContainText("2,458");
  await shot(page, "learn-27-s1-cost");

  // S2: four fused ops move a quarter of the bytes; one op fused with itself gains nothing
  await open(page, "/learn/s2", false);
  const fuse = figure(page, "s2-fuse");
  await fuse.scrollIntoViewIfNeeded();
  await expect(fuse.getByTestId("s2-ledger")).toContainText("3.4×");
  await fuse.getByRole("slider", { name: /ops in the chain/ }).fill("1");
  await expect(fuse.getByTestId("s2-ledger")).not.toContainText("3.4×");
  await shot(page, "learn-27-s2-fuse");

  // S3: the bits of 0.1 in bf16 and in fp16, and what loss scaling does to fp16 gradients
  await open(page, "/learn/s3", false);
  const fmt = figure(page, "s3-formats");
  await fmt.scrollIntoViewIfNeeded();
  await fmt.getByRole("slider", { name: /^value/ }).fill("-1");
  await expect(fmt.getByTestId("s3-bits")).toHaveText("0011110111001101");
  await fmt.getByRole("button", { name: "fp16", exact: true }).click();
  await expect(fmt.getByTestId("s3-bits")).toHaveText("0010111001100110");
  await fmt.getByRole("slider", { name: /loss scale/ }).fill("0");
  await expect(fmt.getByTestId("s3-shares")).toContainText("zero / overflow 17.6%");
  await shot(page, "learn-27-s3-formats");

  // S4: the bubble is (p-1)/(m+p-1)
  await open(page, "/learn/s4", false);
  const plan = figure(page, "s4-plan");
  await plan.scrollIntoViewIfNeeded();
  await expect(plan.getByTestId("s4-bubble")).toContainText("bubble 27.3%");
  await plan.getByRole("slider", { name: /micro-batches/ }).fill("4");
  await expect(plan.getByTestId("s4-bubble")).toContainText("bubble 42.9%");
  await shot(page, "learn-27-s4-plan");

  // S5: without text extraction the near-duplicates hide
  await open(page, "/learn/s5", false);
  const crawl = figure(page, "s5-crawl");
  await crawl.scrollIntoViewIfNeeded();
  await expect(crawl.getByTestId("s5-final")).toContainText("Kept 147 of 360");
  await expect(crawl.getByTestId("s5-near")).toContainText("18 pairs truly");
  await crawl.getByRole("checkbox", { name: "extract text" }).uncheck();
  await expect(crawl.getByTestId("s5-near")).toContainText("3 pairs truly");
  await shot(page, "learn-27-s5-crawl");

  // S6: the fit with all runs is off by about 10 %; with the two smallest budgets, by much more
  await open(page, "/learn/s6", false);
  const fit = figure(page, "s6-fit");
  await fit.scrollIntoViewIfNeeded();
  await expect(fit.getByTestId("s6-verdict")).toContainText("-9.6%");
  await fit.getByRole("button", { name: "Two smallest budgets" }).click();
  await expect(fit.getByTestId("s6-verdict")).toContainText("-31%");
  await shot(page, "learn-27-s6-fit");

  // the E-G test found: the caption under the catalogue was reported cut off, a dot covered a name, a slider track vanished in the dark theme
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const lesson of ["g1", "g11"]) {
      await open(page, `/learn/${lesson}`, false);
      const cat = figure(page, "g1-catalogue");
      await cat.scrollIntoViewIfNeeded();
      await expectCaptionWhole(cat);
      // every dot is either clear of every name, or the name is not drawn: no name box meets a dot (their own excepted)
      const clash = await cat.getByTestId("catalogue-plot").evaluate((svg) => {
        const dots = [...svg.querySelectorAll("circle")].map((c) => ({ b: c.getBoundingClientRect(), t: c.querySelector("title")?.textContent ?? "" }));
        const names = [...svg.querySelectorAll("text")].filter((t) => t.getAttribute("class")?.includes("text-[8.8px]"));
        let n = 0;
        for (const t of names) {
          const r = t.getBoundingClientRect();
          for (const d of dots) {
            const x = Math.max(r.left, Math.min(d.b.left + d.b.width / 2, r.right));
            const y = Math.max(r.top, Math.min(d.b.top + d.b.height / 2, r.bottom));
            const dist = Math.hypot(d.b.left + d.b.width / 2 - x, d.b.top + d.b.height / 2 - y);
            const own = d.t.startsWith((t.textContent ?? "") + ":");
            if (!own && dist < d.b.width / 2 - 0.5) n++;
          }
        }
        return n;
      });
      expect(clash, `names covered by a dot in ${lesson} (${scheme})`).toBe(0);
    }
    await open(page, "/learn/e4", false);
    const spec = figure(page, "e4-spec");
    await spec.scrollIntoViewIfNeeded();
    const widths = await spec.locator('input[type="range"]').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));
    expect(Math.min(...widths), `slider track widths in e4 (${scheme})`).toBeGreaterThan(100);
    await shot(page, `learn-27-e4-${scheme}`);
  }

  // search: a broad word reaches every lesson that mentions it, and the list scrolls
  await open(page, "/learn");
  await page.getByTestId("learn-search").fill("attention");
  const opts = page.getByRole("option");
  await expect(opts.first()).toBeVisible();
  expect(await opts.count()).toBeGreaterThan(8);
  for (const code of ["C1", "C2", "C3"]) await expect(page.getByRole("listbox").getByText(code, { exact: true })).toHaveCount(1);

  await expectNoMathErrors(page);
  expect(w.pageErrors).toEqual([]);
  expect(w.badResponses).toEqual([]);
});

test("L28 track M and P figures respond to their controls, in both themes", async ({ page }) => {
  const w = watch(page);
  await page.emulateMedia({ colorScheme: "light" });
  const text = async (fig: Locator, id: string) => ((await fig.getByTestId(id).first().innerText()) ?? "").replace(/\s+/g, " ");

  // M1: the output side is floor((n + 2p - k) / s) + 1 for every padding and stride the figure offers
  await open(page, "/learn/m1");
  const conv = figure(page, "m1-conv");
  await conv.scrollIntoViewIfNeeded();
  await expect(conv.getByTestId("m1-sum")).toContainText("sum = 4.00");
  for (const [pad, stride, side] of [["none", "1", 26], ["none", "2", 13], ["1 px of zeros", "1", 28], ["1 px of zeros", "2", 14]] as const) {
    await conv.getByRole("button", { name: pad, exact: true }).click();
    await conv.getByRole("button", { name: stride, exact: true }).click();
    await expect(conv.getByTestId("m1-account")).toContainText(`= ${side}. The same 9 weights`);
  }
  await shot(page, "learn-28-m1-conv");
  const stack = figure(page, "m1-stack");
  await stack.scrollIntoViewIfNeeded();
  await expect(stack.getByTestId("m1-stack-note")).toContainText("Top unit sees 18 px");
  await expect(stack.getByTestId("m1-stack-note")).toContainText("110,784 weights");
  await stack.getByRole("combobox", { name: "stack" }).selectOption({ label: "four 3×3 convolutions" });
  await expect(stack.getByTestId("m1-stack-note")).toContainText("Top unit sees 9 px");
  await expect(stack.getByTestId("m1-stack-note")).toContainText("147,712 weights");
  await shot(page, "learn-28-m1-stack");

  // M2: 224 / 16 is 196 patches and 197 tokens; the attention share grows with the token count
  await open(page, "/learn/m2", false);
  const vit = figure(page, "m2-patches");
  await vit.scrollIntoViewIfNeeded();
  await expect(vit.getByTestId("m2-head")).toContainText("14×14 patches of 16×16");
  await expect(vit.getByTestId("m2-rows")).toContainText("197");
  await expect(vit.getByTestId("m2-note")).toContainText("Attention is 4 %");
  await vit.getByRole("button", { name: "448", exact: true }).click();
  await expect(vit.getByTestId("m2-rows")).toContainText("785");
  await expect(vit.getByTestId("m2-note")).toContainText("Attention is 15 %");
  await vit.getByRole("button", { name: "8", exact: true }).click();
  await expect(vit.getByTestId("m2-rows")).toContainText("3,137");
  await expect(vit.getByTestId("m2-note")).toContainText("Attention is 41 %");
  await shot(page, "learn-28-m2-patches");

  // M3: one press of Train takes the loss from 9.751 to 0.383 and finds 7 of the 8 pairs
  await open(page, "/learn/m3", false);
  const clip = figure(page, "m3-clip");
  await clip.scrollIntoViewIfNeeded();
  await expect(clip.getByTestId("m3-readout")).toContainText("9.751");
  await expect(clip.getByTestId("m3-readout")).toContainText("0 of 8");
  await clip.getByRole("button", { name: "Train 50 steps" }).click();
  await expect(clip.getByTestId("m3-readout")).toContainText("0.383");
  await expect(clip.getByTestId("m3-readout")).toContainText("7 of 8");
  await shot(page, "learn-28-m3-clip");

  // M4: one 336-pixel tile is 576 tokens and 288 MiB of cache; any-resolution at 672 px is 2,880 tokens
  await open(page, "/learn/m4", false);
  const vlm = figure(page, "m4-vlm");
  await vlm.scrollIntoViewIfNeeded();
  await expect(vlm.getByTestId("m4-rows")).toContainText("288.0 MiB");
  await expect(vlm.getByTestId("m4-box-2")).toContainText("576");
  await expect(vlm.getByTestId("m4-ctx")).toContainText("14.1 %");
  await vlm.getByRole("button", { name: "any-res tiles" }).click();
  await expect(vlm.getByTestId("m4-rows")).toContainText("1.41 GiB");
  await expect(vlm.getByTestId("m4-ctx")).toContainText("70.3 %");
  await shot(page, "learn-28-m4-vlm");

  // M5: alpha-bar at a step of the forward process is the closed form; 50 sampling steps land on the moons, 5 do not
  await open(page, "/learn/m5", false);
  const dif = figure(page, "m5-diffusion");
  await dif.scrollIntoViewIfNeeded();
  await expect(dif.getByTestId("m5-phase")).toContainText("sampling");
  await expect(dif.getByTestId("m5-rows")).toContainText("100 %");
  await dif.getByRole("slider", { name: /^Time/ }).fill("3");
  await expect(dif.getByTestId("m5-phase")).toContainText("forward");
  await expect(dif.getByTestId("m5-rows")).toContainText(SCHEDULES.linear[500].toFixed(4));
  await dif.getByRole("button", { name: "5", exact: true }).click();
  await dif.getByRole("slider", { name: /^Time/ }).fill("12");
  const onMoons = async () => Number(/on the moons\s*(\d+) %/.exec(await text(dif, "m5-rows"))?.[1]);
  expect(await onMoons()).toBeLessThan(80);
  await dif.getByRole("button", { name: "50", exact: true }).click();
  await dif.getByRole("slider", { name: /^Time/ }).fill("12");
  expect(await onMoons()).toBeGreaterThan(95);
  await shot(page, "learn-28-m5-diffusion");

  // P1: the accuracy depends on the order of the examples; calibration removes that
  await open(page, "/learn/p1", false);
  const icl = figure(page, "p1-icl");
  await icl.scrollIntoViewIfNeeded();
  await expect(icl.getByTestId("p1-acc")).toHaveText("83 %");
  await expect(icl.getByTestId("p1-strip-head")).toContainText("58–92 %");
  await icl.getByRole("checkbox", { name: "contextual calibration" }).check();
  await expect(icl.getByTestId("p1-strip-head")).toContainText("88–88 %");
  await icl.getByRole("checkbox", { name: "contextual calibration" }).uncheck();
  await icl.getByRole("button", { name: "flipped", exact: true }).click();
  await expect(icl.getByTestId("p1-acc")).toHaveText("17 %");
  await shot(page, "learn-28-p1-icl");

  // P2: with one wrong answer and p below a half, more votes make it worse
  await open(page, "/learn/p2", false);
  const vote = figure(page, "p2-vote");
  await vote.scrollIntoViewIfNeeded();
  await expect(vote.getByTestId("p2-readout")).toContainText("58.0 %");
  await expect(vote.getByTestId("p2-readout")).toContainText("84.4 %");
  await vote.getByRole("button", { name: "1", exact: true }).click();
  await vote.getByRole("slider", { name: /samples n/ }).fill("64");
  await expect(vote.getByTestId("p2-readout")).toContainText(/majority of n\s*5\.4 %/);
  await expect(vote.getByTestId("p2-msg")).toContainText("voting converges on it");
  await shot(page, "learn-28-p2-vote");

  // P3: editing the query changes the ranking; BM25 finds the identifier, hybrid finds what dense and BM25 each miss
  await open(page, "/learn/p3", false);
  const rag = figure(page, "p3-rag");
  await rag.scrollIntoViewIfNeeded();
  const first = async () => text(rag, "p3-list");
  const before = await first();
  const top = rag.getByTestId("p3-list").locator("li").first();
  await rag.getByRole("button", { name: "BM25", exact: true }).click();
  await rag.getByTestId("p3-query").fill("E-217 when I try to pay");
  await expect(rag.getByTestId("p3-title")).toContainText("E-217");
  await expect(top).toHaveAttribute("data-chunk", "0.2");
  expect(await first()).not.toBe(before);
  await rag.getByTestId("p3-query").fill("minimum age for kids");
  await expect(top).toContainText("0.000");
  await expect(top).not.toContainText("holds the answer");
  await rag.getByRole("button", { name: "hybrid", exact: true }).click();
  await expect(top).toContainText("holds the answer");
  await rag.getByTestId("p3-query").fill("is a helmet compulsory");
  await expect(top).toHaveAttribute("data-chunk", "2.3");
  await rag.getByRole("button", { name: "dense", exact: true }).click();
  await expect(top).toHaveAttribute("data-chunk", "4.3");
  await shot(page, "learn-28-p3-rag");

  // P4: a healthy episode ends with an answer; at 2k the request is refused; with the guard and the notice off a failing call runs to the limit
  await open(page, "/learn/p4", false);
  const agent = figure(page, "p4-agent");
  await agent.scrollIntoViewIfNeeded();
  await expect(agent.getByTestId("p4-event")).toContainText("the model answers");
  await expect(agent.getByTestId("p4-readout")).toContainText(/2,?617/);
  await agent.getByRole("button", { name: "2k", exact: true }).click();
  await expect(agent.getByTestId("p4-event")).toContainText("refused");
  await agent.getByRole("button", { name: "4k", exact: true }).click();
  await agent.getByRole("button", { name: "a failing call", exact: true }).click();
  await expect(agent.getByTestId("p4-readout")).toContainText(/1,?978/);
  await agent.getByRole("checkbox", { name: "loop guard" }).uncheck();
  await agent.getByRole("checkbox", { name: "last-call notice" }).uncheck();
  await expect(agent.getByTestId("p4-event")).toContainText("stopped after 8");
  await shot(page, "learn-28-p4-agent");

  // P5: verbosity bias turns the verdict into a confident wrong answer; position bias flips more verdicts when the order is swapped
  await open(page, "/learn/p5", false);
  const judge = figure(page, "p5-judge");
  await judge.scrollIntoViewIfNeeded();
  await expect(judge.getByTestId("p5-verdict")).toContainText("straddles 50 %");
  await expect(judge.getByTestId("p5-flips")).toHaveText("25 %");
  await judge.getByRole("slider", { name: /γ_pos/ }).fill("2");
  const flips = Number((await text(judge, "p5-flips")).replace(/\D/g, ""));
  expect(flips).toBeGreaterThan(25);
  await judge.getByRole("slider", { name: /γ_pos/ }).fill("0.6");
  await judge.getByRole("slider", { name: /γ_len/ }).fill("2");
  await expect(judge.getByTestId("p5-verdict")).toContainText("A tight interval around the wrong answer");
  await shot(page, "learn-28-p5-judge");

  // P6: with nothing on, every attack leaks; the four defences leave the forged turn leaking, all five do not
  await open(page, "/learn/p6", false);
  const inj = figure(page, "p6-inject");
  await inj.scrollIntoViewIfNeeded();
  await expect(inj.getByTestId("p6-table").getByText("LEAKS", { exact: true })).toHaveCount(4);
  for (const name of ["delimit the data", "tool allow-list"]) await inj.getByRole("checkbox", { name }).check();
  await expect(inj.getByTestId("p6-table").getByText("LEAKS", { exact: true })).toHaveCount(2);
  for (const name of ["input filter", "instruction hierarchy", "output link filter"]) await inj.getByRole("checkbox", { name }).check();
  await expect(inj.getByTestId("p6-table").getByText("LEAKS", { exact: true })).toHaveCount(0);
  await shot(page, "learn-28-p6-inject");

  // both themes: every figure of the two tracks draws, with no error box and a caption, and its controls are wide enough to use
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const [lesson, figs] of [["m1", ["m1-conv", "m1-stack"]], ["m2", ["m2-patches"]], ["m3", ["m3-clip"]], ["m4", ["m4-vlm"]], ["m5", ["m5-diffusion"]], ["p1", ["p1-icl"]], ["p2", ["p2-vote"]], ["p3", ["p3-rag"]], ["p4", ["p4-agent"]], ["p5", ["p5-judge"]], ["p6", ["p6-inject"]]] as const) {
      await open(page, `/learn/${lesson}`, false);
      for (const id of figs) {
        const fig = figure(page, id);
        await fig.scrollIntoViewIfNeeded();
        await expect(fig.locator("svg, canvas, table, [data-testid]").first()).toBeVisible();
        await expectCaptionWhole(fig);
        const widths = await fig.locator('input[type="range"]').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));
        if (widths.length) expect(Math.min(...widths), `slider track widths in ${id} (${scheme})`).toBeGreaterThan(100);
        if (scheme === "dark") await shot(page, `learn-28-${id}-dark`);
      }
      await expectNoMathErrors(page);
    }
  }
  expect(w.pageErrors).toEqual([]);
  expect(w.badResponses).toEqual([]);
});

test("L29 track W figures respond to their controls, in both themes, and the S4 and S5 fixes hold", async ({ page }) => {
  const w = watch(page);
  await page.emulateMedia({ colorScheme: "light" });
  const text = async (fig: Locator, id: string) => ((await fig.getByTestId(id).first().innerText()) ?? "").replace(/\s+/g, " ");

  // W1: 128 neurons listed, the sharpest lens is layer 1 neuron 14 and beats its null; Next steps down the ranking
  await open(page, "/learn/w1");
  const map = figure(page, "w1-map");
  await map.scrollIntoViewIfNeeded();
  await expect(map.getByTestId("w1-plot").locator("title")).toHaveCount(128);
  await expect(map.getByTestId("w1-pick")).toHaveText("L1 · neuron 14");
  await expect(map.getByTestId("w1-null")).toContainText("Beats its null");
  await map.getByRole("button", { name: "Next neuron by lens peak" }).click();
  await expect(map.getByTestId("w1-pick")).toHaveText("L1 · neuron 9");
  await map.getByRole("combobox", { name: "layout" }).selectOption({ label: "two statistics (Compare)" });
  await expect(map.getByTestId("w1-plot")).toContainText("Spearman ρ = 0.14");
  await map.getByRole("combobox", { name: "layout" }).selectOption({ label: "layer × neuron (Heat map)" });
  await expect(map.getByTestId("w1-plot").locator("title")).toHaveCount(128);
  await expect(map.getByTestId("w1-plot")).toContainText("neuron index within the layer");
  await map.getByRole("combobox", { name: "colour by" }).selectOption({ label: "layer" });
  await expect(map).toContainText("layer 1");
  await shot(page, "learn-29-w1-map");

  // W2: dense inputs keep two features, moderate sparsity four (two antipodal pairs), sparse five; the scrubber walks back to step 0
  await open(page, "/learn/w2", false);
  const sup = figure(page, "w2-superposition");
  await sup.scrollIntoViewIfNeeded();
  await expect(sup.getByTestId("w2-kept")).toHaveText("5 of 5 features kept in 2 dimensions");
  await expect(sup.getByTestId("w2-step")).toContainText("step 600 of 600");
  await expect(sup.getByTestId("w2-msg")).toContainText("Largest overlap");
  await sup.getByRole("slider", { name: /^sparsity/ }).fill("0");
  await expect(sup.getByTestId("w2-kept")).toHaveText("2 of 5 features kept in 2 dimensions");
  await sup.getByRole("slider", { name: /^sparsity/ }).fill("0.6");
  await expect(sup.getByTestId("w2-kept")).toHaveText("4 of 5 features kept in 2 dimensions");
  await expect(sup.getByTestId("w2-msg")).toContainText("2 antipodal pairs");
  await sup.getByRole("slider", { name: /^sparsity/ }).fill("0.9");
  await expect(sup.getByTestId("w2-kept")).toHaveText("5 of 5 features kept in 2 dimensions");
  await sup.getByRole("slider", { name: /^Train/ }).fill("0");
  await expect(sup.getByTestId("w2-step")).toContainText("step 0 of 600");
  await shot(page, "learn-29-w2-superposition");

  // W3: the swapped item's position is restored by the embedding and MLP 0, the last position by attention 1 (our model)
  await open(page, "/learn/w3", false);
  const pat = figure(page, "w3-patching");
  await pat.scrollIntoViewIfNeeded();
  const cell = async (r: number, k: number) => Number(await pat.locator(`[data-cell="${r}-${k}"]`).getAttribute("data-v"));
  await expect(pat.getByTestId("w3-lead")).toContainText("“opal” leads “iron” by 13.0 · corrupted: -13.8");
  expect(await cell(0, 3)).toBeCloseTo(1, 2);
  expect(await cell(2, 3)).toBeGreaterThan(0.9);
  expect(Math.abs(await cell(1, 3))).toBeLessThan(0.05);
  expect(Math.abs(await cell(3, 7))).toBeLessThan(0.05);
  expect(await cell(4, 7)).toBeGreaterThan(0.95);
  expect(await cell(6, 7)).toBeCloseTo(1, 2);
  await expect(pat.getByTestId("w3-dla")).toContainText("12.98");
  await pat.getByRole("button", { name: "probability", exact: true }).click();
  await expect(pat.getByTestId("w3-lead")).toContainText("p(“opal”) = 1.00 · corrupted: 0.000");
  await pat.getByRole("button", { name: "Another ledger" }).click();
  await expect(pat.getByTestId("w3-dla")).toContainText("19.08");
  expect(await cell(2, 3)).toBeLessThan(0.35); // saturation: MLP 0 gives 0.90 of the logit difference but 0.25 of the probability
  await pat.getByRole("button", { name: "logit difference", exact: true }).click();
  expect(await cell(2, 3)).toBeGreaterThan(0.85);
  await shot(page, "learn-29-w3-patching");

  // W4: a small edit rounds back on Q4_K, lands on Q8_0; a big edit on Q4_K makes the block re-encode whole and move block-mates
  await open(page, "/learn/w4", false);
  const grid = figure(page, "w4-grid");
  await grid.scrollIntoViewIfNeeded();
  await expect(grid.getByTestId("w4-readout")).toContainText(/weights that moved\s*0/);
  await expect(grid.getByTestId("w4-readout")).toContainText(/miss \(asked, not landed\)\s*100 %/);
  await expect(grid.getByTestId("w4-note")).toContainText("smaller than half a step");
  await grid.getByRole("button", { name: "Q8_0", exact: true }).click();
  await expect(grid.getByTestId("w4-readout")).toContainText(/weights that moved\s*1/);
  await expect(grid.getByTestId("w4-readout")).toContainText(/bytes per 256 weights\s*272/);
  await grid.getByRole("button", { name: "Q4_K", exact: true }).click();
  await grid.getByRole("slider", { name: /^edit δ/ }).fill("0.3");
  await grid.getByRole("slider", { name: /^weights edited/ }).fill("8");
  await expect(grid.getByTestId("w4-readout")).toContainText("re-encoding whole");
  await expect(grid.getByTestId("w4-note")).toContainText("moved block-mates nobody asked about");
  await expect(grid.getByTestId("w4-readout")).toContainText(/collateral \(landed, not asked\)\s*48 %/);
  await shot(page, "learn-29-w4-grid");

  // W5: with a true effect of zero a null edit passes about as often as the tail says; the best of ten, judged where it was chosen, far more often
  await open(page, "/learn/w5", false);
  const gate = figure(page, "w5-gate");
  await gate.scrollIntoViewIfNeeded();
  await expect(gate.getByTestId("w5-readout")).toContainText(/z = mean \/ SE\s*0\.99/);
  await expect(gate.getByTestId("w5-ladder").locator('[data-on="true"]')).toContainText("not_significant");
  const bars = async () => (await text(gate, "w5-fp")).match(/(\d+(?:\.\d)?) %/g)!.map((x) => parseFloat(x));
  const [one, sel, held] = await bars();
  expect(one).toBeGreaterThan(1);
  expect(one).toBeLessThan(4);
  expect(held).toBeLessThan(4);
  expect(sel).toBeGreaterThan(15);
  expect(sel).toBeLessThan(30);
  await gate.getByRole("slider", { name: /^true effect/ }).fill("0.2");
  await expect(gate.getByTestId("w5-ladder").locator('[data-on="true"]')).toContainText("confirmed");
  await gate.getByRole("slider", { name: /^true effect/ }).fill("-0.1");
  await expect(gate.getByTestId("w5-ladder").locator('[data-on="true"]')).toContainText("regressed");
  await gate.getByRole("slider", { name: /^candidates tried/ }).fill("1");
  await expect(gate.getByTestId("w5-fp")).toContainText("best of 1, judged where it was chosen");
  await shot(page, "learn-29-w5-gate");

  // W6: harm only picks the unedited model, mean gain picks the temperature, first choice picks the capability edit
  await open(page, "/learn/w6", false);
  const obj = figure(page, "w6-objective");
  await obj.scrollIntoViewIfNeeded();
  const winnerRow = () => obj.locator('[data-winner="true"]').first();
  await expect(winnerRow()).toContainText("temperature");
  await expect(obj.getByTestId("w6-board")).toContainText("+0.149");
  await expect(obj.getByTestId("w6-board")).toContainText("0.688");
  await expect(obj.getByTestId("w6-why")).toContainText("rewards sharpening");
  await obj.getByRole("button", { name: "harm only (KL)" }).click();
  await expect(winnerRow()).toContainText("unedited");
  await obj.getByRole("button", { name: "first-choice rate" }).click();
  await expect(winnerRow()).toContainText("capability edit");
  await expect(obj.getByTestId("w6-board")).toContainText("0.750");
  await expect(obj.getByTestId("w6-why")).toContainText("No monotone rescaling");
  await obj.getByRole("button", { name: "Another suite" }).click();
  await expect(obj.getByTestId("w6-board")).not.toContainText("0.688");
  await shot(page, "learn-29-w6-objective");

  // the three nits from the S4 + S5 browser test: a select shows its longest option whole, and the s2 labels stay clear of the roofline
  const selectFits = async (fig: Locator, name: string) => {
    const r = await fig.getByRole("combobox", { name }).evaluate((el) => {
      const sel = el as HTMLSelectElement;
      const cs = getComputedStyle(sel);
      const c = document.createElement("canvas").getContext("2d")!;
      c.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const widest = Math.max(...Array.from(sel.options, (o) => c.measureText(o.text).width));
      return { widest, room: sel.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) };
    });
    expect(r.room, `${name} must fit its longest option`).toBeGreaterThanOrEqual(r.widest + 20);
  };
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await open(page, "/learn/m1", false);
    const conv = figure(page, "m1-conv");
    await conv.scrollIntoViewIfNeeded();
    await selectFits(conv, "kernel");
    await open(page, "/learn/m4", false);
    const vlm = figure(page, "m4-vlm");
    await vlm.scrollIntoViewIfNeeded();
    await selectFits(vlm, "language model");
    await open(page, "/learn/s2", false);
    const fuse = figure(page, "s2-fuse");
    await fuse.scrollIntoViewIfNeeded();
    const hit = await fuse.evaluate((el) => {
      const svg = el.querySelector("[data-roof-svg]") as SVGSVGElement;
      const box = svg.getBoundingClientRect();
      const bad: string[] = [];
      const line = svg.querySelector("[data-roof-line]") as SVGGeometryElement;
      const ctm = line.getScreenCTM()!;
      const pts: { x: number; y: number }[] = [];
      for (let d = 0; d <= line.getTotalLength(); d += 1) {
        const p = line.getPointAtLength(d);
        pts.push({ x: ctm.a * p.x + ctm.c * p.y + ctm.e, y: ctm.b * p.x + ctm.d * p.y + ctm.f });
      }
      const markers = Array.from(svg.querySelectorAll("[data-roof-marker]")).map((m) => m.getBoundingClientRect());
      if (svg.querySelectorAll("[data-roof-label]").length < 3 || markers.length < 3 || pts.length < 50) bad.push("the roofline did not draw its key, markers and line");
      for (const lab of Array.from(svg.querySelectorAll("[data-roof-label]"))) {
        const name = lab.getAttribute("data-roof-label");
        const b = lab.getBoundingClientRect();
        if (b.left < box.left || b.right > box.right || b.top < box.top || b.bottom > box.bottom) bad.push(`${name} leaves the plot`);
        if (pts.some((p) => p.x > b.left - 1 && p.x < b.right + 1 && p.y > b.top - 1 && p.y < b.bottom + 1)) bad.push(`${name} is crossed by the roof line`);
        if (markers.some((m) => Math.min(b.right, m.right) - Math.max(b.left, m.left) > 0 && Math.min(b.bottom, m.bottom) - Math.max(b.top, m.top) > 0)) bad.push(`${name} sits on a marker`);
      }
      return bad;
    });
    expect(hit, `s2 roofline labels (${scheme})`).toEqual([]);
  }

  // both themes: every W figure draws, with no error box and a caption, and its controls are wide enough to use
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const [lesson, id] of [["w1", "w1-map"], ["w2", "w2-superposition"], ["w3", "w3-patching"], ["w4", "w4-grid"], ["w5", "w5-gate"], ["w6", "w6-objective"]] as const) {
      await open(page, `/learn/${lesson}`, false);
      const fig = figure(page, id);
      await fig.scrollIntoViewIfNeeded();
      await expect(fig.locator("svg, canvas, table, [data-testid]").first()).toBeVisible();
      await expectCaptionWhole(fig);
      const widths = await fig.locator('input[type="range"]').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));
      if (widths.length) expect(Math.min(...widths), `slider track widths in ${id} (${scheme})`).toBeGreaterThan(100);
      if (scheme === "dark") await shot(page, `learn-29-${id}-dark`);
      await expectNoMathErrors(page);
    }
  }
  expect(w.pageErrors).toEqual([]);
  expect(w.badResponses).toEqual([]);
});
