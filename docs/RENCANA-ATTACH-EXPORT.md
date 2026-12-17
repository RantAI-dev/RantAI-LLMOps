# Plan: attach documents to Playground Chat, export replies to Word and Excel ("point 9")

Written 17 Dec 2026 (UTC+7) by the planner. Executor: Sonnet. Tester: Haiku (browser, screenshots).
Repo: `/media/idham/Data/Project/NQRust-LLMOps` (Next 16.2.6, React 19.2.4).

This covers two features from the Smiley desktop app. (A) In Playground Chat, the user can attach PDF, Word (.docx), .txt and .md files. The server extracts the text and gives it to the model as context. (B) An assistant reply can be downloaded as a Word document. The Markdown tables in a reply can be downloaded as an Excel workbook, one sheet per table. The whole chat can be exported to Word. Both features must work in the demo build (`NEXT_PUBLIC_DEMO_MODE=true`, Vercel) without writing anything.

---

## 0. Rules for the executor

1. Read `AGENTS.md`. This Next.js is different from your training data. Before touching a route handler or `next.config.ts`, read `node_modules/next/dist/docs/01-app/` (route handlers), `node_modules/next/dist/docs/01-app/03-api-reference/05-config/01-next-config-js/serverExternalPackages.md` and `node_modules/next/dist/docs/01-app/02-guides/package-bundling.md`. House pattern for routes: `export const runtime = "nodejs"; export const dynamic = "force-dynamic";` plus `guardApi(req)` first (see `src/app/api/chat-images/route.ts`).
2. After every meaningful step, append an entry to `AI_KNOWLEDGE_LOG.md`: append-only, UTC+7 timestamp, with task / action / impacted files / result / next step. Each feature commit includes its log entry.
3. Commits: **one commit per feature, in this order**: (A) document attachments, (B) export to Word and Excel. B comes second because "Export chat" writes the document chips that A introduces. Author identity and trailer policy are up to the executor, as in previous plans (`docs/RENCANA-CHERRYPICK.md` §0). Do not push, release or deploy.
4. Do not change `src/components/ui/markdown-preview.tsx`, the Compare tab (`compare-*.tsx`, `lib/compare.ts`, `lib/chat-stream.ts`) or the image pipeline's behaviour. Images must keep working exactly as today; extending `buildUserContent` and `normalizeContent` is allowed.
5. All new UI copy is English, plain, with no overclaims. Copy marked **exact** must be used verbatim, because the tests and Haiku look for it.
6. Use existing design tokens only (`text-ink`, `text-ink-soft`, `text-ink-faint`, `text-primary`, `bg-surface-2`, `bg-surface-3`, `bg-card`, `border-border`, `border-hairline`, `bg-primary-soft`, `bg-danger-soft`, `text-danger`, `border-danger-border`, `text-warning`, `text-primary-foreground`). Opacity variants of these are fine (`border-primary-foreground/30`). Both light and dark themes must work.
7. Demo copy must not match the demo-smoke `BAD_TEXT` regex in `tests/demo-smoke.spec.ts` (no "not set up", "not configured", "not connected", "failed to", "could not be loaded", "unreachable", "No … yet", "None yet"). Error copy that only appears after a user error is allowed, but must still avoid those phrases.
8. New dependencies: only those listed in D1, D5 and D9. Pin with `^` to the version that `npm install` resolves, and commit `package-lock.json`. Stop and report if any of them needs a native module, a postinstall download, or a peer that cannot be met.

### 0.1 Environment

Same as `docs/RENCANA-CHERRYPICK.md` §0.1. System Node is 18.19 (too old). Use Node 22 from the scratchpad, and install it there first if `ls $NODE22/node` fails:

```bash
SP=/tmp/claude-1000/-media-idham-Data-Project-NQRust-LLMOps/e00fa67a-2d54-4bbb-8594-af6a98df45ad/scratchpad
ls $SP/node/node-v22.11.0-linux-x64/bin/node || (mkdir -p $SP/node && curl -fsSL https://nodejs.org/dist/v22.11.0/node-v22.11.0-linux-x64.tar.xz | tar -xJ -C $SP/node)
export PATH=$SP/node/node-v22.11.0-linux-x64/bin:$PATH && node -v   # v22.11.0
```
There is no `typecheck` script; use `npx tsc --noEmit`. Vitest needs `NODE_OPTIONS=--experimental-require-module`.

---

## 1. Current state (findings)

| Area | Today | File |
|---|---|---|
| Message content | `MessageContent = string \| ContentPart[]`, where the parts are `text` and `image_url`. `normalizeContent` **collapses any array without images into a string**, so a new part type would be dropped there. `validateContent` refuses any other part type with 400. `textOf` joins only the `text` parts. | `src/lib/chat-content.ts` |
| Image attachments | The browser shrinks each image to JPEG and POSTs it to `/api/chat-images`. The server sniffs the magic bytes and stores the file content-addressed at `$RANTAI_DATA_DIR/chat-images/<sha>`. The message keeps only `/api/chat-images/<sha>`, and the BFF swaps that for a data URL before the engine call. `persistableMessages` turns any stray data URL into `[image not saved]`. In demo, the upload route answers `demoWriteBlocked()`, so images do not work in demo. | `image-prep.ts`, `image-attach.tsx`, `api/chat-images/*`, `chat-image-store.ts` |
| Composer | There is one clip button, `aria-label="Attach images"`, with accept limited to png/jpeg/webp/gif. It is disabled with a tooltip when the model is known to be text-only. Paste and drop pick up only `image/*` files. PDFs are rejected with "… is not a PNG, JPEG, WebP or GIF image." | `image-attach.tsx`, `chat-area.tsx` |
| Chat API | `POST /api/chat` validates messages, then runs the demo branch (`demoChatReply(q)` or the compare sample), then resolves the engine and model, the image refs and the request body. It sends `max_tokens: body.max_tokens ?? CHAT_MAX_TOKENS (4096)`. It has no `guardApi`; `src/proxy.ts` gates every `/api/*` (cookie plus cross-origin write refusal). The body is capped at `CHAT_MAX_BODY_BYTES` (24 MB). | `src/app/api/chat/route.ts` |
| Conversations | Saved through `/api/conversations` → the TL conversations router, one JSON file per chat. In demo, POST answers `{ok:true}` and saves nothing, so chats live only in the browser. The session title is `textOf(first user msg)` or else `"Image"`. | `conversations/route.ts`, `use-chat-sessions.ts`, `lib/storage.ts` |
| Context length | `ServedModel` has no context size. vLLM `/v1/models` returns `max_model_len`, which is ignored today. The deployer's default `maxModelLen` is **4096** (`serve-gpu-deployer.ts`). Ollama's `/api/ps` is read for names, size and expiry only. | `src/lib/inference-engines.ts`, `src/lib/ollama.ts` |
| Markdown | Assistant replies render through `ChatMarkdown` (react-markdown 10, remark-gfm 4, remark-breaks 4). `unified` 11.0.5, `remark-parse` 11.0.0, `mdast-util-to-string` 4.0.0 and `@types/mdast` 4.0.4 are in `node_modules` as transitive dependencies. | `src/components/ui/chat-markdown.tsx` |
| Copy pattern | `CodeBlock`'s Copy button uses `copyText()`, shows "Copied" for 1500 ms and "Copy failed" for 2000 ms. A disabled button with a reason is wrapped in `<span title=…>` (`AttachButton`). There is no per-message action row today. | `chat-markdown.tsx`, `image-attach.tsx` |
| Downloads | The pattern is Blob → `URL.createObjectURL` → `<a download>` → revoke (`prompts-page.tsx` `exportJson`, `task-detail-drawer.tsx`). The CSP lacks `blob:` only in `img-src`/`media-src`, which does not affect downloads. | `next.config.ts` |
| Zip | `fflate` ^0.8.3 is a runtime dependency, used today only in tests and helpers. | `package.json` |
| Demo engines | `demoEngines()`: vLLM serves `base/ask/learn/practice`; Ollama serves `rantai-sealion-v3-ask:latest` (loaded) and `qwen2.5:3b-instruct`. There is no context size. | `src/lib/demo/stores.ts` |
| Tests | Vitest jsdom, `src/**/*.test.ts(x)`; a route test uses `// @vitest-environment node`. `chat-area.test.tsx` mocks the pickers, `use-engines` and the canvas part of `image-prep`, and stubs `fetch` by URL. Playwright `tests/*.spec.ts` with the demo-detection skip and the `watch(page)` helper (`tests/cherrypick-demo.spec.ts`). Test helper modules live next to the code (`src/lib/asr-eval-test-helpers.ts` builds zips with fflate). | `vitest.config.ts` |
| Vercel | The Hobby request body limit is **4.5 MB** per function call. `check:vercel` refuses `maxDuration > 300` and the edge runtime. | `scripts/check-vercel-limits.mjs` |

---

## 2. Decisions

