import fs from "node:fs";
import path from "node:path";

import { expect, test, type Download, type Page, type Request } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";

import { DOCX_SAMPLE_BODY, DOCM_MAIN_TYPE, makeDocx, makePdf } from "../src/lib/doc-test-helpers";

/**
 * Demo check of document attachments and export (docs/RENCANA-ATTACH-EXPORT.md): attach a PDF, Word, .txt or
 * .md file in Playground Chat, see what the model got, and (second part) download a reply as Word or Excel.
 * It only opens pages, sends prompts to the demo's canned reply and takes screenshots. It skips itself unless
 * the target is a demo build, so it cannot be pointed at a real box by mistake.
 *
 *   RANTAI_DATA_DIR=$(mktemp -d) APP_PASSWORD= NEXT_PUBLIC_DEMO_MODE=true npx next start -p 3917
 *   BASE_URL=http://localhost:3917 APP_PASSWORD=rantai-admin npx playwright test tests/attach-export-demo.spec.ts
 *
 * Files are built here with the same helpers as the unit tests, so no binary fixtures are committed.
 * Screenshots go to test-results/attach-export/ (or to $ATTACH_EXPORT_SHOTS).
 */
const BASE = (process.env.BASE_URL ?? "http://localhost:3917").replace(/\/+$/, "");
const SHOTS = process.env.ATTACH_EXPORT_SHOTS ?? path.join(process.cwd(), "test-results", "attach-export");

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

// Every request the spec makes to the routes that must never be written to, for NW1 at the end.
const imageUploads: string[] = [];
const documentCalls: Array<{ method: string; status: number }> = [];

function watch(page: Page) {
  const pageErrors: string[] = [];
  const badApi: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  page.on("request", (r: Request) => {
    if (new URL(r.url()).pathname === "/api/chat-images" && r.method() === "POST") imageUploads.push(r.url());
  });
  page.on("response", (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith("/api/") && r.status() >= 500) badApi.push(`${r.status()} ${u.pathname}`);
    if (u.pathname === "/api/chat-documents") documentCalls.push({ method: r.request().method(), status: r.status() });
  });
  return { pageErrors, badApi };
}

async function shot(page: Page, name: string) {
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}

/** The reply is long and the view follows it to the bottom: scroll back up so the user's message is in the shot. */
async function scrollChatToTop(page: Page) {
  await page.locator("div.min-h-0.flex-1.overflow-y-auto.px-4").evaluate((el) => (el.scrollTop = 0));
}

const chatBox = (page: Page) => page.getByPlaceholder("Ask anything…");
const docInput = (page: Page) => page.getByTestId("document-file-input");
const attachedDocs = (page: Page) => page.getByRole("list", { name: "Attached documents" });
const errorBox = (page: Page) => page.locator("div.border-danger-border");

const PDF_TEXTS = ["LoRA adapts a model with small trainable matrices.", "Page two talks about evaluation."];
const pdfFile = (name = "sample.pdf") => ({ name, mimeType: "application/pdf", buffer: Buffer.from(makePdf(PDF_TEXTS)) });
const textFile = (name: string, body: string) => ({ name, mimeType: "text/plain", buffer: Buffer.from(body) });

/** A fresh, empty chat (the demo lists saved sample chats, and the newest one is open at first). */
async function openNewChat(page: Page) {
  await page.goto(`${BASE}/playground`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "New chat" }).click();
  await expect(chatBox(page)).toHaveValue("");
}

/** Type a question and send it; resolves with the /api/chat request body once the reply has finished. */
async function ask(page: Page, text: string) {
  const req = page.waitForRequest((r) => new URL(r.url()).pathname === "/api/chat" && r.method() === "POST");
  if (text) await chatBox(page).fill(text);
  await chatBox(page).press("Enter");
  const body = (await req).postDataJSON() as {
    messages: Array<{ role: string; content: unknown }>;
    max_tokens?: number;
    engine?: string;
  };
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible({ timeout: 20_000 }); // the reply finished
  return body;
}

// ---------- Attach documents ----------

