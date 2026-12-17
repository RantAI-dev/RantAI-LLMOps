# Rencana: cherry-pick dari Fireworks.ai dan Smiley: Get started di Dashboard, balasan Markdown, Playground Compare

Disusun 17 Des 2026 (UTC+7) oleh planner. Eksekutor: Sonnet. Penguji: Haiku (browser, screenshot).
Repo: `/media/idham/Data/Project/NQRust-LLMOps` (Next 16.2.6, React 19.2.4).

Tiga fitur kecil dari dua produk. Fireworks: halaman awal dengan "quick start" dan fitur "test and compare". Smiley: balasan chat yang kaya (Markdown) dan disiplin pengukuran (yang tidak terukur ditulis "—", tidak pernah 0). Semua fitur harus jalan di build demo (`NEXT_PUBLIC_DEMO_MODE=true`) memakai fixture.

Body is in English from here on.

---

## 0. Rules for the executor

1. Read `AGENTS.md`. This Next.js differs from your training data. Before touching a route handler, read `node_modules/next/dist/docs/01-app/` (route handlers, `Link`). Existing route handlers in `src/app/api/**/route.ts` show the house pattern (`export const runtime = "nodejs"; export const dynamic = "force-dynamic";`).
2. Every meaningful step: append an entry to `AI_KNOWLEDGE_LOG.md` (append-only, UTC+7 timestamp, task / action / impacted files / result / next step). Each feature commit includes its log entry.
3. Commits: **one commit per feature, in this order**: (A) Markdown replies, (B) Playground Compare, (C) Dashboard Get started. C goes last because one of its Learn links opens `/playground?tab=compare`. Author identity and trailer policy: as set by the executor (previous plans in this repo, e.g. `docs/RENCANA-DEMO-LANDING.md`, use no AI attribution lines). Do not push, release or deploy; that is not part of this job.
4. Do not modify `src/components/ui/markdown-preview.tsx` (Semantic Duo uses it; it stays as is).
5. All new UI copy is English, plain, no overclaim. Copy strings marked **exact** below must be used verbatim (the tests and Haiku look for them).
6. Use existing design tokens only (`text-ink`, `text-ink-soft`, `text-ink-faint`, `text-primary`, `text-primary-strong`, `bg-surface`, `bg-surface-2`, `bg-surface-3`, `bg-card`, `border-border`, `border-hairline`, `bg-primary-soft`, `bg-danger-soft`, `text-danger`, `border-danger-border`, `text-warning`). The app uses next-themes with `attribute="class"`, `defaultTheme="system"`; never hard-code light-only colours except the dark code-block style already used by `markdown-preview.tsx` (`bg-[#1a1a1a] text-[#e4e4e7]`).
7. Demo copy must not match the demo-smoke `BAD_TEXT` regex in `tests/demo-smoke.spec.ts`: no "not set up", "not configured", "not connected", "failed to", "could not be loaded", "unreachable", "No … yet", "None yet".

### 0.1 Environment

System Node is 18.19 (too old). Node 22 is expected at:

```
NODE22=/tmp/claude-1000/-media-idham-Data-Project-NQRust-LLMOps/e00fa67a-2d54-4bbb-8594-af6a98df45ad/scratchpad/node/node-v22.11.0-linux-x64/bin
```

At planning time (17 Dec) **this folder did not exist**. If `ls $NODE22/node` fails, install it into the scratchpad first:

```bash
SP=/tmp/claude-1000/-media-idham-Data-Project-NQRust-LLMOps/e00fa67a-2d54-4bbb-8594-af6a98df45ad/scratchpad
mkdir -p $SP/node && curl -fsSL https://nodejs.org/dist/v22.11.0/node-v22.11.0-linux-x64.tar.xz | tar -xJ -C $SP/node
export PATH=$SP/node/node-v22.11.0-linux-x64/bin:$PATH && node -v   # v22.11.0
```

Scripts present in `package.json`: `dev`, `build`, `build:deployer`, `start`, `lint` (= `eslint`), `test` (= `vitest run`), `test:watch`, `check:vercel`. There is no `typecheck` script; use `npx tsc --noEmit`. Vitest needs `NODE_OPTIONS=--experimental-require-module`.

---

## 1. Current state (findings)

| Area | Today | File |
|---|---|---|
| Dashboard | Client page; shows "Loading overview…" until 4 parallel fetches return, then the eval score loads separately. Only numbers, no guidance. | `src/app/(app)/dashboard/page.tsx` |
| Assistant bubbles | Plain text: bubble has `whitespace-pre-wrap`; `MessageContentView` returns `{text}` for text-only messages. No reasoning/thinking UI exists (vLLM thinking is disabled via `chat_template_kwargs` in `engine-catalog.ts`); a literal `<think>` would show as text. | `src/modules/playground/components/chat-area.tsx`, `message-content-view.tsx` |
| Markdown | `markdown-preview.tsx` is a dependency-free mini parser (`#`–`###`, fences, `-` lists, `**bold**`, `` `code` ``). No tables, links, ordered lists or italics. **No** react-markdown / remark-gfm / katex / mermaid in `package.json`. | `src/components/ui/markdown-preview.tsx` |
| Chat API | `POST /api/chat` takes `{messages, model?, engine?, temperature?, max_tokens?, frequency_penalty?, presence_penalty?}`, streams OpenAI SSE and appends `data: {"rantai_metrics": {...}}` measured server-side (TTFT, total, tokens, tok/s; **0 when unknown**). Non-streaming fallback and DEMO path emit **no** metrics frame. Every request is logged to the inference log (Dashboard "Chat usage"). System-role messages are accepted. | `src/app/api/chat/route.ts`, `src/lib/chat-content.ts` |
| Client SSE | `parseChatSseLine`, `parseChatMetrics`, `parseChatSseError`; the read loop with final-buffer flush is inline in `ChatArea.send()`. | `src/modules/playground/lib/sse.ts` |
| Engines / models | `GET /api/serve/info` → `EngineInfo[]` (`configured`, `available`, `loaded`, `models`). vLLM/SGLang/Peregrine `models` = what is served now (loaded). Ollama `models` = **every pulled model** (a chat to an unloaded one auto-loads it into memory); `loaded` = only the first model in `/api/ps`. `listLoadedOllamaModels()` returns all models in memory. Demo: `demoEngines()` in `src/lib/demo/stores.ts`; in demo `listLoadedOllamaModels()` returns `[]` (no Ollama). | `src/lib/inference-engines.ts`, `src/lib/ollama.ts` |
| Pickers | `ModelPicker` (Ollama) can download/load models; unsuitable for Compare. `VllmModelPicker`, `EnginePicker` are per-engine. | `src/modules/playground/components/*` |
| Playground tabs | `SegmentedTabs` + `useUrlTab` (`?tab=`), tabs `chat`, `speech`; Chat stays mounted while hidden. | `playground-page.tsx` |
| Learn targets | `/datasets`, `/evals?tab=retention` (legacy alias → Benchmarks › "Base vs fine-tune"), `/evals?tab=side-by-side`, `/deploy?tab=access` ("API access"), `/playground?tab=speech`, `/deploy?tab=edge` ("CPU / Edge"). | `evals-page.tsx`, `serve-page.tsx` |
| Tests | Vitest jsdom, `src/**/*.test.ts(x)`, `@/` alias. Playwright `tests/*.spec.ts`, login via `global-setup.ts`; `tests/demo-smoke.spec.ts` skips itself unless the target is a demo build. | `vitest.config.ts`, `playwright.config.ts` |
| Helpers | `copyText()` works over plain HTTP (LAN). localStorage plus `useSyncExternalStore` pattern: `src/modules/duo/components/learning/review-queue.tsx` lines 18–54. Link-as-button: `<Link className={buttonVariants({...})}>`. | `src/lib/copy-text.ts`, `src/components/ui/button.tsx` |

