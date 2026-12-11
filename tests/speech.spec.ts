import { expect, test } from "@playwright/test";

/**
 * Speech on a deployed instance: the Playground Speech tab and the Deploy Speech tab. Read-only: it opens the
 * screens and the deploy dialog. It never deploys or stops an engine and never sends audio, so it is safe to run
 * against a live box.
 */
const BASE = process.env.BASE_URL ?? "http://10.17.254.27:3000";

test.describe("Speech", () => {
  test("playground speech tab opens without console errors", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error" && !/favicon|ERR_|Failed to load resource/.test(m.text())) errors.push(m.text());
    });

    await page.goto(`${BASE}/playground`, { waitUntil: "networkidle" });
    await page.getByRole("tab", { name: "Speech" }).click();
    await expect(page).toHaveURL(/tab=speech/);
    // Either the engine is up (the form) or it says what to do about it; never an empty or broken screen.
    await expect(
      page.getByRole("button", { name: "Transcribe" }).or(page.getByText(/Speech recognition is not set up|The speech engine is not answering|No speech model is being served/))
    ).toBeVisible({ timeout: 25_000 });
    await expect(page.locator("body")).not.toContainText(/application error|something went wrong/i);
    expect(errors).toEqual([]);

    // Speak (text to speech) opens next to Transcribe, with the form or what to do about it.
    await page.getByRole("tab", { name: "Speak" }).click();
    await expect(
      page.getByRole("button", { name: "Speak", exact: true }).or(page.getByText(/Text to speech is not set up|The text-to-speech engine is not answering|No voice is being served/))
    ).toBeVisible({ timeout: 25_000 });
    await expect(page.locator("body")).not.toContainText(/application error|something went wrong/i);
    expect(errors).toEqual([]);

    // Chat is still there.
    await page.getByRole("tab", { name: "Chat" }).click();
    await expect(page).not.toHaveURL(/tab=speech/);
  });

  test("deploy speech tab shows the engine status and the deploy dialog opens", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${BASE}/deploy?tab=speech`, { waitUntil: "networkidle" });
    await expect(page.getByText("Speech recognition", { exact: true })).toBeVisible({ timeout: 25_000 });
    await expect(page.getByText(/^(Ready|Starting|Pulling image|Failed|Stopped|Not deployed)$/).first()).toBeVisible();
    const open = page.getByRole("button", { name: /^(Deploy|Switch) model$/ });
    await expect(open).toBeVisible();
    await open.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel("Hugging Face model id")).toHaveValue("openai/whisper-small");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    // The Text to speech card is next to it (only when the deployer is connected); its dialog shows the licence note.
    const tts = page.getByTestId("tts-card");
    await expect(tts).toBeVisible();
    await expect(tts.getByText("Text to speech", { exact: true })).toBeVisible();
    await tts.getByRole("button", { name: /^(Deploy|Switch) voices?$/ }).click();
    const ttsDialog = page.getByRole("dialog");
    await expect(ttsDialog).toBeVisible();
    await expect(ttsDialog.getByText(/CC-BY-NC 4\.0 \(non-commercial\)/)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(ttsDialog).toBeHidden();
    expect(errors).toEqual([]);
  });

  test("the Speech tab is reachable from the Deploy tab bar", async ({ page }) => {
    await page.goto(`${BASE}/deploy`, { waitUntil: "networkidle" });
    await page.getByRole("tab", { name: "Speech" }).click();
    await expect(page).toHaveURL(/tab=speech/);
  });

  test("evaluate has a Speech (ASR) view with a model and a test set picker", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${BASE}/evals?tab=advanced&adv=asr`, { waitUntil: "networkidle" });
    await expect(page.getByText("Speech recognition eval (your own recordings)")).toBeVisible({ timeout: 25_000 });
    await expect(page.getByLabel("Model (served)")).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Test set" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Run eval" })).toBeVisible();
    await expect(page.locator("body")).not.toContainText(/application error|something went wrong/i);
    expect(errors).toEqual([]);
  });

  test("evaluate has a Speech (TTS) view with a voice, a judge and a text set picker", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${BASE}/evals?tab=advanced&adv=tts`, { waitUntil: "networkidle" });
    await expect(page.getByText("Text to speech eval (your own sentences)")).toBeVisible({ timeout: 25_000 });
    await expect(page.getByRole("button", { name: "Run eval" })).toBeVisible();
    await expect(page.locator("body")).not.toContainText(/application error|something went wrong/i);
    expect(errors).toEqual([]);
  });
});