test("AE1 a PDF is read and shows as a chip in the composer", async ({ page }) => {
  const w = watch(page);
  await page.emulateMedia({ colorScheme: "light" });
  await openNewChat(page);
  const done = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/chat-documents");
  await docInput(page).setInputFiles(pdfFile());
  expect((await done).status()).toBe(200);
  const list = attachedDocs(page);
  await expect(list.getByText("sample.pdf")).toBeVisible();
  await expect(list.getByText(/PDF · 2 pages ·/)).toBeVisible();
  await expect(list.getByText("Reading…")).toHaveCount(0);
  await shot(page, "ae-01-doc-chip-composer");
  expect(w.pageErrors).toEqual([]);
  expect(w.badApi).toEqual([]);
});

test("AE2 + AE3 the question is sent with the document, the reply quotes it, the chip opens its text", async ({ page }) => {
  const w = watch(page);
  await page.emulateMedia({ colorScheme: "light" });
  await openNewChat(page);
  await docInput(page).setInputFiles(pdfFile());
  await expect(attachedDocs(page).getByText(/PDF · 2 pages ·/)).toBeVisible();
  const body = await ask(page, "Summarise this document");

  const last = body.messages.at(-1)!.content as Array<{ type: string; document?: { sentChars?: number; name?: string } }>;
  const part = last.find((p) => p.type === "document");
  expect(part?.document?.name).toBe("sample.pdf");
  expect(typeof part?.document?.sentChars).toBe("number");
  expect(body.max_tokens).toBeGreaterThan(0);

  await expect(page.getByRole("button", { name: "Show text of sample.pdf" })).toBeVisible();
  await expect(page.locator("div.whitespace-pre-wrap", { hasText: /^Summarise this document$/ })).toBeVisible(); // the user bubble
  await expect(page.locator("strong", { hasText: "sample.pdf" })).toBeVisible(); // rendered bold, not as **
  await expect(page.locator("blockquote", { hasText: "LoRA adapts" })).toBeVisible();
  await expect(attachedDocs(page)).toHaveCount(0);
  await scrollChatToTop(page);
  await shot(page, "ae-02-doc-sent-light");

  await page.getByRole("button", { name: "Show text of sample.pdf" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "sample.pdf" })).toBeVisible();
  await expect(dialog.getByText("[Page 1]")).toBeVisible();
  await expect(dialog.getByText(/LoRA adapts/)).toBeVisible();
  await expect(dialog.getByText(/Page two/)).toBeVisible();
  await expect(dialog.getByText("This is the text extracted from the file. Layout, images and scanned pages are not included.")).toBeVisible();
  await shot(page, "ae-03-doc-text-dialog");
  expect(w.pageErrors).toEqual([]);
  expect(w.badApi).toEqual([]);
});