---

## 2. Decisions

| # | Decision | Why |
|---|---|---|
| D1 | Markdown via **react-markdown ^10.1.0 + remark-gfm ^4.0.1 + remark-breaks ^4.0.0** (new deps). | The in-house parser lacks tables, links, ordered or nested lists and italics; extending it into a GFM parser is error-prone. These are MIT, pure JS, installed from the lockfile by `npm ci` in `Dockerfile.frontend`, and fetch nothing at runtime (safe offline/on-prem). About 45 KB gzipped, loaded only in the Playground client chunk. No raw HTML: react-markdown turns raw HTML into text unless `rehype-raw` is added (it is **not**); `javascript:` URLs are dropped by its default `urlTransform`. `remark-breaks` keeps today's single-newline line breaks, so model output without list markers does not collapse into one paragraph. |
| D2 | KaTeX **out of scope**. Mermaid out. Syntax highlighting out. | KaTeX needs about 300 KB of CSS and fonts plus a rehype plugin; the product's models rarely emit math. Listed as follow-up. |
| D3 | User messages stay plain (`whitespace-pre-wrap`). Only assistant text renders Markdown. Reasoning: no change (none exists; a literal `<think>` stays visible as text). | Requirement; least surprise. |
| D4 | Compare is a **"Compare" tab** in Playground (`?tab=compare`), between Chat and Speech. It is mounted on first visit and kept mounted (hidden) after, so a running comparison survives a tab switch. In-memory only (no persistence). | Requirement prefers a tab; mirrors Chat's keep-mounted behaviour. |
| D5 | Compare lists only models that are **already serving**: vLLM/SGLang/Peregrine served models of engines that are `configured && available`; Ollama **only models in memory** (`/api/ps`), minus embedding-only ones. A new `GET /api/playground/compare-models` builds the list; `/api/chat` gets `onlyLoaded: true`, which answers **409** if an Ollama model is no longer in memory (race guard: Ollama would otherwise auto-load it). | GPU memory: never auto-load. |
| D6 | Metrics: when the `rantai_metrics` frame arrives, use it (server-measured, same numbers as Chat/Dashboard). Each value `<= 0` → unknown → "—". Without a frame (stopped, error, non-streaming fallback): TTFT and Total from browser timing (`performance.now()`), and Total only if the run completed (`done`); tokens and tok/s unknown → "—". Tokens are **never estimated** from characters. | Measurement discipline: never show 0 for unknown, never guess. |
| D7 | Parallel by default; optional "Run one model at a time" checkbox (sequential). A footnote explains GPU sharing. | Parallel runs on one GPU inflate each other's timings; give the honest option. |
| D8 | Demo: `/api/chat` with `compare: true` streams a per-model canned Markdown reply with staggered start and **sample** metrics (`sample: true`), labelled "Sample" in the UI. The Chat-tab demo reply becomes an English Markdown-rich sample (heading, table, code block, link) so Markdown is testable in demo. | Demo writes nothing; all reads come from fixtures. |
| D9 | Dashboard Get started: **always shown, collapsible**, state in localStorage key `llmops.dashboard.getStarted` (`"collapsed"` / absent). Rendered outside the loading branch (visible immediately). Static: no fetch. | Requirement; the dashboard must stay fast. |

---

## 3. Feature A: Playground replies rendered as Markdown (commit 1)

### 3.1 Dependencies

```bash
npm install react-markdown@^10.1.0 remark-gfm@^4.0.1 remark-breaks@^4.0.0
```
Commit `package.json` plus `package-lock.json`. If `npm view react-markdown@10 peerDependencies` does not accept React 19, stop and report (do not force).

### 3.2 New `src/components/ui/chat-markdown.tsx`

```tsx
"use client";
import { memo, useDeferredValue, useState, isValidElement, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkBreaks from "remark-breaks";
import { Check, Copy } from "lucide-react";
import { copyText } from "@/lib/copy-text";
import { cn } from "@/lib/utils";

const REMARK_PLUGINS = [remarkGfm, remarkBreaks];           // module-level: stable reference
export const ChatMarkdown = memo(function ChatMarkdown({ source, className }: { source: string; className?: string }) {
  const deferred = useDeferredValue(source);                 // keeps typing smooth on long streams
  return (
    <div className={cn("space-y-2 text-sm leading-6 break-words [overflow-wrap:anywhere]", className)} data-testid="chat-markdown">
      <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={COMPONENTS}>{deferred}</ReactMarkdown>
    </div>
  );
});
```
**Do not** pass `rehypePlugins`, `rehype-raw`, `skipHtml`, or a custom `urlTransform`.

`COMPONENTS: Components` (module-level constant), element by element:

| Element | Render |
|---|---|
| `h1` | `<h3 className="mt-3 first:mt-0 text-base font-semibold text-ink">` (headings are demoted inside a bubble so the page outline stays sane) |
| `h2` | `<h4 className="mt-3 first:mt-0 text-[15px] font-semibold text-ink">` |
| `h3`–`h6` | `<h5 className="mt-2 first:mt-0 text-sm font-semibold text-ink">` |
| `p` | `<p className="my-0">` |
| `strong` / `em` / `del` | `font-semibold text-ink` / `italic` / `line-through` |
| `ul` / `ol` / `li` | `ml-5 list-disc space-y-1` / `ml-5 list-decimal space-y-1` / `pl-0.5` |
| `blockquote` | `border-l-2 border-hairline pl-3 text-ink-soft` |
| `hr` | `my-3 border-hairline` |
| `a` | If `href` is empty or missing (sanitised away), render `<span>{children}</span>`. Otherwise `<a href={href} target="_blank" rel="noopener noreferrer nofollow" className="text-primary underline underline-offset-2 hover:text-primary-strong">`. |
| `img` | **Never `<img>`** (model output must not make the browser load remote URLs). Render `<a href={src} target="_blank" rel="noopener noreferrer nofollow" className="text-primary underline">Image: {alt \|\| src}</a>`, or `<span>Image: {alt}</span>` if `src` is empty. |
| `table` | `<div className="my-2 overflow-x-auto rounded-md border border-hairline"><table className="w-full border-collapse text-[13px]">…</table></div>` |
| `th` / `td` | `border-b border-hairline bg-surface-3 px-2 py-1 text-left font-semibold` / `border-b border-hairline px-2 py-1 align-top` |
| `code` (inline only; see `pre`) | `<code className="rounded bg-surface-3 px-1 py-0.5 font-mono text-[12.5px] text-primary-strong">` |
| `pre` | `<CodeBlock>`: read the single child element's props: `className` (`/language-([\w+-]+)/` → label) and text (recursive `nodeText(children)`, strip one trailing `\n`). **Do not render the child `code` element** (so inline-code styles never apply inside blocks). |

`CodeBlock` (same file, not exported):
```
<div className="my-2 overflow-hidden rounded-md bg-[#1a1a1a]">
  <div className="flex items-center justify-between px-3 py-1 text-[11px] text-[#a1a1aa]">
    <span>{lang || "code"}</span>
    <button type="button" aria-label="Copy code" …>{copied ? <Check/> "Copied" : <Copy/> "Copy"}</button>
  </div>
  <pre className="overflow-x-auto px-3 pb-3 font-mono text-xs leading-5 text-[#e4e4e7]"><code>{text}</code></pre>
</div>
```
Copy uses `copyText(text)`; on `true` show "Copied" for 1500 ms; on `false` show "Copy failed" for 2000 ms (no throw).

Streaming: partial Markdown is parsed as-is (an unclosed fence renders as a code block to the end; an unclosed `**` shows literally until closed). No special handling beyond `useDeferredValue`.

### 3.3 Modify `message-content-view.tsx`

Add prop `markdown?: boolean` (default `false`, so existing tests and callers are unchanged).
- Text-only, `markdown && text` → `<ChatMarkdown source={text} />`. Text-only with empty text → `placeholder` (unchanged).
- With images: replace the text `<div className="whitespace-pre-wrap">` with `markdown ? <ChatMarkdown source={text}/> : <div className="whitespace-pre-wrap">{text}</div>`.

### 3.4 Modify `chat-area.tsx`

- Bubble class: `whitespace-pre-wrap` **only for user** bubbles: `cn("rounded-2xl px-3.5 py-2 text-sm", m.role === "user" ? "whitespace-pre-wrap bg-primary text-primary-foreground" : "bg-surface-2 text-ink")`. Add `min-w-0` to the assistant bubble so wide tables and code scroll inside it.
- Pass `markdown={m.role === "assistant"}` to `MessageContentView`.
- Nothing else changes (metrics line, Indonesian "terpotong" warning, send logic).

### 3.5 Demo reply (`src/lib/demo/chat.ts`, new) and `route.ts` demo branch

`export function demoChatReply(question: string): string` returns English Markdown:

```
### Demo reply

This is **demo mode**: a sample answer, not a live model.

You asked: _{question}_            ← only when question is non-empty (first 240 chars, as today)

On a real install this message is answered by your own model through **vLLM**, **SGLang** or **Ollama**, and each call is logged under *Monitoring*.

| Step  | Where in LLMOps |
|-------|-----------------|
| Train | Fine-tune       |
| Check | Evaluate        |
| Serve | Deploy          |

Call a served model from your own code (the exact URL and key are under Deploy › API access):

```bash
curl -s "$LLMOPS_BASE_URL/v1/chat/completions" \
  -H "Authorization: Bearer $LLMOPS_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model": "ask", "messages": [{"role": "user", "content": "Hello"}]}'
```

1. Pick a model.
2. Ask a question.
3. Compare the replies in the **Compare** tab.

More on the API format: [vLLM documentation](https://docs.vllm.ai/).
```
(The inner fence above is part of the reply string.) In `route.ts`, replace the inline Indonesian demo string with `demoChatReply(q)`; model label stays `"demo-sealion"`.

### 3.6 Unit tests (vitest)

New `src/components/ui/chat-markdown.test.tsx`:
1. Renders `## Title`, `**b**`, `_i_`, `- a`, `1. x`, a GFM table (`getByRole("table")`, a `columnheader`), and inline code.
2. Fenced block ```` ```python\nprint(1)\n``` ```` → label "python", text `print(1)`, button `Copy code`; clicking calls mocked `copyText` with `print(1)` and shows "Copied".
3. `[x](https://example.com)` → `target="_blank"`, `rel` contains `noopener` and `noreferrer`.
4. `[x](javascript:alert(1))` → no element with an `href` starting with `javascript:`.
5. `<script>alert(1)</script>` and `<img src=x onerror=alert(1)>` → `container.querySelector("script, img")` is null; the raw text is visible.
6. `![logo](https://example.com/a.png)` → no `<img>`; a link with text "Image: logo".
7. Streaming partial: render ```` "```js\nconst a = 1" ```` (unclosed) without throwing and show a code block; rerender with closing fence plus a paragraph, and both appear.
8. Single newline `"line one\nline two"` → a `<br>` is present (remark-breaks).

Extend `src/modules/playground/components/chat-area.test.tsx` (follow its existing `fetch` stub):
9. An assistant reply streamed as `"Here is **bold**"` renders a `<strong>bold</strong>` inside the assistant bubble.
10. A user message `"**not bold**"` shows the literal asterisks and no `<strong>`.