| # | Decision | Why |
|---|---|---|
| D1 | **PDF text extraction uses `unpdf` (MIT, latest 3.1.0).** It ships a serverless build of pdfjs and has no native dependencies; its peers `pdfjs-dist` and `@napi-rs/canvas` are optional and are **not** installed. It is called with `isEvalSupported: false`, `disableFontFace: true` and `useSystemFonts: false`. | It is pure JS and runs the same on arm64 Docker (Alpine, Node 22) and on Vercel. pdfjs is the most robust free PDF text reader. `isEvalSupported: false` closes the pdfjs font-eval path (CVE-2024-4367) even though we only read text. `pdf-parse` is unmaintained and has a debug-mode file read at import; `pdfjs-dist` used directly needs worker setup that unpdf already handles. |
| D2 | **DOCX text extraction is in-house on fflate (no new dependency)**, in `src/lib/docx-text.ts`. It stream-unzips **only** `word/document.xml`, with a hard 50 MB output cap (abort past that), then turns the OOXML into Markdown-ish text: headings become `#`, list paragraphs become `- `, tables become Markdown tables, and it reads `w:t`, `w:tab` and `w:br`. It skips `w:delText` and `w:instrText`. | mammoth (BSD-2) pulls in jszip, xmldom and bluebird-era dependencies, and decompresses whole entries with no output cap, so a zip bomb could exhaust memory. Our needs are text only, and fflate is already a runtime dependency. Keeping tables as Markdown tables helps the model and fits the xlsx export. Headers, footers, footnotes, comments and text boxes outside the body are out of scope (documented). |
| D3 | **Accepted types: `.pdf`, `.docx`, `.txt`, `.md` (and `.markdown`).** The kind is decided by **content sniffing**, never by the declared MIME. PDF: `%PDF-` within the first 1024 bytes. DOCX: ZIP magic, plus `[Content_Types].xml` declaring `wordprocessingml.document.main+xml`, plus a `word/document.xml` entry. Text: the extension is `.txt`/`.md`/`.markdown`, the bytes decode as UTF-8 with `fatal: true`, and there are no NUL bytes. Refused with a specific message: `.doc` (OLE `D0 CF 11 E0`), `.docm` (macro-enabled content type), and anything else. | Covers the brief. Sniffing stops a renamed binary. Nothing is ever executed: no macros, no embedded objects, no scripts (pdfjs runs with eval off and only `getTextContent` is called). |
| D4 | **Nothing is written to disk.** `POST /api/chat-documents` extracts the text in memory and returns it as JSON. The conversation stores the **extracted text** (capped) inside a new content part `{type:"document", document:{…}}`; the original file is never stored. | There is no file store, so there is no prune job, no path traversal surface and no file-serving route. The demo works with the same code: it writes nothing, so it does **not** call `demoWriteBlocked`, and documents are fully tryable on Vercel. The stored text is what the model saw, so a reloaded chat stays truthful. |
| D5 | **Limits** (env-tunable on the server; the client reads the same defaults from shared pure code, the same pattern as `chatLimits`): file ≤ **10 MB** (`CHAT_MAX_DOC_BYTES`), and ≤ **4 MB in demo** because of Vercel's 4.5 MB body limit (the env can only lower it); ≤ **3 documents per message** (`CHAT_MAX_DOCS_PER_MESSAGE`); PDF pages read ≤ **300** (`CHAT_MAX_DOC_PAGES`); text kept per document ≤ **60,000 characters** (`CHAT_MAX_DOC_CHARS`); extraction timeout **20 s** (`CHAT_DOC_TIMEOUT_MS`); at most **2 extractions at once** per server process (a queue, not a refusal). Route `maxDuration = 60`. | 60k characters is about 15k tokens: enough for a report, and small in the conversation JSON (3 × 60 KB per message). The page cap and timeout bound CPU on the GB10 box (arm64, which also serves models). The concurrency cap keeps the Node process responsive. |
| D6 | **Fitting the model's context happens in the browser at send time.** `ServedModel` gains `contextLength?: number`: vLLM and SGLang from `/v1/models` `max_model_len`; Peregrine from `max_model_len` if present; Ollama from `/api/ps` `context_length` for models in memory. When unknown, assume **4096 tokens** (the Ollama default and our deployer default). Budget: `reserve = clamp(floor(ctx/4), 512, 4096)` output tokens; `docTokens = ctx − reserve − 256 − estTokens(non-document text of the whole request)`; characters = `docTokens × charsPerToken`, where `charsPerToken` is **3**, or **1.5** when more than 30% of the document is CJK/Thai/Hangul script; the floor is 1,000 characters. The newest message's documents are filled first, then older ones newest-first; a document with no budget left is replaced by a one-line omission note. When any document is in the request, the client sends `max_tokens = reserve`. | Ollama silently cuts an overlong prompt from the front, and vLLM answers 400 when prompt plus `max_tokens` exceeds `max_model_len`. Both are worse than an honest cut with a visible note. The estimate is deliberately conservative and is **never displayed as a token count**; the UI talks only about characters, which are measured exactly. |
| D7 | **The engine sees plain text.** In `/api/chat`, after validation, every `document` part becomes a text block, inserted **before** the user's own text: `[Document: report.pdf (PDF, 12 pages)]\n<text>\n[End of document: report.pdf]`. A cut adds `[Only the first 7,700 of 85,312 characters of this document are included.]`. Then `normalizeContent` collapses a message without images into a single string. | No engine change for Ollama, vLLM, SGLang or Peregrine: string content is what every engine accepts today. The block markers let the model tell the document apart from the question. |
| D8 | **UI.** A **separate** button `Attach documents` (FileText icon) sits next to the image button. It stays enabled for text-only models, because documents are text. Drop and paste route images to the image flow and other files to the document flow. While a file is being read, the composer shows a chip with a spinner. After sending, the message shows a **document chip**: name, `PDF · 12 pages · 30,512 characters`, and a warning line when only part was sent. Clicking the chip opens a dialog with the extracted text. | Keeps the image flow and its tests untouched. The chip and dialog let the user see exactly what the model got, which is the honest way to show extraction quality, e.g. a scanned PDF with no text. |
| D9 | **Export runs client-side only.** Word uses **`docx`** (MIT, 9.17.0; dependencies `fflate`, which we already have, and `nanoid`), loaded with a dynamic `import("docx")` on click. Excel uses an **in-house minimal SpreadsheetML writer on fflate** (`export-xlsx.ts`, about 150 lines). Markdown is parsed with **`unified` + `remark-parse` + `remark-gfm` + `remark-breaks`** (already installed as transitive dependencies; add `unified` and `remark-parse` as direct dependencies at the installed versions). | No server writes, and it works in demo and offline. `docx` handles Word numbering, styles and tables, the places where hand-written WordprocessingML most often triggers Word's "unreadable content" repair. For xlsx: SheetJS on npm is stuck at 0.18.5 with known CVEs (newer versions are only on its own CDN, which is bad for `npm ci`); exceljs is heavy (jszip, archiver, unzipper, about 21 MB unpacked); `write-excel-file` 4.x drags in `archiver-node`. A write-only xlsx with text and number cells is small and fully testable. The parser is the one react-markdown uses, so the export matches the screen. |
| D10 | **Export scope.** Per assistant message, an action row with `Copy`, `Word` and `Excel`. `Excel` is disabled with the reason **No table in this reply** when the reply has no GFM table. Chat header: **Export chat** downloads the whole conversation as .docx. There is **no** whole-chat .xlsx. Actions are hidden on the reply that is still streaming. | Covers the brief with the smallest UI. Whole-chat xlsx would need cross-message sheet naming rules, and nobody asked for it. |
| D11 | **Compare tab: no attachments and no export** in this plan (listed as follow-ups). | Compare multiplies document tokens by 2–3 models on one GPU, and its prompt box is a deliberate text-only design (CHERRYPICK §4.4). Keep the scope tight. |
| D12 | **Security.** `guardApi` on the new route; content-length pre-check (413) before buffering; sniffing (D3); no execution (D1–D3); the docx bomb cap (D2); a pdfjs timeout (D5); a sanitised display name (basename, control characters and `/ \` removed, max 120 characters, fallback `document`), which is never used as a path; extracted text is normalised (NFC, `\r\n` → `\n`, C0 controls except `\n\t` removed, 3+ blank lines collapsed). `validateContent` checks document parts for shape and caps. Exported files: every string goes through an XML escaper that also **removes characters that are invalid in XML 1.0**; xlsx cells are written as inline strings or numbers only, **never `<f>` formulas**, so `=cmd…` in a model reply stays text. Hyperlinks in .docx only for `http:`, `https:` and `mailto:`. Images in replies become the text `Image: alt (url)` and are never fetched. | Defence in depth with the same posture as images. A document's text may contain prompt-injection text; it is the user's own file sent to the user's own model, and there are no tools, so the impact is limited to the answer (see Risks). |
| D13 | **Demo.** `/api/chat-documents` extracts for real (in memory) in demo. The demo chat reply acknowledges the attached documents and quotes the first 200 characters of the first one, so the extraction is visible without a model. `demoEngines()` gains `contextLength` (vLLM models 8192, Ollama loaded 4096), so the truncation note can be seen in demo. | The brief says "demo on Vercel should still allow trying it". |
| D14 | **Session title:** with no text, the first document's name gives `Document: report.pdf`; then images give `Image`, as today. | Avoids "Image" for a chat that started from a PDF. |
| D15 | **Downloads** use a shared `downloadBlob(blob, filename)` helper, revoking the URL on the next tick. File names: `reply-YYYYMMDD-HHmm.docx`, `tables-YYYYMMDD-HHmm.xlsx`, `chat-<slug of title, max 40>-YYYYMMDD-HHmm.docx` (slug `[a-z0-9-]`, fallback `chat`), in local time. | Safe names on every OS. One helper instead of a fourth copy of the pattern. |
| D16 | **No change to Compare's `streamChat`, the gateway (`/v1` API keys) or `vlm-schema`.** The `document` part type exists only between the Playground and `/api/chat`. | Scope. External API clients never see the new part type. |

---

## 3. Feature A: document attachments in Playground Chat (commit 1)

### 3.1 Dependencies

```bash
npm install unpdf@^3.1.0
npm ls pdfjs-dist @napi-rs/canvas   # must be empty: we rely on unpdf's bundled build
```
Commit `package.json` and `package-lock.json`. Check the installed `node_modules/unpdf/dist/pdfjs.mjs` header for the bundled pdfjs version and confirm it is ≥ 4.2.67. Note the version in the log.

### 3.2 Shared pure rules: `src/lib/chat-content.ts` (modify) and `src/lib/chat-documents.ts` (new)

**In `chat-content.ts`:**
```ts
export type DocumentKind = "pdf" | "docx" | "text";
export type ChatDocument = {
  name: string;              // sanitised display name, never a path
  kind: DocumentKind;
  pages: number | null;      // PDF: pages in the file; else null
  pagesRead: number | null;  // PDF: pages read (≤ maxDocPages); else null
  totalChars: number;        // characters extracted from what was read, before the storage cap
  text: string;              // stored text, ≤ maxDocChars
  sentChars?: number;        // set by the browser at send: characters of `text` sent with this message
};
export type DocumentPart = { type: "document"; document: ChatDocument };
export type ContentPart = TextPart | ImagePart | DocumentPart;
```
- `documentsOf(c)` / `hasDocuments(c)` alongside `imagesOf` / `hasImages`.
- `textOf`: unchanged (already filters `type === "text"`; document text is **not** included, so titles and search stay clean).
- `normalizeContent`: an array stays an array if it has images **or** documents.
- `mapImageUrls`: leave non-image parts untouched (already true; add a test).
- `validateContent`: accept `type: "document"`. Check `name` (string, 1–120 characters), `kind` (one of three), `text` (string, `length ≤ docLimits().maxDocChars`, otherwise **413**), `totalChars` (integer ≥ `text.length`), `pages` and `pagesRead` (null or non-negative integers), and `sentChars` (absent, or an integer from 0 to `text.length`). Count documents per message against `maxDocsPerMessage` (400 `at most 3 documents per message`).

**New `src/lib/chat-documents.ts`** (pure, safe for client and server; no Node imports):
```ts
export type DocLimits = { maxDocBytes: number; maxDocsPerMessage: number; maxDocPages: number; maxDocChars: number; timeoutMs: number };
export function docLimits(env = process.env): DocLimits;
// demo (NEXT_PUBLIC_DEMO_MODE === "true"): maxDocBytes = min(env or 10 MB, 4 MB)
export const DOC_EXTENSIONS = [".pdf", ".docx", ".txt", ".md", ".markdown"] as const;
export const DOC_ACCEPT = ".pdf,.docx,.txt,.md,.markdown,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown";
export function sanitizeDocName(raw: string): string;            // D12
export function normalizeExtractedText(s: string): string;       // D12
export function kindLabel(k: DocumentKind): "PDF" | "DOCX" | "Text"; // .md shows "Text"
export function docMeta(d: ChatDocument): string;                // "PDF · 12 pages · 30,512 characters" (en-US grouping; "1 page"; no pages for docx/text)
export function docSentNote(d: ChatDocument): string | null;     // see 3.8 (exact copy)
/** Server: document parts → one text block each, placed before the message's own text (D7). */
export function flattenDocuments(c: MessageContent): MessageContent;
export function documentBlock(d: ChatDocument): string;          // uses d.text.slice(0, d.sentChars ?? d.text.length)
```
`documentBlock` output (exact format):
```
[Document: {name} ({PDF, 12 pages | DOCX | Text})]
{text, cut to sentChars}
[End of document: {name}]
```
followed by one more line when `sent < totalChars` **or** `pagesRead < pages`:
`[Only the first {sent} of {totalChars} characters of this document are included.]` and/or `[Only the first {pagesRead} of {pages} pages were read.]` (numbers `toLocaleString("en-US")`). `flattenDocuments` keeps image parts in place. Document blocks are joined by `\n\n`, then the user's text is appended after `\n\n`.

### 3.3 Server extraction

**`src/lib/docx-text.ts`** (new, server-only, used by `document-extract.ts`; pure except fflate):
```ts
export class DocxError extends Error { constructor(msg: string, readonly code: "not-docx" | "macro" | "too-big" | "damaged") }
/** Lists entries without inflating (fflate `unzipSync` with a filter that returns false and records names). */
export function docxEntries(bytes: Uint8Array): string[];
export function isWordprocessingDocx(bytes: Uint8Array): "docx" | "docm" | null; // reads [Content_Types].xml (small, capped at 1 MB)
/** Streams word/document.xml through fflate `Unzip` + `UnzipInflate`; throws DocxError("too-big") past 50 MB of output. */
export function readDocumentXml(bytes: Uint8Array, maxOut = 50 * 1024 * 1024): string;
/** OOXML body → Markdown-ish text. */
export function ooxmlToText(xml: string): string;
```
`ooxmlToText`: a regex tokenizer over `<(/?)(w:[A-Za-z]+)\b([^>]*?)(/?)>` plus the text between tags. State:
- `w:p` starts a paragraph and `</w:p>` ends it with `\n`.
- `w:pStyle w:val="Heading1".."Heading6"` gives a `#`…`######` prefix, and `Title` gives `#`.
- `w:numPr` inside `w:pPr` gives a `- ` prefix (nesting is not attempted; flat lists are fine).
- Text is collected inside `w:t` only; `w:tab` gives `\t`; `w:br` and `w:cr` give `\n`.
- `w:delText` and `w:instrText` content is ignored.
- `w:tbl` / `w:tr` / `w:tc` collect cell texts (paragraphs inside a cell are joined with a space) and emit `| a | b |` rows, with `| --- | --- |` after the first row. Nested tables are flattened into the cell text.
- XML entities are decoded (`&amp; &lt; &gt; &quot; &apos; &#n; &#xh;`).
- The result goes through `normalizeExtractedText`.

**`src/lib/document-extract.ts`** (new, server-only):
```ts
export class DocumentError extends Error { constructor(message: string, readonly status: 400 | 413 | 415 | 422) }
export type Extracted = Omit<ChatDocument, "sentChars">;
export function sniffDocument(bytes: Uint8Array, fileName: string): DocumentKind; // throws DocumentError (415 or the .doc/.docm messages)
export async function extractDocument(bytes: Uint8Array, fileName: string, limits = docLimits()): Promise<Extracted>;
```
- Sniff (D3). OLE header → 415 with the `.doc` message. `docm` → 415 with the macro message. A `.pdf` or `.docx` name whose bytes are neither → 415 with the generic message.
- PDF: `const { getDocumentProxy } = await import("unpdf")`, then `getDocumentProxy(bytes, { isEvalSupported: false, disableFontFace: true, useSystemFonts: false })`. Loop `i = 1..min(numPages, maxDocPages)`: `page.getTextContent()`, join `item.str` with `item.hasEOL ? "\n" : ""` (insert a space between items on the same line when neither side has whitespace), prefix each page with `[Page i]\n`, and call `page.cleanup()`. Stop reading pages once the collected characters exceed `maxDocChars × 4`, but report `pagesRead` truthfully. Always call `pdf.destroy()` in `finally`. A pdfjs `PasswordException` (`err.name === "PasswordException"`) → 422 with the password message. Anything else → 422 with the damaged message.
- DOCX: `readDocumentXml` then `ooxmlToText`; `DocxError("too-big")` → 413 with the too-large-inside message; other errors → 422 damaged.
- Text: `new TextDecoder("utf-8", { fatal: true })`, strip the BOM, refuse NUL bytes (415, not UTF-8 message).
- After extraction: `totalChars = text.length`; if 0 (only whitespace or page markers) → 422 with the no-text message. Store `text.slice(0, maxDocChars)` (cut at the last whitespace within the final 200 characters so no word is split).
- The whole thing runs under `withTimeout(limits.timeoutMs)` (`Promise.race`; on timeout → 422 with the timeout message; the PDF is destroyed in `finally`), and through a module-level semaphore of 2 (`acquire()`/`release()`, FIFO).

**Exact server error copy:**

| Case | Status | Message |
|---|---|---|
| Unknown or unsupported type | 415 | `This file type is not supported. Attach a PDF, Word (.docx), .txt or .md file.` |
| `.doc` | 415 | `Old Word files (.doc) are not supported. Save it as .docx or PDF and attach it again.` |
| `.docm` | 415 | `Macro-enabled Word files (.docm) are not accepted. Save it as .docx and attach it again.` |
| Text not UTF-8 | 415 | `This text file is not UTF-8. Save it as UTF-8 and attach it again.` |
| Larger than the limit | 413 | `This file is larger than {N} MB.` |
| DOCX inflates past 50 MB | 413 | `This Word file is too large once unpacked.` |
| Password | 422 | `This PDF is password-protected. Remove the password and attach it again.` |
| No text | 422 | `No text was found in this file. Scanned PDFs need OCR, which is not supported here.` |
| Timeout | 422 | `Reading this file took too long. Try a smaller file.` |
| Damaged | 422 | `This file could not be read. It may be damaged.` |
| Missing field | 400 | `multipart field \`file\` is required` |

### 3.4 New route `POST /api/chat-documents` (`src/app/api/chat-documents/route.ts`)

```ts
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function POST(req: NextRequest) {
  const denied = await guardApi(req); if (denied) return denied;
  const lim = docLimits();
  if (Number(req.headers.get("content-length") ?? 0) > lim.maxDocBytes + 64 * 1024) → 413 (size message)
  multipart only (`file` field, a File); else 400
  if (file.size > lim.maxDocBytes) → 413
  const bytes = new Uint8Array(await file.arrayBuffer());
  try { const document = await extractDocument(bytes, file.name, lim); return Response.json({ document }); }
  catch (e) { DocumentError → { error } with its status; else console.error("[chat-documents]", e) and 500 "Could not read the file" }
}
```
- Response 200: `{ document: { name, kind, pages, pagesRead, totalChars, text } }`, with `Cache-Control: no-store`.
- No `DEMO_MODE` branch: it writes nothing, so the demo behaves the same (D4, D13).
- No GET route: nothing is stored, so there is nothing to serve.

### 3.5 `/api/chat` changes (`src/app/api/chat/route.ts`)

1. `validateMessages` already covers the new parts (3.2).
2. Demo branch: `const docs = documentsOf(lastUser?.content)`, then `demoChatReply(q, docs)` (3.9). The compare branch is unchanged.
3. Real path, right after validation, before `withImages`: `const flat = messages.map((m) => ({ ...m, content: flattenDocuments(m.content) }))`. Use `flat` everywhere below where `messages` is used for the engine (`withImages` check, `resolveImageRefs` loop, request body).
4. Nothing else changes (max_tokens still comes from the body; the client sends it when documents are present, D6).

### 3.6 Context length in engine info

- `src/lib/inference-engines.ts`: `ServedModel` gets `contextLength?: number` (doc: "Max context in tokens when the engine reports it (vLLM/SGLang `max_model_len`, Ollama `/api/ps` `context_length` for models in memory). Absent = unknown."). In `listOpenAIModels`, read `m.max_model_len` (a positive integer), also from `m.meta?.n_ctx` and `m.meta?.n_ctx_train` for llama.cpp-style servers such as Peregrine. In `ollamaInfo`, call `listLoadedOllamaModels()` once (instead of `loadedOllamaModel()`; `loaded` = `[0]?.name ?? null` as before) and set `contextLength` on the matching models (`:latest`-insensitive).
- `src/lib/ollama.ts`: `LoadedOllamaModel` gets `contextLength: number | null` from `context_length`.
- Update existing tests that snapshot `EngineInfo` (`grep -rn "loadedOllamaModel\|listOpenAIModels" src --include=*.test.ts`).
- `src/lib/demo/stores.ts`: the vLLM served models get `contextLength: 8192`; the Ollama `rantai-sealion-v3-ask:latest` gets `contextLength: 4096`.

### 3.7 Browser side

**`src/modules/playground/lib/document-prep.ts`** (new):
```ts
export const ASSUMED_CONTEXT_TOKENS = 4096;
export function documentAttachError(file: { name: string; size: number }, count: number): string | null;
//   extension not in DOC_EXTENSIONS → exact 415 generic message; ".doc" → the .doc message
//   count >= maxDocsPerMessage → "You can attach at most 3 documents per message."
//   size > maxDocBytes → "{name} is larger than {N} MB."
export function charsPerToken(text: string): number;           // 1.5 if > 30% CJK/Thai/Hangul, else 3
export function estTokens(text: string): number;               // ceil(text.length / charsPerToken(text))
export function outputReserve(ctx: number): number;           // clamp(floor(ctx/4), 512, 4096)
/** Fit documents into the context (D6). Returns the request messages (with sentChars set on every document
 *  part, or the part replaced by a text note when nothing fits) and the sentChars of the LAST message's documents. */
export function fitDocuments(messages: ChatMessage[], contextTokens: number | undefined): {
  messages: ChatMessage[]; lastSent: number[]; maxTokens: number | null; // null when no document in the request
};
export async function extractChatDocument(file: File, signal?: AbortSignal): Promise<ChatDocument>; // POST multipart → document | throws Error(json.error || `Upload failed (${status})`)
```
Omission note for an older document with no budget left (a text part): `[Earlier document omitted to fit the model's context: {name}]`.

**`src/modules/playground/lib/image-prep.ts`**: `buildUserContent(text, refs, docs: ChatDocument[] = [])`: with no refs and no docs it returns the string (unchanged); otherwise the parts are `document…, text, image_url…`. `persistableMessages`: unchanged (documents are kept as they are).

**`src/modules/playground/lib/storage.ts`**: `sessionTitle(content)` = text, else `Document: {first doc name}` (cut to 48), else `"Image"`.

**`src/modules/playground/components/document-attach.tsx`** (new, `"use client"`):
- `useDocumentAttachments({ disabled, onError })` → `{ items, addFiles, remove, clear, reading, docs }`. Items: `{ id, name, status: "reading" | "ready", doc?: ChatDocument, ctrl: AbortController }`. Files are processed sequentially, with the same `countRef` guard as images. `remove` aborts a running read. A failure removes the item and calls `onError(message)`.
- `DocumentButton({ onFiles, disabled })`: a hidden `<input type="file" multiple accept={DOC_ACCEPT} data-testid="document-file-input">` and a ghost icon button with **exact** `aria-label="Attach documents"` and **exact** `title="Attach a PDF, Word (.docx), .txt or .md file"`. While streaming, the title becomes `Wait for the reply to finish`.
- `PendingDocuments({ items, onRemove })`: `<ul aria-label="Attached documents">`; each chip is `rounded-lg border border-border bg-surface-2 px-2 py-1 text-[12px]` with a FileText icon, the name (truncate, max-w-48) and, while reading, `Loader2` + **exact** `Reading…`; when ready, `docMeta(doc)`. The remove button has `aria-label={`Remove ${name}`}`.

**`src/modules/playground/components/document-chip.tsx`** (new): `DocumentChip({ doc, tone: "user" | "assistant" })`. A `<button type="button" aria-label={`Show text of ${name}`}>` with a FileText icon, the name (semibold, truncate), and `docMeta` on a second line (`text-[11px] opacity-80`). The user tone uses `border border-primary-foreground/30 bg-primary-foreground/10 text-primary-foreground`. If `docSentNote(doc)` is set, a third line `text-[11px]` with a TriangleAlert icon shows the note (user tone keeps the foreground colour; assistant tone uses `text-warning`). Click opens a `Dialog` titled with the name. The body is a `DialogDescription` with `docMeta` plus the note, then `<pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap rounded-md bg-surface-2 p-3 text-[12.5px] text-ink">{doc.text}</pre>`, and the footer note **exact** `This is the text extracted from the file. Layout, images and scanned pages are not included.`

**`message-content-view.tsx`**: compute `docs = documentsOf(content)`. Render `docs` as a `flex flex-wrap gap-2` row of `DocumentChip` **above** the text (with `mb-2` when text follows). The tone comes from a new prop `tone?: "user" | "assistant"` (default `"assistant"`). The rest is unchanged. A text-only message renders exactly as before.

**`chat-area.tsx`**:
- `const docsAttach = useDocumentAttachments({ disabled: isStreaming, onError: setError })`.
- Composer: `PendingDocuments` above `AttachmentThumbs`; `DocumentButton` right after `AttachButton`.
- `onDrop` / `onPaste` of the composer: a wrapper splits the files: `image/*` go to `attach` (unchanged), everything else goes to `docsAttach.addFiles`. Plain-text paste with no files still reaches the textarea.
- `send()`:
  - The guard becomes "text or image refs or ready docs"; block while `attach.uploading || docsAttach.reading`.
  - `const userContent = buildUserContent(text, attach.refs, docsAttach.docs)`.
  - Find `ctx` = the selected model's `contextLength` from `liveEngines` (helper `contextOf(engines, engineId, model)` next to `visionOf`, `:latest`-insensitive).
  - `const fit = fitDocuments([...messages, { role: "user", content: userContent }], ctx)`.
  - Write `fit.lastSent` back into the **stored** user message's document parts (`sentChars`) before `setMessages`.
  - Request body: `messages: capHistoryImages(fit.messages)`, plus `...(fit.maxTokens ? { max_tokens: fit.maxTokens } : {})`.
  - Then `docsAttach.clear()`.
- The Send button is enabled when `docsAttach.docs.length > 0`, and disabled while `docsAttach.reading`.
- Pass `tone={m.role}` to `MessageContentView` (system messages count as assistant).

### 3.8 UX copy (exact)

- Chip meta: `PDF · 12 pages · 30,512 characters`, `PDF · 1 page · 812 characters`, `DOCX · 4,210 characters`, `Text · 950 characters`.
- `docSentNote`, in priority order (one line, all numbers en-US):
  1. `sentChars` set and `< totalChars`: `Sent to the model: the first {sentChars} of {totalChars} characters.`
  2. `pagesRead < pages`: `Only the first {pagesRead} of {pages} pages were read.`
  3. `text.length < totalChars` (and `sentChars` unset): `Kept: the first {text.length} of {totalChars} characters.`
  4. Otherwise null.
- Client errors: `You can attach at most 3 documents per message.`, `{name} is larger than {N} MB.`, plus the server messages (3.3) shown in the existing composer error box.
- Composer while reading: `Reading…`.
- Dialog footer: as in 3.7.

### 3.9 Demo reply (`src/lib/demo/chat.ts`)

`demoChatReply(question: string, docs: ChatDocument[] = [])`. When `docs.length > 0`, insert after the "This is **demo mode**…" line:
```
You attached **{name1}**{, **{name2}**…} ({docMeta(first)}). Its text was extracted for this chat only and nothing was stored. On a real install your model answers from it.

> {first 200 characters of docs[0].text, newlines → spaces, trimmed}
```
The rest of the reply (table, code, list, link) is unchanged, so B can export a table in demo. The copy must not match `FORBIDDEN` (`src/lib/demo/fixtures.test.ts`) or `BAD_TEXT`.

### 3.10 Env documentation

Add a commented block to `.env.example` (next to any chat or inference settings; create the section if missing):
```
# Playground document attachments (PDF, .docx, .txt, .md). Text only; files are never stored.
# CHAT_MAX_DOC_BYTES=10485760        # per file (the demo build caps this at 4 MB)
# CHAT_MAX_DOCS_PER_MESSAGE=3
# CHAT_MAX_DOC_PAGES=300             # PDF pages read
# CHAT_MAX_DOC_CHARS=60000           # text kept per document
# CHAT_DOC_TIMEOUT_MS=20000
```

### 3.11 Bundling check (do this before writing UI)

After 3.3 and 3.4, run `npm run build` (Turbopack) **and** `DOCKER_BUILD=1 npm run build` (webpack, standalone). Then `node .next/standalone/server.js` with a temp `RANTAI_DATA_DIR` and `curl -F file=@<a small pdf> localhost:3000/api/chat-documents` (with `APP_PASSWORD=` unset so auth is off in dev, or log in). If either build fails on unpdf, or the standalone run fails to import it, add `serverExternalPackages: ["unpdf"]` to `next.config.ts` (read the doc first). Confirm `.next/standalone/node_modules/unpdf/dist/pdfjs.mjs` exists, and log the outcome.

### 3.12 Unit tests (vitest)

New helper `src/lib/doc-test-helpers.ts` (pattern: `asr-eval-test-helpers.ts`), also imported by the Playwright spec:
- `makePdf(pages: string[], opts?: { noText?: boolean }): Uint8Array`: a minimal valid PDF (Catalog, Pages, one Page per entry with Helvetica `BT /F1 12 Tf 72 720 Td (text) Tj ET`, correct xref offsets). `noText` gives pages with no content stream.
- `makeDocx(bodyXml: string, opts?: { contentType?: string }): Uint8Array` via `zipSync` (`[Content_Types].xml`, `_rels/.rels`, `word/document.xml`).
- `DOCX_SAMPLE_BODY`: Heading1 "Quarterly report", a paragraph, two list items, a 2×3 table (Name/Score; Ana/91; Budi/87), a `w:del` with `w:delText` "REMOVED", and an `w:instrText` "HYPERLINK".

`src/lib/docx-text.test.ts`:
1. `ooxmlToText(DOCX_SAMPLE_BODY)` has `# Quarterly report`, `- ` list lines, `| Name | Score |`, `| --- | --- |`, `| Ana | 91 |`; it contains neither `REMOVED` nor `HYPERLINK`.
2. Entities are decoded (`&amp;` becomes `&`); `w:tab` becomes `\t`; `w:br` becomes a newline.
3. `isWordprocessingDocx`: docx gives `"docx"`; the macro content type gives `"docm"`; an xlsx-like zip without `word/document.xml` gives null.
4. Bomb: a zip whose `word/document.xml` inflates to more than `maxOut` (use `maxOut = 1024` in the test with 10 KB of text) throws `DocxError` with code `too-big`.

`src/lib/document-extract.test.ts` (`// @vitest-environment node`):
5. PDF of two pages gives `kind "pdf"`, `pages 2`, `pagesRead 2`, text containing `[Page 1]`, both page texts, and `totalChars === text.length`.
6. `CHAT_MAX_DOC_PAGES=1` gives `pagesRead 1`, `pages 2`.
7. `CHAT_MAX_DOC_CHARS=50` with a long text gives `text.length ≤ 50`, `totalChars > 50`, and no split word at the end.
8. `noText` PDF gives 422 with the exact no-text message.
9. `vi.mock("unpdf")` with `getDocumentProxy` rejecting `{ name: "PasswordException" }` gives 422 with the password message; `destroy` is called on success (spy).
10. Sniffing: MZ bytes named `a.pdf` → 415 generic; OLE header named `a.doc` → the `.doc` message; `.docm` → the macro message; `a.md` with NUL bytes → 415; `a.txt` in Latin-1 (invalid UTF-8) → the UTF-8 message; `a.txt` UTF-8 with a BOM → the BOM is stripped.
11. Timeout: `CHAT_DOC_TIMEOUT_MS=10` with `getDocumentProxy` mocked to never resolve gives 422 with the timeout message.
12. Concurrency: 3 extractions with a mocked slow PDF; at most 2 run at once (counter in the mock).

`src/app/api/chat-documents/route.test.ts` (`// @vitest-environment node`; pattern: `chat-images/route.test.ts`):
13. A multipart PDF gives 200 `{document}` with the right shape and no `sentChars`; no file appears under `RANTAI_DATA_DIR` (the dir stays empty).
14. Missing `file` → 400; JSON body → 400; content-length over the limit → 413; `file.size` over the limit → 413.
15. `vi.hoisted` demo env (`NEXT_PUBLIC_DEMO_MODE=true`): a 5 MB file → 413 `larger than 4 MB`; a small PDF → 200 (the demo extracts too).

`src/lib/chat-content.test.ts` (extend):
16. `validateContent` accepts a well-formed document part and refuses: a missing `text`, `name` over 120 characters, `text` over `maxDocChars` (413), `sentChars > text.length`, an unknown `kind`, and 4 documents in one message (400).
17. `normalizeContent` keeps an array with only a document part plus text (no images).
18. `textOf` of `[document, text "q"]` is `"q"`.

`src/lib/chat-documents.test.ts` (new):
19. `sanitizeDocName("../../etc/pa\u0000ss.pdf")` gives `pass.pdf`; an empty name gives `document`; a 300-character name is cut to 120.
20. `normalizeExtractedText` collapses `\r\n`, strips `\u0007`, and collapses 4 blank lines to 1.
21. `docMeta` gives the exact strings in 3.8 (including `1 page`).
22. `docSentNote` follows the priority order in 3.8.
23. `flattenDocuments([doc(sentChars 10), text "Q"])` gives a **string** that starts with `[Document: a.pdf (PDF, 2 pages)]`, contains exactly the first 10 characters, contains `[Only the first 10 of` and ends with `\n\nQ`. With an image part it stays an array: text block, then the image part.

`src/modules/playground/lib/document-prep.test.ts`:
24. `documentAttachError`: `.exe` → generic; `.doc` → `.doc` message; 4th file → count message; too large → size message.
25. `charsPerToken("こんにちは".repeat(100))` is 1.5; English text gives 3.
26. `fitDocuments` with `ctx 8192` and one 60k document: `sentChars < 60000`; `maxTokens === 2048`; total estimated tokens ≤ `8192 − 2048 − 256`. With `ctx undefined`, `ASSUMED_CONTEXT_TOKENS` is used (smaller sent). With two messages each carrying a document, the newest is filled first and the older one becomes the omission note when the budget runs out. With no documents, `maxTokens === null` and the messages are returned unchanged (same reference).
27. `buildUserContent("q", [], [doc])` gives `[document, text]`; `buildUserContent("q", [], [])` gives `"q"`.

`src/modules/playground/lib/storage.test.ts` (extend):
28. `sessionTitle([document "r.pdf"])` gives `Document: r.pdf`.

`src/modules/playground/components/chat-area.test.tsx` (extend; mock `extractChatDocument` the way `uploadChatImage` is mocked):
29. Picking a `.pdf` via `document-file-input` shows `Reading…` and then the meta chip. Send posts `/api/chat` where the last user message has `content[0].type === "document"` with `sentChars` set, and the body has `max_tokens`.
30. A text-only model (`qwen2.5:0.5b`, `vision:false`): `Attach images` is disabled, `Attach documents` is enabled.
31. Dropping a PDF and a PNG together sends the PDF to the document flow and the PNG to the image flow.
32. A rendered user message with a document shows the chip, and clicking it opens the dialog with the text and the exact footer.
33. An extraction error (mock rejects with `This PDF is password-protected…`) shows it in the error box, and no chip remains.

`src/lib/demo/chat.test.ts` (extend):
34. `demoChatReply("q", [doc])` contains `You attached **a.pdf**` and a `> ` quote of the first 200 characters, and does not match `FORBIDDEN`.

`src/app/api/chat/route.test.ts` (extend):
35. A request with a document part reaches the engine (stubbed fetch) with `messages[i].content` as a **string** starting `[Document:`. With a document plus an image, the content is an array whose first part is the text block.
36. `src/app/api/chat/route.demo.test.ts`: a document in the last user message gives a stream containing `You attached`.

Engine info tests (extend whichever exists for `inference-engines` / `ollama`):
37. `/v1/models` with `max_model_len: 32768` gives `contextLength 32768`; without it, there is no field. `/api/ps` `context_length: 8192` is mapped onto the matching Ollama model.

### 3.13 Acceptance criteria (A)

- A1: PDF, .docx, .txt and .md attach from the button, drag-and-drop and paste. Other types are refused with the exact messages. Nothing is written to disk on the server, in either the real or the demo build.
- A2: The chip shows the name and meta; the dialog shows the extracted text. When anything was cut (pages, kept characters, or characters sent), a visible note says so in numbers of pages or characters, never tokens.
- A3: The model receives the document as plain text before the question, on Ollama, vLLM, SGLang and Peregrine, with no engine change. A reloaded chat shows the same chips and text (real build).
- A4: Requests with documents never exceed the known context: no vLLM "maximum context length" 400 and no silent Ollama cut for the box's models (BX1, BX10).
- A5: The image flow is unchanged (all existing image tests pass untouched).
- A6: Demo: documents can be attached and the canned reply quotes them; there is no `/api/chat-images` write and no toast.

---

## 4. Feature B: export to Word and Excel (commit 2)

### 4.1 Dependencies

```bash
npm install docx@^9.17.0 unified@^11.0.5 remark-parse@^11.0.0
npm ls fflate   # docx must dedupe onto the existing fflate 0.8.x
```
`remark-gfm`, `remark-breaks`, `mdast-util-to-string` and `@types/mdast` are already present. Add `mdast-util-to-string@^4.0.0` as a direct dependency too if you import it.

### 4.2 Pure Markdown helpers: `src/modules/playground/lib/markdown-ast.ts` (new)

```ts
import type { Root, Table } from "mdast";
export function parseMarkdown(md: string): Root;   // unified().use(remarkParse).use(remarkGfm).use(remarkBreaks); runSync(parse(md))
export type MdTable = { header: string[]; rows: string[][]; align: Array<"left" | "right" | "center" | null> };
export function markdownTables(md: string): MdTable[];   // every GFM table in document order (nested in lists/quotes too); cells via mdast-util-to-string, trimmed
export function hasMarkdownTable(md: string): boolean;
```
The processor is a module-level constant. This module is statically imported by `message-actions.tsx`; it costs nothing extra because react-markdown already bundles the same packages.

### 4.3 Excel: `src/modules/playground/lib/export-xlsx.ts` (new, uses fflate `zipSync` and `strToU8`)

```ts
export function xmlEscape(s: string): string;            // & < > " ' escaped; drops chars invalid in XML 1.0 (U+0000–U+0008, U+000B, U+000C, U+000E–U+001F, U+FFFE, U+FFFF, lone surrogates)
export function columnName(i: number): string;           // 0 → A, 25 → Z, 26 → AA, 701 → ZZ, 702 → AAA
export function sheetNames(count: number): string[];     // "Table 1".."Table n"
export function cellValue(s: string): { t: "n"; v: string } | { t: "s"; v: string };
//   number only if /^-?\d{1,15}(\.\d+)?$/ and not a leading-zero integer like "007" (except "0" and "0.x"),
//   or /^-?\d{1,3}(,\d{3})+(\.\d+)?$/ (commas removed). Everything else, incl. "12%", "1.234,5", dates → string.
export function buildTablesXlsx(tables: MdTable[], meta: { title: string; created: Date }): Uint8Array;
```
Package parts (exact paths): `[Content_Types].xml`, `_rels/.rels`, `docProps/core.xml` (dc:title, dcterms:created, dc:creator `RantAI LLMOps`), `xl/workbook.xml` (sheets `Table 1…n`), `xl/_rels/workbook.xml.rels`, `xl/styles.xml` (fonts: regular and bold; fills: none and gray125; borders: none; `cellXfs`: 0 normal, 1 bold), `xl/worksheets/sheet{n}.xml`. Each sheet:
- `<sheetViews>` with a frozen first row (`<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>`).
- `<cols>` widths = `min(60, max(8, longest cell length + 2))`.
- `<sheetData>`: the header row cells are `t="inlineStr" s="1"`; body cells are `t="inlineStr"` with `<is><t xml:space="preserve">…</t></is>` or numeric `<v>`.
- Rows are padded to the header width.
- Cell text is capped at 32,767 characters (Excel's limit).

**No `<f>` element is ever written.**

### 4.4 Word: `src/modules/playground/lib/export-docx.ts` (new)

```ts
export type ExportMessage = { role: "user" | "assistant" | "system"; content: MessageContent };
export async function replyDocument(markdown: string, meta: { created: Date }): Promise<import("docx").Document>;
export async function chatDocument(title: string, messages: ExportMessage[], meta: { created: Date }): Promise<import("docx").Document>;
export async function toDocxBlob(doc: import("docx").Document): Promise<Blob>;   // (await import("docx")).Packer.toBlob
```
Every function starts with `const d = await import("docx")`. **Never** import `docx` statically anywhere (acceptance B6).

mdast → docx mapping (`mdastToBlocks(root, d)`, internal):

| mdast | docx |
|---|---|
| `heading` depth n | `Paragraph({ heading: HEADING_n (1–6), children: inline })` |
| `paragraph` | `Paragraph({ children: inline })` |
| `text` / `strong` / `emphasis` / `delete` | `TextRun` with `bold` / `italics` / `strike` accumulated through nesting |
| `inlineCode` | `TextRun({ text, font: "Consolas", shading: { type: CLEAR, fill: "F2F2F2" } })` |
| `break` | `TextRun({ break: 1 })` |
| `link` | `http:`, `https:` or `mailto:` → `ExternalHyperlink({ link, children: [TextRun({ text, style: "Hyperlink" })] })`; otherwise plain runs |
| `image` / `imageReference` | plain run `Image: {alt} ({url})` (never fetched) |
| `list` / `listItem` | bullets: `bullet: { level }`; ordered: `numbering: { reference: "ordered", level, instance: <new id per list> }` so every list restarts at 1; `checked` true/false gives a `☑ ` / `☐ ` prefix; nested lists increase the level (max 8); paragraphs inside an item reuse its numbering for the first and indent the rest |
| `code` | one `Paragraph` per line, monospace runs (`Consolas`, size 20), `shading` F2F2F2, `spacing: { before: 0, after: 0 }`, plus one spacing paragraph after |
| `blockquote` | child paragraphs with `indent: { left: 720 }` and a left border (`border: { left: { style: SINGLE, size: 12, color: "BFBFBF", space: 8 } }`) |
| `table` | `Table({ width: { size: 100, type: PERCENTAGE }, rows })`; header cells bold with shading `F2F2F2`; paragraph `alignment` from `table.align`; borders SINGLE size 4 `BFBFBF` |
| `thematicBreak` | empty paragraph with a bottom border |
| `html` | plain text run of the raw value (never interpreted) |
| `footnote*`, `definition` | skipped |

All text goes through the same XML-invalid-character stripping as 4.3 (docx escapes `&<>` but does not drop control characters).

`replyDocument`: the first paragraph is small grey text, **exact** `Exported from RantAI LLMOps Playground on {created, en-GB "17 Dec 2026, 14:05"}`, followed by the reply blocks. `Document({ creator: "RantAI LLMOps", title: "Playground reply", numbering: { config: [{ reference: "ordered", levels: 0..8 decimal "%n." with indent 360×(level+1) }] } })`.

`chatDocument`:
- Title `Heading1` = session title; then the same "Exported from …" line.
- For each message: a `Heading3` **exact** `You` or `Assistant` (system: `System`).
- Images: one line per image, **exact** `[Image attached]`.
- Documents: one line per document, **exact** `[Document attached: {name}, {docMeta}]` (the document text itself is **not** exported).
- User text: plain paragraphs split on `\n` (not Markdown, matching the screen).
- Assistant text: Markdown blocks.

Verify against the installed `docx` 9.x typings that `numbering.instance`, `ExternalHyperlink` and `Packer.toBlob`/`toBuffer` exist under these names; adjust the code (not the behaviour) if they differ, and log it.

### 4.5 Download helper: `src/lib/download-blob.ts` (new)

```ts
export function downloadBlob(blob: Blob, filename: string): void;  // a.href = URL.createObjectURL(blob); a.download; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 0)
export function stamp(d: Date): string;                            // "20261217-1405" (local time)
export function slug(s: string, max = 40): string;                 // lower, [^a-z0-9]+ → "-", trim "-", fallback "chat"
```
Do not refactor the existing call sites (out of scope).

### 4.6 UI: `src/modules/playground/components/message-actions.tsx` (new, `"use client"`)

`MessageActions({ markdown }: { markdown: string })`. A row `flex items-center gap-1 px-1 text-[12px] text-ink-soft` of ghost `size="xs"` buttons (if `xs` is not a Button size, use `sm` with `h-7 px-2`), each with an icon and text:
- **Copy**: **exact** label `Copy`, `aria-label="Copy reply"`. Copies `markdown` with `copyText`; then `Copied` for 1500 ms or `Copy failed` for 2000 ms (the CodeBlock pattern).
- **Word**: FileText icon, **exact** label `Word`, `aria-label="Download reply as Word (.docx)"`. Shows a spinner while building. Calls `downloadBlob(await toDocxBlob(await replyDocument(markdown, {created: new Date()})), `reply-${stamp(now)}.docx`)`. On error, the label shows `Export failed` for 2000 ms and `console.error`.
- **Excel**: Sheet icon, **exact** label `Excel`, `aria-label="Download tables as Excel (.xlsx)"`. `const tables = useMemo(() => markdownTables(markdown), [markdown])`. With no tables, the button is disabled and wrapped in `<span title="No table in this reply">` (**exact**). Otherwise `title={tables.length === 1 ? "1 table, one sheet" : `${n} tables, one sheet each`}`. Click → `downloadBlob(new Blob([buildTablesXlsx(tables, …)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `tables-${stamp}.xlsx`)`. `export-xlsx.ts` is loaded with `await import(...)` inside the handler.
- `data-testid="message-actions"` on the row.

**`chat-area.tsx`**:
- Under each assistant bubble (inside the `flex max-w-[80%] flex-col gap-1` column, after the metrics line), render `<MessageActions markdown={textOf(m.content)} />` when `textOf(m.content).trim()` is not empty, **and** not (`isStreaming && i === messages.length - 1`).
- Chat header bar (`flex items-center gap-2 px-4 py-2.5`): add at the end `<Button variant="ghost" size="sm" className="ml-auto" aria-label="Export chat as Word (.docx)">` with a Download icon and **exact** text `Export chat`. It is disabled when `messages.length === 0 || isStreaming`. Click → `chatDocument(title, messages, …)` and then `chat-${slug(title)}-${stamp}.docx`. `title` comes from a new optional `ChatArea` prop `title?: string`, passed by `chat-playground.tsx` from the active session's title (fallback `sessionTitle(first user message)`, then `"Chat"`).

### 4.7 Unit tests (vitest)

`src/modules/playground/lib/markdown-ast.test.ts`:
1. Two tables (one inside a list item) give 2 `MdTable`s with headers, rows and `align` (`:---:` gives `center`).
2. `hasMarkdownTable("a | b")` (not a table) is false; a GFM table is true; a table inside a fenced code block is false.
3. Inline formatting in cells is flattened to text (`**91**` becomes `91`).

`src/modules/playground/lib/export-xlsx.test.ts` (`// @vitest-environment node`; unzip with fflate `unzipSync`):
4. One table gives the parts in 4.3. `xl/workbook.xml` has `name="Table 1"`. `sheet1.xml` has the header cells `s="1"` and `inlineStr`, a numeric `<c …><v>91</v>` for `91`, `t="inlineStr"` for `007`, `12%` and `1.234,5`, and `state="frozen"`.
5. Three tables give 3 sheets with unique names, and the content types list 3 worksheets.
6. A cell `=HYPERLINK("http://x","y")` is stored as inline text; the sheet XML contains no `<f>`.
7. A cell with `\u0001` and `<b>&` gives a valid escaped `&lt;b&gt;&amp;` with no control character (assert with a regex over the XML).
8. `columnName`: 0 gives A, 25 gives Z, 26 gives AA, 701 gives ZZ, 702 gives AAA. A ragged row is padded.

`src/modules/playground/lib/export-docx.test.ts` (`// @vitest-environment node`; `Packer.toBuffer`, then unzip `word/document.xml` and `word/numbering.xml`):
9. A reply with `## Title`, `**b**`, `_i_`, `- a`, `1. x`, a table, a code fence and a link has: `w:pStyle w:val="Heading2"`, `<w:b/>`, `<w:i/>`, `<w:tbl>`, the text `print(1)` in a run with `Consolas`, and a `w:hyperlink` whose relationship target is `https://example.com` (in `word/_rels/document.xml.rels`).
10. `[x](javascript:alert(1))` gives no hyperlink and no `javascript:` anywhere in the package.
11. `![logo](https://example.com/a.png)` gives the text `Image: logo (https://example.com/a.png)` and no `word/media/` entry.
12. `<script>alert(1)</script>` appears as text (escaped), and the package is still valid XML (parse `document.xml` with `DOMParser`… in node, use a well-formedness check via the `fast-xml-parser`-free route: assert no raw `<script>` tag in document.xml).
13. Two separate ordered lists give two different `w:numId` values in `document.xml` (the restart works).
14. `chatDocument("Trip", [user with document + text, assistant markdown])` contains `You`, `Assistant`, `[Document attached: a.pdf, PDF · 2 pages ·` and **not** the document's text.
15. A control character `\u0007` in the reply is absent from `document.xml`.

`src/lib/download-blob.test.ts`:
16. `stamp(new Date(2026, 11, 17, 14, 5))` is `20261217-1405`; `slug("Rencana / Q4 *report*")` is `rencana-q4-report`; `slug("!!!")` is `chat`.
17. `downloadBlob` creates an anchor with `download` set, clicks it, and revokes the URL (stub `URL.createObjectURL` / `revokeObjectURL`).

`src/modules/playground/components/message-actions.test.tsx`:
18. A reply with a table: `Excel` is enabled with the title `1 table, one sheet`. Without a table: `Excel` is disabled and the wrapper has the title `No table in this reply`.
19. `Copy` calls the mocked `copyText` with the Markdown source and shows `Copied`.
20. `Word` click calls the mocked `replyDocument` / `toDocxBlob` and `downloadBlob` with a name matching `/^reply-\d{8}-\d{4}\.docx$/`.
21. `Excel` click calls `downloadBlob` with `/^tables-\d{8}-\d{4}\.xlsx$/` and a Blob of the xlsx MIME.

`chat-area.test.tsx` (extend):
22. While streaming, the last assistant message has no `message-actions`; after the stream closes, it does.
23. `Export chat` is disabled on an empty chat and enabled after one exchange.

### 4.8 Acceptance criteria (B)

- B1: Every finished assistant reply shows `Copy`, `Word` and `Excel`. Excel is disabled with "No table in this reply" when there is none.
- B2: The .docx opens in Word and LibreOffice without a repair prompt. Headings, bold, italics, bullet and numbered lists (restarting), tables, code (monospace) and links look right.
- B3: The .xlsx opens in Excel and LibreOffice without a repair prompt: one sheet per table, a bold frozen header, numbers stored as numbers, everything else as text, and no formulas.
- B4: `Export chat` produces one .docx with You/Assistant sections and document and image placeholders, not the document text.
- B5: Works in demo and over the box's plain-HTTP LAN address. There is no network request for any export (all client-side).
- B6: `grep -rn "from \"docx\"" src` returns nothing; `docx` is only reached through `await import("docx")` in `export-docx.ts`. The Playground's first-load JS does not grow by more than about 5 KB (compare `next build` output before and after; note both numbers in the log).

---

## 5. Global gates (run after each feature; all must be green before its commit)

```bash
export PATH=<node22>/bin:$PATH                         # see 0.1
cd /media/idham/Data/Project/NQRust-LLMOps
npm ci
npx tsc --noEmit
npm run lint
npm run check:vercel                                   # chat-documents maxDuration 60 must pass
NODE_OPTIONS=--experimental-require-module npm test
npm run build                                          # Turbopack (Vercel-like)
DOCKER_BUILD=1 npm run build                           # webpack + standalone (box-like); see 3.11
NEXT_PUBLIC_DEMO_MODE=true npm run build               # demo build (run last; it overwrites .next)
```
If vitest cannot load `unpdf` (ESM), add `test.server.deps.inline: [/unpdf/]` to `vitest.config.ts` and log it. The same applies to `docx` if needed.

Serve the demo build for Haiku:
```bash
RANTAI_DATA_DIR=$(mktemp -d) APP_PASSWORD= NEXT_PUBLIC_DEMO_MODE=true npx next start -p 3917
npx playwright install chromium   # if missing
BASE_URL=http://localhost:3917 APP_PASSWORD=rantai-admin npx playwright test tests/demo-smoke.spec.ts tests/cherrypick-demo.spec.ts tests/attach-export-demo.spec.ts
ls $RANTAI_DATA_DIR   # must stay empty after the run (nothing written)
```

---

## 6. Haiku test script

### 6.1 New spec `tests/attach-export-demo.spec.ts` (the executor writes it; Haiku runs it and reviews the screenshots)

Copy the demo-detection `beforeAll`/`beforeEach` skip, `watch(page)` and `shot()` from `tests/cherrypick-demo.spec.ts`. Screenshots go to `test-results/attach-export/<name>.png` (or `$ATTACH_EXPORT_SHOTS`), at a 1440×900 viewport. Files are built in the spec with `makePdf` / `makeDocx` from `src/lib/doc-test-helpers.ts` and passed as `setInputFiles({ name, mimeType, buffer })`; no binary fixtures are committed. Downloads use `page.waitForEvent("download")` and `download.path()`, then `unzipSync` (fflate) to inspect them. Every test ends with `expect(w.pageErrors).toEqual([])` and no 5xx.

| ID | Steps | Must be visible / true | Screenshot |
|---|---|---|---|
| AE1 | Light; goto `/playground`; set `sample.pdf` (2 pages: "LoRA adapts a model with small trainable matrices." / "Page two talks about evaluation.") on `[data-testid=document-file-input]` | Chip in the composer shows `sample.pdf` and `PDF · 2 pages ·`; `Reading…` disappears; the `/api/chat-documents` response is 200 | `ae-01-doc-chip-composer` |
| AE2 | Type `Summarise this document` + Enter; record the `/api/chat` request | User bubble shows the document chip **and** the question; the request body's last user message has a part `type:"document"` with `sentChars`, and the body has `max_tokens`; the assistant reply contains `You attached **sample.pdf**` rendered bold and a quote with `LoRA adapts` | `ae-02-doc-sent-light` |
| AE3 | Click the chip in the user bubble | Dialog titled `sample.pdf` shows `[Page 1]`, `LoRA adapts`, `Page two` and the exact footer note | `ae-03-doc-text-dialog` |
| AE4 | New chat; attach `report.docx` (`DOCX_SAMPLE_BODY`); open its chip after sending | Meta `DOCX · … characters`; dialog shows `# Quarterly report` and `\| Name \| Score \|`; no `REMOVED` | `ae-04-docx-dialog` |
| AE5 | Attach `notes.md` and `plain.txt` together | Two chips `Text · …`; sending works | none |
| AE6 | Attach `evil.pdf` (bytes `MZ…`); then `old.doc` (OLE header); then `a.docm` (macro content type) | Error box shows the exact 415, `.doc` and `.docm` messages in turn; no chip remains | `ae-05-doc-errors` |
| AE7 | Attach a 4.2 MB `big.txt` | Client error `big.txt is larger than 4 MB.`; **no** request to `/api/chat-documents` | none |
| AE8 | Attach 4 small `.txt` files at once | 3 chips and the error `You can attach at most 3 documents per message.` | none |
| AE9 | Model picker: vLLM `ask` (contextLength 8192); attach `long.txt` (60,000 characters of English words); send | The user chip shows `Sent to the model: the first … of 60,000 characters.`, with a number below 60,000 | `ae-06-doc-truncated` |
| AE10 | Dark; reload; reopen the chat from AE2 | Chips readable in dark (user and assistant tones) | `ae-07-doc-dark` |
| AE11 | Text-only model check: with the Ollama `qwen2.5:3b-instruct` demo model (no vision flag, so it may be enabled; skip the image assertion if so), `Attach documents` is enabled | Button enabled | none |
| EX1 | Light; new chat; send `Show me a table`; wait for the reply table | Row `message-actions` under the reply with `Copy`, `Word`, `Excel` (enabled); hidden while streaming (check the last message has none before the stream ends) | `ae-08-reply-actions` |
| EX2 | Click `Word` | Download name matches `/^reply-\d{8}-\d{4}\.docx$/`; `word/document.xml` contains `Demo reply`, `<w:tbl>` and `Fine-tune`; `Consolas` is present (code block) | none |
| EX3 | Click `Excel` | Name `/^tables-\d{8}-\d{4}\.xlsx$/`; `xl/workbook.xml` has `Table 1`; `sheet1.xml` has `Train`, `Fine-tune` and no `<f>` | none |
| EX4 | `page.route("**/api/chat", …)` fulfils SSE with `"Just a sentence."`; send | `Excel` disabled; its wrapper has the title `No table in this reply`; `Word` enabled | `ae-09-excel-disabled` |
| EX5 | Grant clipboard; click `Copy` | Shows `Copied` | none |
| EX6 | In the AE2 chat, click `Export chat` | Name `/^chat-[a-z0-9-]+-\d{8}-\d{4}\.docx$/`; `document.xml` has `You`, `Assistant` and `[Document attached: sample.pdf, PDF · 2 pages ·`, and does **not** contain `Page two talks` | `ae-10-export-chat` (the header with the button) |
| EX7 | Dark; screenshot a reply with the action row | Buttons readable | `ae-11-actions-dark` |
| CP1 | goto `/playground?tab=compare` | `getByRole("button", { name: "Attach documents" })` count 0; no message-actions | none |
| NW1 | Across the whole spec, record requests | No POST to `/api/chat-images`; every `/api/chat-documents` call is a POST answered 200 or 4xx; no export makes a network request (no requests between clicking Word/Excel and the download event) | none |

### 6.2 Checks that need the GB10 box (only after the user approves deploying a release there; Haiku does these by hand in the browser and saves screenshots as `box-*.png`)

Real engines on the box: **Ollama** and **Peregrine** (vLLM/SGLang only if currently served).

| ID | Check | Pass |
|---|---|---|
| BX1 | `curl $OLLAMA/api/ps` with an Ollama chat model in memory; note `context_length` (present or not). Open Deploy › Engines | Logged. If missing, the chip notes use the 4096 assumption; record this as a finding, not a failure. `box-01-ollama-ps` |
| BX2 | Ollama: attach a real 15–30 page text PDF (e.g. a public Indonesian regulation); ask `What are the three main obligations in this document? Quote the page numbers.` | Answer refers to real content and `[Page n]`; the chip note matches the context; no error. `box-02-ollama-pdf` |
| BX3 | **Docker image on arm64**: `docker exec <frontend> ls node_modules/unpdf/dist`, then repeat BX2 against the container (not dev) | Extraction works in the standalone container; `docker logs` shows no import errors. `box-03-container` |
| BX4 | Peregrine: attach a 2-page .docx with a table; ask to summarise the table | Answer reproduces the table rows; if Peregrine reports no context, the note uses the 4096 assumption and the request succeeds (no 400). `box-04-peregrine-docx` |
| BX5 | Large PDF (200+ pages, about 9 MB): attach while `docker stats` runs | Chip appears in < 20 s or the exact timeout message; frontend memory growth < 400 MB and returns to baseline; other pages stay responsive meanwhile. `box-05-large-pdf` |
| BX6 | Scanned PDF (images only), then a password-protected PDF | Exact no-text and password messages. `box-06-doc-errors` |
| BX7 | Reload `/playground` and open the BX2 chat | Chips and dialog text restored from the saved conversation; the TL conversation JSON for that chat is under about 200 KB. `box-07-reload` |
| BX8 | Ollama reply to `Compare LoRA, QLoRA and full fine-tuning in a markdown table, then give a short Python example.` → `Word` and `Excel`; open both on a laptop in MS Word/Excel **and** LibreOffice | No repair prompt; headings, table, list and code look right; the xlsx header is bold and frozen; numeric columns are numbers. `box-08-docx-word`, `box-09-xlsx-excel` |
| BX9 | A reply with two tables → Excel | Two sheets `Table 1` and `Table 2`. `box-10-two-sheets` |
| BX10 | (If vLLM is served) attach a 60k-character document to vLLM with its `max_model_len` | No "maximum context length" 400; the note shows the cut; the reply completes. `box-11-vllm-context` |
| BX11 | A CJK-heavy .txt (e.g. 20k Japanese characters) to Ollama | Request succeeds (the 1.5 chars/token budget); if the engine still errors, the error text is shown readably in the composer error box. `box-12-cjk` |
| BX12 | Over the box's plain-HTTP LAN address: Copy, Word, Excel and Export chat | All work (blob downloads, `copyText` fallback). `box-13-lan-http` |
| BX13 | Dashboard › Chat usage before and after BX2 | Count went up by one per message (documents do not add calls). `box-14-usage` |

---

## 7. Risks

| Risk | Mitigation |
|---|---|
| unpdf / pdfjs fails to bundle under Turbopack or the webpack standalone build, or is missing from the traced standalone output | Check right after 3.4 (§3.11); fallback `serverExternalPackages: ["unpdf"]`; BX3 checks the real container. |
| pdfjs is CPU-heavy on the main thread (no worker) and can stall the Node process on huge PDFs | Page cap 300, early stop on characters, 20 s timeout, at most 2 extractions at once; BX5 measures it. Follow-up: move extraction into a `worker_threads` worker if BX5 shows stalls. |
| pdfjs memory on large or hostile PDFs | 10 MB file cap, `page.cleanup()`, `pdf.destroy()` in `finally`; BX5 measures it. |
| DOCX zip bomb or malformed XML | Streamed inflate with a 50 MB output cap (test 4); only `word/document.xml` is read; a regex tokenizer has no entity expansion (no XXE: we never parse DTDs). |
| The in-house OOXML reader misses content (headers/footers, footnotes, text boxes, equations, SmartArt) | Documented in the dialog footer ("Layout, images and scanned pages are not included"); a follow-up can add more parts. The dialog shows the user exactly what was read. |
| Unknown context length (Ollama without `context_length`, Peregrine) leads to an overly small budget or a silent cut | Conservative 4096 default; the visible note shows exactly what was sent; BX1, BX4 and BX10 verify. Follow-up: read `/api/show` `model_info.*.context_length` as an upper bound. |
| Chars-per-token estimate wrong for code-heavy or CJK text, overflowing the context | 3 chars/token is conservative for Latin text; 1.5 for CJK-heavy text; plus a 256-token margin; engine errors are surfaced as text (BX11). Token counts are never displayed. |
| `max_tokens` lowered to the reserve shortens answers when documents are attached | Reserve is ¼ of the context, at least 512 and at most 4096 (equal to today's default for contexts ≥ 16k). Documented in the log. |
| Prompt injection inside a document ("ignore previous instructions…") | It is the user's own file sent to their own model, with no tools and no side effects; the block markers separate it from the question. Accepted and documented. |
| Conversations grow (60k characters per document, kept in the TL JSON) | 3 documents per message cap; BX7 checks the file size. Follow-up if needed: store document text content-addressed like images. |
| Vercel 4.5 MB body limit | Demo cap 4 MB on both client and server (test 15, AE7). |
| Vercel function size or duration | unpdf is about 2.5 MB unpacked; `maxDuration 60` passes `check:vercel`. |
| `docx` package size in the browser | Only reachable via dynamic `import()` (B6); first-load JS is measured before and after. |
| Word or Excel "repair" prompts from generated files | `docx` for Word; for xlsx, a minimal, tested package plus invalid-character stripping; BX8 and BX9 open the files in both Office and LibreOffice. |
| Formula injection in xlsx | Only inline strings and numbers are written; never `<f>` (test 6). |
| Model output with control characters breaks XML | Stripped in both writers (tests 7 and 15). |
| Session title change for document-only chats | Small, tested (test 28); existing image and text titles are unchanged. |
| `normalizeContent` change affecting images | It only widens the "keep as array" condition; existing chat-content and image tests must pass unchanged. |
| Demo copy tripping `BAD_TEXT` / `FORBIDDEN` | Copy is fixed in this plan; test 34; the demo-smoke run is in the gates. |
| Node 22 missing in the scratchpad | Install step in §0.1. |

## 8. Out of scope (follow-ups)

- Attachments and export in the Compare tab.
- OCR for scanned PDFs.
- `.doc`, `.docm`, `.odt`, `.rtf`, `.pptx`, `.xlsx` and `.csv` as inputs.
- DOCX headers, footers, footnotes and comments.
- Storing the original file.
- Retrieval or chunking (RAG) over long documents instead of truncation.
- Moving PDF extraction to a worker thread.
- Whole-chat .xlsx export.
- PDF export.
- Exporting from Compare columns.
- Refactoring the existing download call sites onto `downloadBlob`.