test("AE4 a Word file keeps its headings and tables as text, and drops deleted text", async ({ page }) => {
  const w = watch(page);
  await openNewChat(page);
  await docInput(page).setInputFiles({
    name: "report.docx",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    buffer: Buffer.from(makeDocx(DOCX_SAMPLE_BODY)),
  });
  await expect(attachedDocs(page).getByText(/DOCX · [\d,]+ characters/)).toBeVisible();
  await ask(page, "What is in it?");
  await page.getByRole("button", { name: "Show text of report.docx" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(/# Quarterly report/)).toBeVisible();
  await expect(dialog.getByText(/\| Name \| Score \|/)).toBeVisible();
  await expect(dialog.getByText(/REMOVED/)).toHaveCount(0);
  await shot(page, "ae-04-docx-dialog");
  expect(w.pageErrors).toEqual([]);
});

test("AE5 a Markdown and a text file can be attached together and sent", async ({ page }) => {
  const w = watch(page);
  await openNewChat(page);
  await docInput(page).setInputFiles([textFile("notes.md", "# Notes\n\nBuy rice."), textFile("plain.txt", "Just some plain text.")]);
  await expect(attachedDocs(page).getByText(/Text · [\d,]+ characters/)).toHaveCount(2);
  await ask(page, "Use both");
  await expect(page.getByRole("button", { name: "Show text of notes.md" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Show text of plain.txt" })).toBeVisible();
  expect(w.pageErrors).toEqual([]);
});

test("AE6 files that are not accepted get the exact message and leave no chip", async ({ page }) => {
  const w = watch(page);
  await openNewChat(page);
  const unsupported = "This file type is not supported. Attach a PDF, Word (.docx), .txt or .md file.";
  await docInput(page).setInputFiles({ name: "evil.pdf", mimeType: "application/pdf", buffer: Buffer.from("MZ\u0090\u0000 not a pdf") });
  await expect(errorBox(page)).toHaveText(unsupported);
  expect(documentCalls.at(-1)).toEqual({ method: "POST", status: 415 }); // the server looked at the bytes and refused

  const ole = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 1, 2, 3, 4]);
  await docInput(page).setInputFiles({ name: "old.doc", mimeType: "application/msword", buffer: ole });
  await expect(errorBox(page)).toHaveText("Old Word files (.doc) are not supported. Save it as .docx or PDF and attach it again.");

  await docInput(page).setInputFiles({
    name: "a.docm",
    mimeType: "application/vnd.ms-word.document.macroEnabled.12",
    buffer: Buffer.from(makeDocx(DOCX_SAMPLE_BODY, { contentType: DOCM_MAIN_TYPE })),
  });
  await expect(errorBox(page)).toHaveText("Macro-enabled Word files (.docm) are not accepted. Save it as .docx and attach it again.");
  await expect(attachedDocs(page)).toHaveCount(0);
  await shot(page, "ae-05-doc-errors");
  expect(w.pageErrors).toEqual([]);
  expect(w.badApi).toEqual([]);
});

test("AE7 a file over the demo's 4 MB is refused in the browser, without a request", async ({ page }) => {
  const w = watch(page);
  await openNewChat(page);
  const before = documentCalls.length;
  await docInput(page).setInputFiles({ name: "big.txt", mimeType: "text/plain", buffer: Buffer.alloc(4.2 * 1024 * 1024, 97) });
  await expect(errorBox(page)).toHaveText("big.txt is larger than 4 MB.");
  await expect(attachedDocs(page)).toHaveCount(0);
  expect(documentCalls.length).toBe(before);
  expect(w.pageErrors).toEqual([]);
});

test("AE8 a fourth document in one message is refused", async ({ page }) => {
  const w = watch(page);
  await openNewChat(page);
  await docInput(page).setInputFiles([1, 2, 3, 4].map((n) => textFile(`f${n}.txt`, `file number ${n}`)));
  await expect(errorBox(page)).toHaveText("You can attach at most 3 documents per message.");
  await expect(attachedDocs(page).getByRole("listitem")).toHaveCount(3);
  expect(w.pageErrors).toEqual([]);
});

test("AE9 a long document is cut to the model's context and the chip says how much was sent", async ({ page }) => {
  const w = watch(page);
  await openNewChat(page);
  await page.getByRole("button", { name: "vLLM", exact: true }).click(); // the demo's vLLM models report an 8,192-token context
  const words = "lorem ipsum dolor sit amet consectetur ".repeat(2000).slice(0, 59_999) + ".";
  await docInput(page).setInputFiles(textFile("long.txt", words));
  await expect(attachedDocs(page).getByText("Text · 60,000 characters")).toBeVisible();
  const body = await ask(page, "Summarise");
  expect(body.engine).toBe("vllm");
  const note = page.getByText(/Sent to the model: the first [\d,]+ of 60,000 characters\./);
  await expect(note).toBeVisible();
  const sent = Number(/first ([\d,]+) of/.exec((await note.textContent()) ?? "")![1].replace(/,/g, ""));
  expect(sent).toBeGreaterThan(1_000);
  expect(sent).toBeLessThan(60_000);
  await scrollChatToTop(page);
  await shot(page, "ae-06-doc-truncated");
  expect(w.pageErrors).toEqual([]);
});

test("AE10 the chips are readable in the dark theme", async ({ page }) => {
  const w = watch(page);
  await page.emulateMedia({ colorScheme: "dark" });
  await openNewChat(page);
  await docInput(page).setInputFiles(pdfFile());
  await expect(attachedDocs(page).getByText(/PDF · 2 pages ·/)).toBeVisible();
  await ask(page, "Summarise this document");
  await expect(page.getByRole("button", { name: "Show text of sample.pdf" })).toBeVisible();
  await scrollChatToTop(page);
  await shot(page, "ae-07-doc-dark");
  await page.getByRole("button", { name: "Show text of sample.pdf" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await shot(page, "ae-07b-doc-dialog-dark");
  expect(w.pageErrors).toEqual([]);
});

test("AE11 the document button stays enabled on every Ollama model", async ({ page }) => {
  const w = watch(page);
  await openNewChat(page);
  await page.getByRole("button", { name: "Ollama", exact: true }).click();
  await page.getByRole("button", { name: /Select model|rantai-sealion-v3-ask/ }).first().click();
  await page.getByRole("button", { name: /qwen2\.5:3b-instruct/ }).last().click();
  await expect(page.getByRole("button", { name: "Attach documents" })).toBeEnabled();
  expect(w.pageErrors).toEqual([]);
});

// ---------- Export to Word and Excel ----------

/** Read a download into a map of its zip parts as strings. */
async function unzipDownload(download: Download) {
  const files = unzipSync(new Uint8Array(fs.readFileSync((await download.path())!)));
  return Object.fromEntries(Object.entries(files).map(([name, data]) => [name, strFromU8(data)]));
}

/**
 * Click a button that downloads a file. Export is client-side only: the dynamic import of the Word or Excel
 * writer is a GET of a static chunk, but there must be no /api call and no non-GET request until the download.
 */
async function downloadVia(page: Page, click: () => Promise<void>) {
  const seen: Array<{ method: string; path: string }> = [];
  const on = (r: Request) => seen.push({ method: r.method(), path: new URL(r.url()).pathname });
  page.on("request", on);
  const waiting = page.waitForEvent("download");
  await click();
  const download = await waiting;
  page.off("request", on);
  expect(seen.filter((r) => r.path.startsWith("/api/") || r.method !== "GET")).toEqual([]);
  return download;
}

const actions = (page: Page) => page.getByTestId("message-actions");

test("EX1 + EX2 + EX3 + EX5 a reply with a table offers Copy, Word and Excel, and both files hold the reply", async ({ page, context }) => {
  const w = watch(page);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.emulateMedia({ colorScheme: "light" });
  await openNewChat(page);
  const req = page.waitForRequest((r) => new URL(r.url()).pathname === "/api/chat" && r.method() === "POST");
  await chatBox(page).fill("Show me a table");
  await chatBox(page).press("Enter");
  await req;
  // While the reply streams, the newest message has no action row.
  await expect(actions(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("table").first()).toBeVisible();
  await expect(actions(page)).toHaveCount(1);
  await expect(actions(page).getByRole("button", { name: "Copy reply" })).toBeEnabled();
  await expect(actions(page).getByRole("button", { name: "Download reply as Word (.docx)" })).toBeEnabled();
  await expect(actions(page).getByRole("button", { name: "Download tables as Excel (.xlsx)" })).toBeEnabled();
  await actions(page).scrollIntoViewIfNeeded();
  await shot(page, "ae-08-reply-actions");

  const word = await downloadVia(page, () => actions(page).getByRole("button", { name: "Download reply as Word (.docx)" }).click());
  expect(word.suggestedFilename()).toMatch(/^reply-\d{8}-\d{4}\.docx$/);
  const docx = await unzipDownload(word);
  const doc = docx["word/document.xml"];
  expect(doc).toContain("Demo reply");
  expect(doc).toContain("<w:tbl>");
  expect(doc).toContain("Fine-tune");
  expect(doc).toContain("Consolas");

  const excel = await downloadVia(page, () => actions(page).getByRole("button", { name: "Download tables as Excel (.xlsx)" }).click());
  expect(excel.suggestedFilename()).toMatch(/^tables-\d{8}-\d{4}\.xlsx$/);
  const xlsx = await unzipDownload(excel);
  expect(xlsx["xl/workbook.xml"]).toContain("Table 1");
  expect(xlsx["xl/worksheets/sheet1.xml"]).toContain("Train");
  expect(xlsx["xl/worksheets/sheet1.xml"]).toContain("Fine-tune");
  expect(xlsx["xl/worksheets/sheet1.xml"]).not.toContain("<f>");

  await actions(page).getByRole("button", { name: "Copy reply" }).click();
  await expect(actions(page).getByText("Copied")).toBeVisible();
  expect(w.pageErrors).toEqual([]);
  expect(w.badApi).toEqual([]);
});

test("EX4 a reply without a table has Excel disabled, with the reason in the title", async ({ page }) => {
  const w = watch(page);
  await page.emulateMedia({ colorScheme: "light" });
  await page.route("**/api/chat", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      body: 'data: {"choices":[{"delta":{"content":"Just a sentence."}}]}\n\ndata: [DONE]\n\n',
    });
  });
  await openNewChat(page);
  await ask(page, "Say something");
  await expect(page.getByText("Just a sentence.")).toBeVisible();
  const excel = actions(page).getByRole("button", { name: "Download tables as Excel (.xlsx)" });
  await expect(excel).toBeDisabled();
  await expect(excel.locator("xpath=..")).toHaveAttribute("title", "No table in this reply");
  await expect(actions(page).getByRole("button", { name: "Download reply as Word (.docx)" })).toBeEnabled();
  await shot(page, "ae-09-excel-disabled");
  expect(w.pageErrors).toEqual([]);
});

test("EX6 Export chat gives one Word file with You and Assistant sections and a placeholder for the document", async ({ page }) => {
  const w = watch(page);
  await page.emulateMedia({ colorScheme: "light" });
  await openNewChat(page);
  await docInput(page).setInputFiles(pdfFile());
  await expect(attachedDocs(page).getByText(/PDF · 2 pages ·/)).toBeVisible();
  await ask(page, "Summarise this document");
  const button = page.getByRole("button", { name: "Export chat as Word (.docx)" });
  await expect(button).toBeEnabled();
  await scrollChatToTop(page);
  await shot(page, "ae-10-export-chat");
  const download = await downloadVia(page, () => button.click());
  expect(download.suggestedFilename()).toMatch(/^chat-[a-z0-9-]+-\d{8}-\d{4}\.docx$/);
  const doc = (await unzipDownload(download))["word/document.xml"];
  expect(doc).toContain(">You<");
  expect(doc).toContain(">Assistant<");
  expect(doc).toContain("[Document attached: sample.pdf, PDF · 2 pages ·");
  // The document's own text is not exported. (The demo's canned reply quotes a snippet of it, so only the
  // part before the Assistant section is checked: that is where the user's message and its document sit.)
  const beforeAssistant = doc.slice(0, doc.indexOf(">Assistant<"));
  expect(beforeAssistant).not.toContain("LoRA adapts");
  expect(beforeAssistant).not.toContain("Page two talks");
  expect(w.pageErrors).toEqual([]);
  expect(w.badApi).toEqual([]);
});

test("EX7 the action row is readable in the dark theme", async ({ page }) => {
  const w = watch(page);
  await page.emulateMedia({ colorScheme: "dark" });
  await openNewChat(page);
  await ask(page, "Show me a table");
  await expect(actions(page)).toHaveCount(1);
  await actions(page).scrollIntoViewIfNeeded();
  await shot(page, "ae-11-actions-dark");
  expect(w.pageErrors).toEqual([]);
});

// ---------- Compare, and nothing written ----------

test("CP1 the Compare tab has no document button", async ({ page }) => {
  const w = watch(page);
  await page.goto(`${BASE}/playground?tab=compare`, { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { name: "Compare models" })).toBeVisible();
  // The Chat tab stays mounted (hidden) behind Compare, so count only what is on screen.
  await expect(page.getByRole("button", { name: "Attach documents" }).filter({ visible: true })).toHaveCount(0);
  await expect(page.getByTestId("message-actions").filter({ visible: true })).toHaveCount(0);
  expect(w.pageErrors).toEqual([]);
});

test("NW1 nothing was uploaded as an image, and every document call was a POST answered 200 or 4xx", async () => {
  expect(imageUploads).toEqual([]);
  expect(documentCalls.length).toBeGreaterThan(0);
  for (const c of documentCalls) {
    expect(c.method).toBe("POST");
    expect(c.status).toBeLessThan(500);
  }
});