New `src/lib/demo/chat.test.ts`:
11. `demoChatReply("hi")` contains `| Step`, a ```` ```bash ```` fence, `_hi_`; `demoChatReply("")` has no "You asked"; neither matches the `FORBIDDEN` regex from `src/lib/demo/fixtures.test.ts` (copy the regex or export it).

### 3.7 Acceptance criteria (A)

- A1: Assistant replies show headings, bold/italic, lists, tables (horizontal scroll if wide), inline code, code blocks with a working Copy button, and safe links (new tab, `rel=noopener noreferrer nofollow`).
- A2: No raw HTML or `<img>` is ever produced from model text; `javascript:` links are not clickable.
- A3: Streaming keeps working: text appears token by token, no console errors, no layout jump beyond normal growth; Stop keeps the partial reply.
- A4: User bubbles unchanged (plain, line breaks kept). Images in messages unchanged.
- A5: Light and dark themes both readable (code block dark in both; tables and borders use tokens).
- A6: `markdown-preview.tsx` and Duo untouched.

---

## 4. Feature B: Playground Compare (commit 2)

### 4.1 Shared types and pure logic

**`src/lib/compare-candidates.ts`** (new; client-safe: type-only import of `EngineInfo`, value import of `ENGINES` from `@/lib/engine-catalog`, which is pure data):
```ts
export type CompareCandidate = {
  key: string;          // `${engine}::${model}`
  engine: string;       // EngineId
  engineLabel: string;  // "vLLM" | "Ollama" | …
  model: string;        // served name sent as `model`
  label: string;        // display name (m.name || m.id)
};
export function candidateKey(engine: string, model: string): string;
export function buildCompareCandidates(
  engines: EngineInfo[],
  ollamaLoaded: string[],          // names from /api/ps
  ollamaEmbeddingOnly: string[] = [] // installed ids whose capabilities are only ["embedding"]
): CompareCandidate[];
```
Rules: skip engines that are not `configured && available`. For an engine with `ENGINES[id].models === "ollama-native"`: one candidate per name in `ollamaLoaded` (dedupe on name without `:latest`), excluding names in `ollamaEmbeddingOnly` (same `:latest` normalisation); `model` = the name as `/api/ps` reports it. For other engines: one candidate per `e.models` entry. Order: engine order, then model order.

**`src/modules/playground/lib/compare.ts`** (new):
```ts
export type SlotStatus = "idle" | "waiting" | "streaming" | "done" | "stopped" | "error";
export type SlotRun = {
  status: SlotStatus; text: string; error: string | null;
  startedAt: number | null; firstTokenAt: number | null; endedAt: number | null;   // performance.now()
  server: ChatMetrics | null;
};
export const EMPTY_RUN: SlotRun;
export type CompareSettings = { system: string; temperature: number; maxTokens: number | null; oneAtATime: boolean };
export const DEFAULT_SETTINGS: CompareSettings = { system: "", temperature: 0.7, maxTokens: null, oneAtATime: false };
export type CompareMetrics = { ttftMs: number | null; totalMs: number | null; outputTokens: number | null; tokS: number | null; sample: boolean };

export function compareMetrics(run: SlotRun): CompareMetrics;
export function buildCompareBody(c: CompareCandidate, s: CompareSettings, prompt: string): {
  messages: Array<{ role: "system" | "user"; content: string }>;  // system first only when s.system.trim() !== ""
  model: string; engine: string; temperature: number; max_tokens?: number; onlyLoaded: true; compare: true;
};
export function fmtMs(v: number | null): string;     // null → "—"; < 1000 → "850 ms"; else "1.2 s"
export function fmtCount(v: number | null): string;  // null → "—"; else toLocaleString("en-US")
export function fmtTokS(v: number | null): string;   // null → "—"; else one decimal, e.g. "38.4"
```
`compareMetrics` rules (D6):
- `status === "error"` → all `null`, `sample: false`.
- `server` present → `ttftMs = pos(server.ttftMs)`, `totalMs = pos(server.totalMs)`, `outputTokens = pos(server.completionTokens)`, `tokS = pos(server.tokS)`, `sample = server.sample === true`, where `pos(v) = typeof v === "number" && v > 0 ? v : null`.
- No `server` → `ttftMs = pos(firstTokenAt - startedAt)` (when both set), `totalMs = status === "done" ? pos(endedAt - startedAt) : null`, tokens `null`, tok/s `null`, `sample: false`.
- Values are rounded: ms to integers, tok/s to 1 decimal.

**`src/modules/playground/lib/chat-stream.ts`** (new; extracted read loop, used by Compare only; ChatArea is not refactored in this plan):
```ts
export type StreamHandlers = { onDelta: (text: string) => void; onMetrics?: (m: ChatMetrics) => void };
/** POSTs to /api/chat and reads the SSE stream. Throws Error(message) on non-OK (JSON `error` or
 *  "Request failed (<status>)") and on a mid-stream `error` frame. AbortError propagates unchanged. */
export async function streamChat(body: unknown, signal: AbortSignal, h: StreamHandlers): Promise<void>;
```
Same buffering as `ChatArea.send()`, including flushing a final line without a trailing newline.

**`src/modules/playground/types.ts`**: add `sample?: boolean;` to `ChatMetrics` (doc: "true for demo sample metrics, never measured").

### 4.2 API changes

**New `GET /api/playground/compare-models`** → `src/app/api/playground/compare-models/route.ts`
```ts
export const runtime = "nodejs"; export const dynamic = "force-dynamic";
export async function GET(req: NextRequest) {
  const denied = await guardApi(req); if (denied) return denied;
  if (DEMO_MODE) return Response.json({ models: demoCompareCandidates(), sample: true });
  const engines = await listEngines();
  const ollamaUp = engines.some((e) => e.id === "ollama" && e.available);
  const [loaded, installed] = ollamaUp ? await Promise.all([listLoadedOllamaModels(), listOllamaModels()]) : [[], []];
  const embeddingOnly = installed.filter((m) => m.capabilities.length > 0 && m.capabilities.every((c) => c === "embedding")).map((m) => m.id);
  return Response.json({ models: buildCompareCandidates(engines, loaded.map((m) => m.name), embeddingOnly) });
}
```
Response: `{ models: CompareCandidate[]; sample?: true }`. No `maxDuration` (check:vercel stays green).

**Modify `POST /api/chat`** (`src/app/api/chat/route.ts`):
- `ChatBody` gains `onlyLoaded?: boolean; compare?: boolean;`.
- DEMO branch: if `body.compare === true` → `const r = demoCompareReply(body.model ?? "", q)` and return `synthesizeSseStream(r.text, body.model || "demo", { firstDelayMs: r.metrics.ttftMs, delayMs: r.delayMs, metrics: r.metrics })`. Otherwise `demoChatReply(q)` (Feature A).
- `synthesizeSseStream(content, model, opts?: { delayMs?: number; firstDelayMs?: number; metrics?: object })`: default `delayMs` 18 (unchanged behaviour); waits `firstDelayMs` (default 0) before the first content piece; if `metrics` is given, enqueue `data: {"rantai_metrics": metrics}\n\n` after the `finish_reason: "stop"` frame and before `[DONE]`. The real non-streaming fallback still calls it without opts (no metrics, unchanged).
- Real path, right after `const model = await resolveChatModel(...)`: if `body.onlyLoaded === true && ENGINES[engine.id].models === "ollama-native"`, call `listLoadedOllamaModels()`; if no loaded name matches `model` (compare without `:latest`), return **409** `{ error: \`${model} is not loaded in Ollama right now. Compare only uses models that are already in memory; load it on Deploy first.\` }`. Do not call the engine. Other engines are unaffected (they only serve what is loaded; `engineRequestModel` already refuses unknown names for SGLang/Peregrine).

### 4.3 Demo fixtures: `src/lib/demo/compare.ts` (new)

```ts
export function demoCompareCandidates(): CompareCandidate[];
// vLLM: base, ask, learn, practice (from demoEngines()), plus Ollama: "rantai-sealion-v3-ask:latest" (treated as in memory).
// Build with buildCompareCandidates(demoEngines(), ["rantai-sealion-v3-ask:latest"]).
export function demoCompareReply(model: string, prompt: string): { text: string; delayMs: number; metrics: ChatMetrics };
```
Profiles (sample, plausible, not claims):

| model | ttftMs | tokS |
|---|---|---|
| base | 190 | 41.8 |
| ask | 220 | 39.5 |
| learn | 240 | 38.9 |
| practice | 235 | 39.1 |
| rantai-sealion-v3-ask:latest | 410 | 23.6 |
| anything else | 300 | 30.0 |

Text: rotate three English Markdown variants by model (one with a 3-row table, one with a numbered list plus a short code block, one with two paragraphs and a bulleted list). Each starts with `_Sample reply from \`{model}\`, demo mode._` and mentions the first 120 chars of the prompt as `> {prompt}`.
Metrics: `completionTokens = Math.round(wordCount(text) * 1.3)`, `promptTokens = 24 + Math.ceil(prompt.length / 4)`, `tokens = sum`, `totalMs = ttftMs + Math.round(completionTokens / tokS * 1000)`, `finishReason: "stop"`, `sample: true`. `delayMs = clamp(round((totalMs - ttftMs) / pieces), 8, 60)`, where `pieces` = number of `/\S+\s*/g` matches. Names must not match the `FORBIDDEN` regex.

### 4.4 Client hook and components

**`src/modules/playground/hooks/use-compare-candidates.ts`**: `{ models: CompareCandidate[]; sample: boolean; loading: boolean; error: string | null; reload(): void }`; fetches `/api/playground/compare-models` once on mount (copy the `useEngines` pattern, including its eslint comment).

**`src/modules/playground/components/compare-view.tsx`** (main, `"use client"`). Layout (root matches Chat's frame: `flex h-full min-h-0 flex-col overflow-hidden rounded-lg border border-hairline bg-card`, inner `overflow-y-auto p-4 space-y-4`):

1. Header. **Exact** title `Compare models` (h2, `text-base font-semibold text-primary`). **Exact** subtitle: `Send one prompt to two or three models that are serving now and read the replies side by side. Each reply streams on its own and is timed separately.`
2. Demo banner (only when `sample`): **exact** `Demo: replies and timings below are samples, not measured on a live model.` (`rounded-md bg-primary-soft px-3 py-2 text-[13px] text-primary`).
3. Model slots: a row of 2–3 native `<select>` controls, `aria-label` **exact** `Model 1`, `Model 2`, `Model 3`, options grouped by `<optgroup label={engineLabel}>`, option text = `label`, value = `key`. An option already chosen in another slot is `disabled`. Defaults: the first two distinct candidates. Button **exact** `Add a model` (Plus icon; hidden at 3 slots, disabled when no unused candidate is left). Slot 3 has a remove button with `aria-label="Remove model 3"`. Under the row, `text-[12px] text-ink-soft`, **exact**: `Only models that are already running are listed. Compare never loads a model, so it does not use extra GPU memory.`
4. Settings: a toggle button **exact** `Settings` (ChevronDown / ChevronUp), collapsed by default. Contents (`compare-settings.tsx`, a controlled component `{ value: CompareSettings; onChange; disabled }`):
   - Textarea label **exact** `System prompt`, placeholder **exact** `Optional. Sent to every model.`
   - Number input label **exact** `Temperature` (min 0, max 2, step 0.1, default 0.7), help `Same for every model.`
   - Number input label **exact** `Max output tokens` (min 1, max 32768, empty = engine default), placeholder **exact** `Engine default`
   - Checkbox **exact** `Run one model at a time`, help **exact** `Slower overall, but timings are not affected by models sharing the GPU.`
5. Prompt box like Chat's composer: Textarea placeholder **exact** `Type a prompt to send to every selected model…`; Enter runs, Shift+Enter adds a newline. Button **exact** text `Run` (`aria-label="Run comparison"`, Play icon); while any slot is `waiting`/`streaming`, it becomes **exact** `Stop` (`aria-label="Stop all"`, Square icon). Run is disabled when the prompt is empty or fewer than 2 slots have a model; selects, settings and prompt are disabled while running.
6. Results grid: `grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3` (columns = slots). Each column is `compare-column.tsx` (`{ candidate; run: SlotRun }`):
   - Header: label (semibold, truncate), engine badge (`rounded bg-surface-2 px-1.5 text-[11px] text-ink-soft`), status chip with **exact** labels: idle `Ready`, waiting `Waiting`, streaming `Streaming`, done `Done`, stopped `Stopped`, error `Error`. `Sample` badge when `compareMetrics(run).sample`.
   - Body: `min-h-32 max-h-[50vh] overflow-y-auto rounded-md bg-surface-2 p-3`: `<ChatMarkdown source={run.text}/>`; empty while waiting shows `…`; error shows the message in `rounded-md border border-danger-border bg-danger-soft px-3 py-2 text-[13px] text-danger`.
   - If `run.server?.finishReason === "length"`: `text-[12px] text-warning` **exact** `Cut off at the output token limit.`
   - Footer `<dl>` in 2×2 or 4 columns, `tabular-nums`: **exact** labels `First token`, `Total time`, `Output tokens`, `Tokens/s`; values via `fmtMs`/`fmtMs`/`fmtCount`/`fmtTokS`. When a value is `—`, set `title="Not measured for this reply"`.
   - `data-testid="compare-column"` on the column root, plus `data-status={run.status}`.
7. Footnote under the grid, `text-[12px] text-ink-faint`, **exact**: `Times are measured by LLMOps from the moment it sends the request to the engine. Models that run in parallel on one GPU share it, so each can be slower than when run alone.`
8. Empty and edge states (shown instead of slots and prompt):
   - Loading: spinner plus `Loading serving models…`.
   - Fetch error: `Could not read the serving models.` plus button `Retry` (calls `reload`).
   - 0 candidates: **exact** `Nothing is serving right now. Start or load a model on Deploy, then come back.` plus `<Link href="/deploy?tab=engines" className={buttonVariants({size:"sm", variant:"outline"})}>Open Deploy</Link>`.
   - 1 candidate: **exact** `Compare needs two models that are serving. Only {label} is serving now.` plus the same link.

Run logic (inside `compare-view.tsx`):
- State: `slots: string[]` (candidate keys), `runs: SlotRun[]`, `settings`, `prompt`, `controllers = useRef<AbortController[]>([])`.
- `run()`: reset `runs` to `EMPTY_RUN` with `status: "waiting"`; create one `AbortController` per slot; `runSlot(i)` → `startedAt = performance.now()`, `streamChat(buildCompareBody(...), ctrl.signal, { onDelta: first delta sets firstTokenAt + status "streaming"; appends text, onMetrics: sets server })`; on resolve → `status: "done"`, `endedAt`; on AbortError → `status: "stopped"` (keep text); on other error → `status: "error"`, `error: message`. Every state update is a functional update on index `i` only. Parallel: `await Promise.allSettled(slots.map((_, i) => runSlot(i)))`. One at a time: a `for` loop awaiting each; if stopped, mark the remaining slots `stopped` without sending.
- `stopAll()`: abort every controller.
- Unmount: `useEffect(() => () => controllers.current.forEach((c) => c.abort()), [])`.
- No persistence. Images are not supported (text prompt only).

**Modify `playground-page.tsx`**: `TABS = [{id:"chat",label:"Chat"},{id:"compare",label:"Compare"},{id:"speech",label:"Speech"}]`. `const [compareMounted, setCompareMounted] = useState(tab === "compare")`; wrap `setTab` so choosing `compare` also sets `compareMounted = true` (no setState in an effect). Render `{compareMounted ? <div className={tab === "compare" ? "min-h-0 flex-1" : "hidden"}><CompareView/></div> : null}`. Widen the tab bar: `max-w-sm`. Update the doc comment.

**Modify `tests/demo-smoke.spec.ts`**: add `"/playground?tab=compare"` to `PAGES`.

### 4.5 Unit tests (vitest)

- `src/lib/compare-candidates.test.ts`: skips unconfigured or unavailable engines; vLLM lists all served models; Ollama lists only loaded names (pulled-but-unloaded excluded); embedding-only excluded; `:latest` dedupe; keys unique; order preserved.
- `src/modules/playground/lib/compare.test.ts`: `compareMetrics` uses server values; server zeros → `null`; no server + done → client TTFT and total, tokens and tok/s `null`; stopped → total `null`; error → all `null`; `sample` passes through; `fmtMs(null) === "—"`, `fmtMs(850) === "850 ms"`, `fmtMs(1234) === "1.2 s"`, `fmtTokS(null) === "—"`, and no formatter returns `"0"` for `null`; `buildCompareBody` puts the system message first only when non-blank, sets `onlyLoaded` and `compare`, and omits `max_tokens` when `null`.
- `src/modules/playground/lib/chat-stream.test.ts`: deltas are delivered in order across chunk boundaries; a final metrics line without a trailing newline is flushed; an error frame rejects with its message; non-OK JSON `{error}` rejects with that message; an aborted signal rejects with `name === "AbortError"`.
- `src/modules/playground/components/compare-view.test.tsx` (stub `fetch`; return `ReadableStream` bodies built from SSE strings; mock `ChatMarkdown` is not needed):
  1. Renders `Compare models`, two selects with different defaults, and the Ollama note.
  2. Run sends 2 POSTs to `/api/chat` before either resolves (parallel) with identical `messages[0]` (system), `temperature`, `max_tokens`, `onlyLoaded: true`, and different `model`.
  3. One model answers 502 `{error:"boom"}` → its column has `data-status="error"` and shows `boom`; the other reaches `done` with its text.
  4. Stop aborts all: both `init.signal.aborted === true`, columns become `stopped`, the `Run` button returns.
  5. No metrics frame → `Output tokens` and `Tokens/s` show `—`; with a frame (`completionTokens: 42, tokS: 38.4`) they show `42` and `38.4`.
  6. "Run one model at a time": the second POST starts only after the first stream closes.
  7. 0 candidates → the exact empty text and the `Open Deploy` link; 1 candidate → the exact "Compare needs two models…" text.
  8. Selecting a model in Model 1 disables that option in Model 2.
- `src/app/api/playground/compare-models/route.test.ts`: mock `@/lib/inference-engines` (`listEngines`) and `@/lib/ollama` (`listLoadedOllamaModels`, `listOllamaModels`); assert the shape and that unloaded Ollama models are absent.
- `src/app/api/chat/route.test.ts` (extend; follow its fetch-by-URL stub, add `/api/ps`): `onlyLoaded` with an unloaded Ollama model → 409 and the engine not called; a loaded model → forwarded; `onlyLoaded` on vLLM → no `/api/ps` call.
- New `src/app/api/chat/route.demo.test.ts`: `vi.hoisted(() => { process.env.NEXT_PUBLIC_DEMO_MODE = "true"; })` before importing the route. `compare: true, model: "ask"` → the stream contains `Sample reply from` and a `rantai_metrics` frame with `sample: true`, `ttftMs: 220`, `completionTokens > 0`; without `compare` → the text contains `| Step` and there is no metrics frame. (Read the whole stream; it takes about 1–2 s, so set the test timeout to 15 s.)
- `src/lib/demo/fixtures.test.ts`: add a case where `demoCompareCandidates()` has ≥ 3 entries with unique keys; every `demoCompareReply(model, "x")` for those candidates satisfies `totalMs > ttftMs > 0` and `sample === true`; JSON does not match `FORBIDDEN`.

### 4.6 Acceptance criteria (B)

- B1: `/playground?tab=compare` opens the Compare tab; Chat and Speech still work; a running comparison survives switching to Chat and back.
- B2: Only serving models are selectable (Ollama: only in memory). No request ever makes Ollama load a model; a stale Ollama pick gets a 409 message in its column only.
- B3: One prompt goes to 2–3 models in parallel (or one at a time when chosen) with the same system prompt, temperature and max tokens; each column streams independently.
- B4: A failure in one column never affects the others; Stop cancels all and keeps the partial text.
- B5: The four metrics show measured values; anything not measured shows `—`, never `0`.
- B6: Demo: sample replies stream with staggered starts; every column and the banner say "Sample".
- B7: No new persistence; nothing is written in demo.

---

## 5. Feature C: Dashboard "Get started" (commit 3)

### 5.1 New `src/modules/dashboard/components/get-started.tsx`

`"use client"`; no fetch; imports only `next/link`, lucide icons (`MessageSquareMore`, `Sparkles`, `Radio`, `ArrowRight`, `ChevronUp`, `ChevronDown`), `Card`, `buttonVariants`, `cn`.

Collapse state: copy the `review-queue.tsx` pattern: key `llmops.dashboard.getStarted`, custom event `llmops-get-started`, `useSyncExternalStore(subscribe, () => read() === "collapsed", () => false)`; Hide writes `"collapsed"`, Show removes the key; try/catch around storage (private mode).

Expanded markup:
```
<section aria-labelledby="get-started-heading" className="space-y-3">
  <div className="flex items-center justify-between">
    <h2 id="get-started-heading" className="text-base font-semibold leading-6 text-primary">Get started</h2>
    <button … aria-expanded="true" aria-controls="get-started-body">Hide <ChevronUp/></button>   (ghost, size sm)
  </div>
  <div id="get-started-body" className="space-y-3">
    <div className="grid grid-cols-1 gap-3 md:grid-cols-3"> 3 × Card </div>
    <nav aria-label="Learn" className="flex flex-wrap items-center gap-2"> "Learn" label + 6 links </nav>
  </div>
</section>
```
Collapsed: one row `rounded-lg border border-border bg-surface-2 px-3 py-2 flex items-center justify-between`: `<h2 id="get-started-heading">Get started</h2>` plus `text-ink-soft` "Try, train or deploy a model." plus button **exact** `Show` (`aria-expanded="false"`).

Cards (`Card` with `shadow-[0_1px_2px_rgba(0,0,0,0.1)]`, like MetricCard; icon in a `rounded p-1` tile reusing MetricCard colour pairs: info / purple / success). **Exact** copy:

| Title | Description | Button (Link, `buttonVariants({ size: "sm" })`) | href |
|---|---|---|---|
| Try a model | Chat with a model that is serving now, or compare two or three side by side. | Open Playground | `/playground` |
| Train a model | Fine-tune a base model on your own dataset with LoRA, then check it in Evaluate. | Start fine-tuning | `/finetune` |
| Deploy a model | Serve a model on vLLM, SGLang or Ollama and call it through an OpenAI-compatible API. | Go to Deploy | `/deploy` |

Learn row: label `Learn` (`text-[13px] font-medium text-ink-soft`), then links styled as chips `inline-flex items-center gap-1 rounded-full border border-hairline px-3 py-1 text-[13px] text-ink hover:bg-surface-2` with a trailing `ArrowRight size-3`. **Exact** text and href:

1. `Prepare a dataset` → `/datasets`
2. `Compare base vs fine-tune` → `/evals?tab=retention`
3. `Compare models side by side` → `/playground?tab=compare`
4. `Serve via the API gateway` → `/deploy?tab=access`
5. `Try speech` → `/playground?tab=speech`
6. `Run on CPU or edge` → `/deploy?tab=edge`

### 5.2 Modify `src/app/(app)/dashboard/page.tsx`

Insert `<GetStarted />` directly after the header `<div className="border-b …">` and **before** the `{!data ? … : …}` block, so it renders on first paint regardless of loading or error. No other change (no new fetch, no change to `loadSummary`/`loadLastEval`).

### 5.3 Unit tests

`src/modules/dashboard/components/get-started.test.tsx`:
1. Renders heading `Get started`, three links `Open Playground` / `Start fine-tuning` / `Go to Deploy` with the hrefs above, and six Learn links with exact hrefs.
2. `fetch` is stubbed with `vi.fn()` and is **not called** after render.
3. Clicking `Hide` → the cards are gone, `Show` is visible, `localStorage.getItem("llmops.dashboard.getStarted") === "collapsed"`; unmount plus re-render → still collapsed; `Show` → expanded and the key removed.
4. localStorage throwing (stub `getItem` to throw) → renders expanded, no crash.

### 5.4 Acceptance criteria (C)

- C1: "Get started" is visible immediately on `/dashboard`, before the overview numbers finish loading.
- C2: Three cards plus six Learn links all navigate to the right page or tab.
- C3: Hide/Show works and survives reload; a collapsed user may see a one-frame expanded flash on first paint (accepted).
- C4: No extra network request; the Dashboard request list is identical to before.
- C5: Light and dark both correct; layout ok at 1440×900 and 1280×800 (the app is not for phones).

---

## 6. Global gates (run after each feature, all green before its commit)

```bash
export PATH=<node22>/bin:$PATH                         # see 0.1
cd /media/idham/Data/Project/NQRust-LLMOps
npm ci                                                 # after Feature A, the lockfile includes the new deps
npx tsc --noEmit
npm run lint
npm run check:vercel
NODE_OPTIONS=--experimental-require-module npm test
npm run build                                          # normal build
NEXT_PUBLIC_DEMO_MODE=true npm run build               # demo build (run last; it overwrites .next)
```
If vitest fails to load react-markdown (ESM), add `test.server.deps.inline: [/react-markdown/, /remark-/, /micromark/, /mdast-/, /unified/]` to `vitest.config.ts` and note it in the log.

Serve the demo build for Haiku (as in the `demo-smoke.spec.ts` header):
```bash
RANTAI_DATA_DIR=$(mktemp -d) APP_PASSWORD= NEXT_PUBLIC_DEMO_MODE=true npx next start -p 3917
npx playwright install chromium   # if missing
BASE_URL=http://localhost:3917 APP_PASSWORD=rantai-admin npx playwright test tests/demo-smoke.spec.ts tests/cherrypick-demo.spec.ts
```

---

## 7. Haiku test script

### 7.1 New spec `tests/cherrypick-demo.spec.ts` (the executor writes it; Haiku runs it and reviews the screenshots)

Copy the demo-detection `beforeAll`/`beforeEach` skip and the `watch(page)` helper from `demo-smoke.spec.ts`. Screenshots go to `test-results/cherrypick/<name>.png` (viewport 1440×900, not full-page unless noted). Every test ends with `expect(w.pageErrors).toEqual([])` and no 5xx except the ones it fakes itself.

| ID | Steps | Must be visible / true | Screenshot |
|---|---|---|---|
| D1 | `emulateMedia({colorScheme:"light"})`, goto `/dashboard` (`domcontentloaded`) | Heading "Get started" visible within 3 s; 3 card buttons; 6 Learn links with exact hrefs | `cp-01-dashboard-light` |
| D2 | Click `Hide`; reload | Collapsed row with `Show`; cards absent after reload | `cp-02-dashboard-collapsed` |
| D3 | Click `Show`; `emulateMedia({colorScheme:"dark"})`; reload; wait `networkidle` | Cards readable, numbers loaded below | `cp-03-dashboard-dark` (fullPage) |
| D4 | Click `Compare models side by side`; back; click `Open Playground`; back; `Start fine-tuning`; back; `Go to Deploy` | URLs `/playground?tab=compare`, `/playground`, `/finetune`, `/deploy` | none |
| M1 | Light; goto `/playground`; type `Show me a table` + Enter; wait for the assistant `table` | Inside the assistant bubble: a `table`, a `pre`, button "Copy code", link "vLLM documentation" with `target=_blank` and `rel` containing `noopener` | `cp-04-chat-markdown-light` |
| M2 | Same as M1 but screenshot as soon as the first assistant text appears (before the table) | No error, partial text renders | `cp-05-chat-streaming` |
| M3 | `context.grantPermissions(["clipboard-read","clipboard-write"])`; click "Copy code" | Button shows "Copied" | none |
| M4 | Dark; reload; send `**not bold**` | User bubble shows literal `**not bold**`; assistant Markdown readable in dark | `cp-06-chat-markdown-dark` |
| C1 | Light; goto `/playground?tab=compare` | "Compare models", demo banner "Demo: replies and timings below are samples…", selects "Model 1"/"Model 2" with different values | `cp-07-compare-empty` |
| C2 | `Add a model`; Model 3 = `rantai-sealion-v3-ask:latest`; open `Settings`; System prompt `Answer briefly.`; Temperature `0.2`; prompt `What is LoRA?`; record `/api/chat` requests; click `Run`; screenshot while ≥ 1 column is `data-status="streaming"` | 3 POSTs to `/api/chat` started within 1 s of each other; every body has `messages[0] = {role:"system",content:"Answer briefly."}`, `temperature: 0.2`, `onlyLoaded: true`, distinct `model` | `cp-08-compare-streaming` |
| C3 | Wait until all 3 columns are `done` (timeout 20 s) | Each column: "Sample" badge, 4 metric values none equal to `0` or `—`, reply has Markdown (a list or table) | `cp-09-compare-done-light` (fullPage), then dark: `cp-10-compare-done-dark` |
| C4 | Run again; click `Stop` as soon as one column is streaming | All columns `stopped` or `done` within 3 s; `Run` back; stopped columns show `—` for Total time | `cp-11-compare-stopped` |
| C5 | `page.route("**/api/chat")`: if the JSON body `model === "learn"` → `fulfill({status:502, json:{error:"Engine returned 502"}})`, else `continue()`; set Model 2 = `learn`; Run | Model 2 column `error` with "Engine returned 502"; others `done` | `cp-12-compare-one-fails` |
| C6 | `page.route`: if `model === "base"` → `fulfill({status:200, contentType:"text/event-stream", body:'data: {"choices":[{"delta":{"content":"Hi"}}]}\n\ndata: [DONE]\n\n'})`; Model 1 = `base`; Run | Model 1 `done`, "Output tokens" and "Tokens/s" show `—`, "First token" is not `0` | `cp-13-compare-missing-metrics` |
| C7 | Run; while streaming click tab `Chat`, then `Compare` | Replies still there and still progressing or done | none |

### 7.2 Checks that need the GB10 box (only after the user approves deploying a release there; Haiku does these by hand with the browser and saves screenshots as `box-*.png`)

| ID | Check | Pass |
|---|---|---|
| BX1 | Chat with a real vLLM model: `Give me a markdown table of three Indonesian islands with their largest city, then a Python function that adds two numbers.` | Table and code block render while streaming without flicker or console errors; Copy works over the box's HTTP LAN address (`copyText` fallback). `box-01-chat-markdown` |
| BX2 | Long reply (`Write 600 words about LoRA.`), press Stop mid-way | Partial Markdown stays rendered; no stuck spinner. `box-02-chat-stop` |
| BX3 | Compare `base` vs `ask` (vLLM) with the same prompt | Both stream; metrics are real numbers, TTFT < Total, tok/s > 0; values roughly match the Chat tab for the same model. `box-03-compare-vllm` |
| BX4 | Before and after BX3, open Deploy › Engines and note the Ollama models in memory | The Compare list showed only in-memory Ollama models; after running, no new Ollama model is in memory. `box-04-memory-before`, `box-05-memory-after` |
| BX5 | Select an in-memory Ollama model in Compare, unload it on Deploy (another tab), then Run | That column shows "… is not loaded in Ollama right now …"; other columns fine; Ollama still has it unloaded. `box-06-only-loaded` |
| BX6 | "Run one model at a time" on vs off with the same two models | Sequential TTFTs are ≤ the parallel ones (or equal); both runs complete. `box-07-sequential` |
| BX7 | Peregrine (if configured): its served model appears in Compare and answers | Metrics shown or `—` where the CPU engine gives no usage. `box-08-peregrine` |
| BX8 | Dashboard on the box | "Get started" visible immediately; overview numbers load as fast as before (DevTools network: no new request); Chat usage count went up by the number of compare columns run (documented: compare calls are logged like chat calls). `box-09-dashboard` |

---

## 8. Risks

| Risk | Mitigation |
|---|---|
| react-markdown (ESM) in vitest/Next 16 | Gate 6 runs both builds; vitest inline fallback documented in §6. |
| Re-parsing the whole reply on every token (3 columns × long replies) | `memo` plus `useDeferredValue` in `ChatMarkdown`; replies are capped by `CHAT_MAX_TOKENS` (default 4096). If jank shows on the box, throttle deltas to `requestAnimationFrame` (follow-up). |
| Parallel requests on one GPU distort TTFT and tok/s | Footnote plus "Run one model at a time" option. |
| Ollama list race (model unloaded after listing) would auto-load | `onlyLoaded` → 409 before contacting the engine. |
| vLLM/SGLang with many requests: 3 concurrent 10-minute streams | Existing 10-minute server cap per request; Stop aborts via `req.signal`. |
| Compare calls inflate the Dashboard "Chat usage" | Accepted and documented (BX8); they are real inference calls. |
| `remark-breaks` changes how existing replies wrap | Matches today's `pre-wrap` line breaks; covered by test A8. |
| Demo copy tripping the demo-smoke `BAD_TEXT` regex | Copy is fixed in this plan; `/playground?tab=compare` added to PAGES. |
| localStorage collapse flash | Accepted (one frame); the server snapshot is "expanded". |
| `/evals?tab=retention` depends on the legacy alias | Verified in `evals-page.tsx` (`TAB_ALIASES.retention` plus `benchView` init); D4 and test 1 cover it. |
| Bundle size | Only the Playground chunk grows (about 45 KB gzipped); the Dashboard does not import ChatMarkdown. |
| Node 22 missing in the scratchpad | §0.1 install step. |

## 9. Out of scope (follow-ups)

KaTeX math, Mermaid, syntax highlighting, images in Compare, saving or exporting comparisons, LLM-judge scoring, comparing through gateway API keys, refactoring `ChatArea` onto `streamChat`, replacing `markdown-preview.tsx` in Duo.
