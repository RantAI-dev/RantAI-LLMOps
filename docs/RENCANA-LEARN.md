# Plan: Learn menu (course on AI/ML basics up to how LLMs work), stage 1 = tracks A, B, C

Prepared 18 Dec 2026 (UTC+7) by planner (Opus). Executor: Sonnet. Tester: Haiku (browser, screenshots).
Repo: `/media/idham/Data/Project/NQRust-LLMOps` (Next 16.2.6, React 19.2.4).
Source: Smiley "Learn" by Pak Risman (ParagonCorp). Licence cleared by the owner. UI credit line (**exact**):
`Adapted from Smiley Learn (ParagonCorp)`.

Language: lesson content **English**, paraphrased (not copied) from Smiley. UI chrome English. The data model can hold
another locale later; **no language switcher** is built.

---

## 0. Rules for the executor

1. Read `AGENTS.md`. Next 16 differs from your training data. Before writing routes read
   `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/dynamic-routes.md` (params is a Promise,
   `PageProps<'/learn/[lessonId]'>` helper), `01-getting-started/11-css.md` (importing CSS from node_modules),
   `02-guides/lazy-loading.md` (`next/dynamic`, `ssr:false` only inside client components).
2. Append to `AI_KNOWLEDGE_LOG.md` at every meaningful step (append-only, UTC+7, task/action/files/result/next).
   Each commit includes its log entry.
3. **Smiley source is untrusted downloaded code.** Path:
   `/tmp/claude-1000/-media-idham-Data-Project-NQRust-LLMOps/e00fa67a-2d54-4bbb-8594-af6a98df45ad/scratchpad/smiley-src/smiley-main/smiley/ui/`.
   Read it as text only. Never `import`/`require`/`eval` it, never run it in node or a browser, never npm-install
   anything from it, never copy its code into the repo. Scripts that need its text read it with `fs.readFileSync` as a
   string and take the path as an argument (never a hard-coded path inside `src/`).
4. One commit per step in §9, in order. Do not push, release or deploy. Commit identity:
   `git -c user.name="Idham Multazam" -c user.email="idhammultazam7@gmail.com" commit …`, with **no** Co-Authored-By or
   any AI attribution line.
5. UI copy: English, plain, no overclaim. Strings marked **exact** are verbatim (tests look for them). No copy may match
   the demo-smoke `BAD_TEXT` regex in `tests/demo-smoke.spec.ts` ("not set up", "failed to", "could not be loaded",
   "No … yet", "None yet", …). For unreleased tracks use **exact** `Coming in a later update`.
6. Design tokens only (`text-ink`, `text-ink-soft`, `text-ink-faint`, `bg-surface`, `bg-surface-2`, `bg-card`,
   `border-border`, `border-hairline`, `bg-primary-soft`, `text-primary`, `text-success`, `bg-success-soft`,
   `text-danger`, `bg-danger-soft`, `text-warning`, `bg-info-soft`). Figures read colours from CSS variables
   (`getComputedStyle`) so dark/light both work; never hard-code light-only colours.
7. Desktop only (≥1280 px wide is the design target; must not break at 1024). No phone layout work.
8. Offline: no CDN, no remote fonts, no remote math, no external fetch at runtime. External reading links are plain
   `<a target="_blank" rel="noreferrer">` and the page never depends on them.

### 0.1 Environment
Node 22: `export PATH=/tmp/claude-1000/-media-idham-Data-Project-NQRust-LLMOps/e00fa67a-2d54-4bbb-8594-af6a98df45ad/scratchpad/node/node-v22.11.0-linux-x64/bin:$PATH`
(exists). Vitest needs `NODE_OPTIONS=--experimental-require-module`. Typecheck `npx tsc --noEmit`. Lint
`npx eslint . --ignore-pattern 'deployer/**'`. Also run `npm run check:vercel`. numpy is NOT installed locally (see §6.4, c12).

---

## 1. Findings

### 1.1 Smiley Learn (A–C)
| Item | Finding |
|---|---|
| Files | a1–a4, b1–b3: `js/tutorlessons.js`; c1–c9: `js/tutorlessons2.js`; a5–a7, b4, c10, c11: `js/tutorlessons4.js`; a8, b5, c12: `js/tutorlessons-x.js`. Goals/takeaways/exercises/extra checks/readings for a1–a7, b1–b4, c1–c11: `js/tutorlessons-meta1.js` (`A("a1", {...})` = `Tutor.augment`). a8/b5/c12 carry these inline. Shell/tracks/paths/progress: `js/tutor.js`. Drawing kit: `js/tutorviz.js`. Maths: `js/tutorlab.js`. |
| Lesson object | `{ id, track, title, mins, blurb, terms[], keywords, prereq[], body[], quiz{q, options[{label, right?, why}]}, checks[], exercises[{q, answer:number\|string\|string[], tol?, abs?, unit?, hint, solution}], goals[], takeaways[], readings[{title, who, year, url, why}], stanford[{course, lec}], unlocks{text, view?, label?} }` |
| Body blocks | string (Markdown with `$math$`, `**bold**`, `[[termKey\|text]]` glossary links, ```` ```python ```` fences), `{h}` heading, `{note}`/`{aside}`/`{warn}` callouts, `{fig}` figure, rarely `{html}`. |
| Counts (A–C, body + meta, static count) | 25 lessons · ~27,800 words · 51 check questions (2 per lesson, 3 in a8) · 78 exercises · 39 figures · ~700 inline `$…$` formulas · Smiley minutes total 198. Long lessons: a8 (~2,600 words), b5 (~1,800), c12 (~2,800, full numpy listing). |
| Quiz behaviour | Every option has an explanation. Options are written right-first and shuffled by a deterministic per-question seed. Lesson marked done when first question answered right. |
| Exercises | Numeric answers checked with relative tolerance (default 2%) and `abs`; accept `1.5e9`, `1.5b`, `2k`, commas stripped. Hint button, "Worked solution" button. |
| Progress | localStorage `smiley.tutor.v1` = `{seen, done, quiz, ex, last}`. Advisory, nothing gated. |
| Figures | Canvas "stages" with transport/controls. **Track A/B figures compute their own maths live** (seeded MLP, BPE, skip-gram, n-gram, optimisers). **~9 Track C figures need a trained micro-transformer** loaded from `ui/assets/tutor-micro.json` (132 KB; cfg D=32, L=2, H=4, F=64, T=32, V=44; RMSNorm pre-norm, RoPE θ=10000, SwiGLU, tied embedding; trained on a synthetic 44-word corpus with "ledger" sentences so that one head becomes an induction/copy head). |
| a3 "The playground" | A TensorFlow-Playground-style MLP trained in the window. Datasets (circle, xor, spiral, …), inputs x₁, x₂ and optional "+ squares" (x₁², x₂², x₁x₂), width presets, learning rate, Train/Pause/Reset, per-neuron thumbnails, loss curve, gradient-direction overlay. |
| Smiley-specific bits | References to Smiley's Explore/Benchmarks/GGUF views and "unlocks" buttons. These do not exist in LLMOps and must be replaced or dropped (§6.3). |

Figure inventory (A–C), with lesson: a1 dot, matmul, space · a2 neuron, acts, layer · a3 playground · a4 descent, chain ·
a5 softmax, surprise · a6 optim, schedule · a7 gap · a8 depth, curves · b1 split, merge, encode · b2 embed, arith ·
b3 ngram · b4 window · b5 bptt · c1 bottleneck · c2 qkv · c3 matrix, graph · c4 heads · c5 rope · c6 resid, mlp ·
c7 norm · c8 flow · c9 sample, generate · c10 circuits · c11 shape · c12 count.

### 1.2 LLMOps
| Area | Finding | File |
|---|---|---|
| Nav | `navGroups({duo})` → Home, Build, Run, Monitor, (Apps). `SETTINGS_NAV` pinned at bottom. Header "Go to a page…" = `searchNav(groups, q)` over labels + `keywords`. Test in `nav.test.ts` asserts the exact label list. | `src/components/layout/nav.ts`, `app-shell.tsx` |
| Scrolling | The page scrolls **inside** AppShell's `<div className="… overflow-y-auto …">`, not the window. TOC scroll-spy and "scroll to section" must use that element (find via `el.closest('[data-app-scroll]')`; add `data-app-scroll` to that div). | `app-shell.tsx` |
| Routes | `src/app/(app)/<name>/page.tsx` renders `<XPage/>` from `src/modules/<name>/index.ts`. `(app)/layout.tsx` calls `await connection()` so all app pages are dynamic. | e.g. `prompts/page.tsx` |
| Auth | `src/proxy.ts` gates every page with the shared password. Learn needs no API route, so no `guardApi`. | |
| Demo | `DEMO_MODE` (`NEXT_PUBLIC_DEMO_MODE`). Learn has no data dependency, so it behaves identically. | `src/lib/demo.ts` |
| localStorage pattern | `useSyncExternalStore` + custom event + try/catch. | `src/modules/duo/components/learning/review-queue.tsx` L18–54 |
| Markdown | `react-markdown`, `remark-gfm` present; `ChatMarkdown` is a client component for chat. **No KaTeX/remark-math/rehype-katex.** | `src/components/ui/chat-markdown.tsx` |
| UI kit | button, card, progress, segmented-tabs, tabs, tooltip, dialog, input, breadcrumb, empty-state, typography. lucide icons (`GraduationCap`). | `src/components/ui/*` |
| CSP | `font-src 'self' data:`, `style-src 'self' 'unsafe-inline'`, `connect-src 'self' …`. KaTeX CSS/fonts bundled by Next are `'self'`: OK. | `next.config.ts` |
| Tests | Vitest jsdom `src/**/*.test.ts(x)`. Playwright `tests/*.spec.ts` with global login; demo specs skip unless the login page shows "Demo mode"; screenshots pattern in `tests/cherrypick-demo.spec.ts`. | |
| Dashboard | "Get started" has its own small "Learn" link row (feature links). Leave it untouched in stage 1 (keeps `cherrypick-demo.spec.ts` green). | `src/modules/dashboard/components/get-started.tsx` |

---

## 2. Decisions

| # | Decision | Reason |
|---|---|---|
| D1 Content format | **Typed TS data per lesson** (`content/en/lessons/a1.ts` exports `Lesson`), prose as Markdown strings with `$…$` / `$$…$$` math. **Not MDX, not JSON.** | Type-checks quizzes/exercises/figure ids; vitest imports content directly for integrity checks; mirrors Smiley's block structure so paraphrasing is block by block; no MDX toolchain; JSON loses types and comments (source map). |
| D2 Rendering | Lesson body rendered in a **Server Component** with `react-markdown` + `remark-gfm` + `remark-math` + `rehype-katex`. Quiz/exercise text is pre-rendered on the server and passed as `ReactNode` props into small client components. | KaTeX JS never ships to the browser; only `katex/dist/katex.min.css` + its woff2 fonts, bundled locally by Next (offline). Lesson text is not in the client JS bundle. |
| D3 New deps | `katex`, `remark-math`, `rehype-katex` (all MIT; same unified/remark family already used). Nothing else. No chart libs: figures are hand-written SVG (default) or `<canvas>` (only where pixels are needed: playground boundary, optimiser surface, heatmaps). | ~700 formulas need real math typesetting. |
| D4 Bundle | Catalog (`course.ts`: tracks + lesson stubs) is tiny. Lesson modules loaded server-side through an id → `() => import()` map. Figures are client components loaded per lesson through a registry of `next/dynamic(..., { ssr:false, loading: skeleton of fixed height })`. Micro-transformer weights are loaded with dynamic `import()` only by Track C figures. Search index is a lazily imported client chunk (on first focus of the search box). | Only the figures of the open lesson download. |
| D5 Progress | **Browser localStorage**, key `rantai.learn.v1`, versioned, validated on read, `useSyncExternalStore`. "Reset progress" action on the overview (confirm dialog). | Single-admin app; progress is advisory; zero API surface; identical in demo/Vercel. Cost: per browser; say so in the reset dialog. |
| D6 Nav | `LEARN_NAV` pinned at the bottom section **above Settings**, label **exact** `Learn`, icon `GraduationCap`, href `/learn`, keywords `["course","tutorial","lessons","neural network","attention","transformer","tokens","embeddings","backpropagation","how llms work"]`. `searchNav` searches it too. | Learn is a resource, not a step of the Build→Run→Monitor workflow. |
| D7 Routes | `/learn` (overview), `/learn/[lessonId]` (lesson). Planned (unreleased) lesson ids and unknown ids → `notFound()`. Overview shows planned lessons greyed with `Coming in a later update`. | Full 85-lesson syllabus visible from day one; later stages only add content files and flip `status`. |
| D8 Locale | Content lives under `content/en/`. A `LOCALE = "en"` constant selects the folder. Chrome strings for Learn go in `learn/strings.ts` (English only). | Another locale later = new folder + strings file + reading speed constant. No switcher now. |
| D9 Reading time | Computed: `ceil(words / 200 + 0.75 × interactiveFigures + 0.5 × exercises)` minutes, words counted on prose with math/code stripped. Shown as "7 min read". | Honest, consistent. |
| D10 Micro-transformer | Write **our own** TS implementation (`lib/micro.ts`: forward + backward + AdamW, Float32Array), our own synthetic corpus (`lib/corpus.ts`), our own seeded trainer script (`scripts/learn/train-micro.mts`, run with Node 22), commit the resulting `weights.json` (~130 KB). Same architecture class as the lessons describe (D=32, L=2, H=4, F=64, T=32, RMSNorm, RoPE, SwiGLU, tied head). | Track C's best figures need a real trained model; our own keeps provenance clean, is reproducible, and lets c12's "from scratch" lesson match the in-app model. |
| D11 Figures | Tiers in §6. Every figure states in its caption whether numbers are computed live, precomputed by a script (named), or a schematic. Respect `prefers-reduced-motion` (no autoplay). | Honesty + accessibility. |
| D12 Demo | No demo branches. Add `/learn`, `/learn/a1`, `/learn/c3` to demo-smoke `PAGES`. | Learn is static content. |

---

## 3. Data model (`src/modules/learn/types.ts`)

```ts
export type TrackId = "a"|"b"|"c"|"r"|"d"|"s"|"e"|"m"|"p"|"g"|"f"|"w";
export type LessonId = `${TrackId}${number}`;                // "a1".."w6"
export type Track = { id: TrackId; code: string /* "A" */; name: string; subtitle: string; blurb: string;
  tone: "blue"|"teal"|"purple"|"red"|"amber"|"green"|"slate"; lessons: LessonStub[] };
export type LessonStub = { id: LessonId; title: string; status: "available"|"planned" };

export type Block =
  | { kind: "p"; md: string }                                 // Markdown, $inline$, $$display$$, [[term|text]], ```code```
  | { kind: "h"; id: string; text: string }                   // id: kebab-case, unique per lesson → anchor + TOC
  | { kind: "callout"; tone: "note"|"aside"|"warn"; title?: string; md: string }
  | { kind: "figure"; id: FigureId };                         // FigureId = keyof registry, e.g. "a1-dot"

export type Option = { md: string; correct?: true; why: string };   // exactly one correct (tested)
export type Question = { id: string /* "q1" */; prompt: string; options: Option[] };   // >= 3 options
export type Exercise = { id: string /* "e1" */; prompt: string;
  answer: { type: "number"; value: number; tol?: number /* rel, default 0.02 */; abs?: number; unit?: string }
        | { type: "text"; accept: string[] };
  hint: string; solution: string };
export type Reading = { title: string; authors: string; year: number; url?: string; why: string };
export type TryIt = { text: string; href: string; label: string };  // only real LLMOps pages (tested)

export type Lesson = {
  id: LessonId; track: TrackId; title: string; blurb: string;
  keywords: string[]; terms: string[] /* glossary keys */; prereq: LessonId[];
  goals: string[]; body: Block[]; takeaways: string[];
  checks: Question[]; exercises: Exercise[]; readings: Reading[]; tryIt?: TryIt;
  source: { smileyId: string; files: string[] };              // provenance for review, not rendered
};
```

Progress (`rantai.learn.v1`):
```ts
type LearnProgress = { v: 1;
  lessons: Record<string, { opened?: number; completed?: number;               // epoch ms
                            checks?: Record<string, number>;                     // question id → picked option index
                            ex?: Record<string, { solved?: true; hint?: true; solution?: true }> }>;
  last?: { lessonId: string; sectionId?: string; at: number } };
```
"Completed" = user pressed **exact** `Mark as complete`, OR all checks answered correctly (auto). Un-complete allowed.

---

## 4. Files

```
src/app/(app)/learn/layout.tsx              imports "katex/dist/katex.min.css"; plain wrapper
src/app/(app)/learn/page.tsx                <LearnHome/>
src/app/(app)/learn/[lessonId]/page.tsx     async; await params; getLesson → notFound(); generateMetadata (title)
src/modules/learn/index.ts
src/modules/learn/types.ts
src/modules/learn/strings.ts                chrome strings (en)
src/modules/learn/content/course.ts         12 tracks, 85 stubs (titles from the outline; A–C "available")
src/modules/learn/content/glossary.ts       term key → { term, short } (paraphrased; only terms used by A–C)
src/modules/learn/content/load.ts           id → () => import("./en/lessons/<id>"); getLesson(id); availableIds()
src/modules/learn/content/en/lessons/a1.ts … c12.ts
src/modules/learn/content/search-index.ts   builds index from all available lessons (imported lazily by client)
src/modules/learn/lib/reading-time.ts | parse-number.ts | judge.ts | shuffle.ts | search.ts | slug.ts
src/modules/learn/lib/progress-store.ts     useSyncExternalStore store (read/validate/migrate/write/reset)
src/modules/learn/lib/rng.ts                seeded PRNG (own code: splitmix32 + xorshift128)
src/modules/learn/lib/nn.ts                 dense MLP, tanh/relu/sigmoid, backprop, SGD/momentum/Adam (A track)
src/modules/learn/lib/datasets2d.ts         circle, xor, gauss, spiral (seeded)
src/modules/learn/lib/bpe.ts | ngram.ts | corpus.ts | micro.ts | sampling.ts | param-count.ts
src/modules/learn/components/learn-home.tsx        (server) overview
src/modules/learn/components/course-progress.tsx   (client) progress ring/bars + Continue card
src/modules/learn/components/lesson-search.tsx     (client) search box + results
src/modules/learn/components/lesson-view.tsx       (server) lesson page layout
src/modules/learn/components/lesson-markdown.tsx   (server) react-markdown + math + glossary links
src/modules/learn/components/glossary-term.tsx     (client) tooltip
src/modules/learn/components/lesson-toc.tsx        (client) sticky TOC + scroll-spy
src/modules/learn/components/track-rail.tsx        (server) left rail (lessons of the track, done ticks via client child)
src/modules/learn/components/check-question.tsx    (client)
src/modules/learn/components/exercise-card.tsx     (client)
src/modules/learn/components/lesson-footer.tsx     (client) Mark as complete + prev/next + keyboard
src/modules/learn/components/lesson-tracker.tsx    (client) records opened/last section
src/modules/learn/figures/registry.ts              FigureId → dynamic(() => import("./a1-dot"), { ssr:false, loading })
src/modules/learn/figures/figure-frame.tsx         card: title, body, controls row, caption, "computed live"/"schematic" tag
src/modules/learn/figures/use-theme-colors.ts      reads CSS vars, re-reads on theme change
src/modules/learn/figures/<lesson>-<name>.tsx      one file per figure
src/modules/learn/figures/micro/weights.json       trained weights (step S4a)
scripts/learn/train-micro.mts                      seeded trainer → weights.json (+ metrics)
scripts/learn/precompute-embeddings.mts            b2: skip-gram on our corpus → 2D coords json
scripts/learn/overlap-check.mjs                    paraphrase overlap report (reads Smiley text as text; path argument)
tests/learn-demo.spec.ts                           Playwright
```
Edits: `src/components/layout/nav.ts` (+`LEARN_NAV`, `searchNav` includes it), `app-shell.tsx` (render `LEARN_NAV`
above Settings; add `data-app-scroll` to the scrolling div), `nav.test.ts`, `tests/demo-smoke.spec.ts` (PAGES).

---

## 5. UI/UX

### 5.1 Overview `/learn`
- Header: H1 **exact** `Learn`, subtitle "A course from vectors to how a large language model works. Runs entirely
  on this server." Course stats from data (available lessons, figures, exercises). Credit line under it, small.
- Continue card (if `last`): "Continue: C3 · The attention matrix, and the causal mask", button `Continue`.
  Otherwise "Start with A1" button.
- Overall progress: "4 of 25 lessons completed" + `Progress` bar (counts only available lessons).
- Search box (placeholder **exact** `Search lessons…`, `/` focuses it): results list lesson code + title + matched
  heading/snippet with the term highlighted; Enter opens the top hit; ↑/↓ move; Esc clears.
- Track cards in syllabus order A B C R D S E M P G F W: code badge (track tone), name, subtitle, blurb, per-track
  progress bar, ordered lesson list (code, title, reading time, ✓ when complete, "in progress" dot when opened).
  Planned tracks are visibly muted with `Coming in a later update`, lessons listed but not links.
- Optional "Suggested paths" strip (Build one / Use one well / Look inside one) as track chips. Text paraphrased.
- Overflow menu: `Reset progress` (dialog: "Progress is stored in this browser only. Reset it?").

### 5.2 Lesson `/learn/a1`
Three columns inside the page: left track rail (220 px, sticky; lessons of the track with ✓), centre article
(max-w ~720 px, `text-[15px] leading-7`), right TOC (200 px, sticky).
- Breadcrumb `Learn › A · Foundations › A1`. Kicker `A1 · Lesson 1 of 8 · 7 min read`. Title. Blurb.
- "Before this" prereq chips (links). "You will be able to" goals list.
- Body blocks. Headings get anchors (hover `#` copy link). Callouts styled by tone. Glossary terms dotted underline
  with tooltip definition. Code blocks reuse the dark code style with Copy (copyText). Display math centred, scrolls
  horizontally if wide.
- Figures in `FigureFrame`: title, interactive body, controls (native `<input type=range>`, buttons, selects, all
  keyboard operable with visible labels and live numeric readouts), caption, a tag `Computed live` /
  `Precomputed` / `Schematic`. Fixed height skeleton while loading (no layout shift). Errors are caught per figure by an
  error boundary showing "This figure did not render." (must not match BAD_TEXT).
- "Key takeaways" box.
- "Check your understanding": each question card, options in deterministic shuffled order; clicking an option marks it,
  shows `Correct.` or `Not quite.` + that option's explanation; the right option is highlighted after a wrong pick only
  if the user presses `Show answer`; `Try again` resets. Choice persists.
- "Exercises": prompt, input (+unit), `Check` (Enter), `Hint` (reveals hint), `Show solution` (reveals worked solution;
  marks `solution` in progress), result `Correct.` / `Not yet. Try the hint.` / `Enter a number, e.g. 0.25 or 1.5e9.`
  Counter "1 of 3 solved".
- "Further reading" (title, authors, year, why; link if URL).
- "Try it in LLMOps" (only where honest, §6.3).
- Footer: `Mark as complete` toggle, Prev/Next cards with titles (Next crosses into the next available track; last
  available lesson shows "Back to the course"). Credit line.
- Right TOC: headings + "Takeaways", "Check your understanding", "Exercises"; current section highlighted (scroll-spy
  with IntersectionObserver whose root is the `[data-app-scroll]` element); a small per-lesson progress tick for
  checks/exercises.
- Keyboard: `←`/`→` previous/next lesson, `/` focus search (overview), `?` opens a shortcuts popover. Ignored while focus
  is in input/textarea/select/`[role=slider]`/contenteditable or with any modifier key.
- Resume: on open, record `last.lessonId`; scroll-spy records `last.sectionId` (throttled 1 s). Opening a lesson from
  Continue jumps to that section; opening normally starts at the top. URL hash wins.

---

## 6. Content and figures

### 6.1 Figure tiers (A–C)
P1 = interactive, must ship in its step. P2 = interactive, ship if possible, else static with "Schematic" tag and a
follow-up note in the log. P3 = static/simplified acceptable for stage 1.

| Fig id | Lesson | What it teaches | Tier | Build |
|---|---|---|---|---|
| a1-dot | a1 | dot product term by term | P1 | SVG, two 4-vectors with sliders, products and sum live |
| a1-matmul | a1 | matrix × vector = one dot per row | P1 | SVG, highlight row i on hover |
| a1-space | a1 | 2×2 matrix transforms a grid (no bending) | P1 | SVG grid + 4 sliders, presets (rotate, shear, flatten) |
| a2-neuron | a2 | w,b → line in the plane, sigmoid shading | P1 | SVG/canvas, sliders w1,w2,b |
| a2-acts | a2 | sigmoid/tanh/ReLU values and slopes | P1 | SVG plots, hover x shows value+slope |
| a2-layer | a2 | several cuts combine into regions | P1 | canvas shading, 4 neurons toggled |
| a3-playground | a3 | train an MLP: datasets, +squares, width, lr, loss curve, neuron thumbnails, gradient overlay | P1 | canvas + `lib/nn.ts`, requestAnimationFrame loop, Pause on unmount |
| a4-descent | a4 | 1D gradient descent, lr too big | P1 | SVG, lr slider, step/run |
| a4-chain | a4 | backprop with numbers on a tiny net | P1 | SVG stepper (forward steps, backward steps), numbers from `nn.ts` |
| a5-softmax | a5 | logits → softmax → cross-entropy | P1 | SVG bars, sliders per logit, pick target |
| a5-surprise | a5 | −log p in nats | P2 | SVG curve with marker |
| a6-optim | a6 | SGD/momentum/RMSProp/Adam paths on a surface | P2 | canvas contour heatmap + paths |
| a6-schedule | a6 | warm-up + cosine decay | P2 | SVG, sliders |
| a7-gap | a7 | small vs large net on noisy data, train vs held-out | P2 | canvas + `nn.ts`, trained in chunks with yields |
| a8-depth | a8 | activation/gradient scale across 20 layers vs init/norm | P3 | computed once on mount, SVG lines |
| a8-curves | a8 | read loss curves (lr high/low, overfit, …) | P2 | runs computed on mount with `nn.ts`, SVG log axis |
| b1-split | b1 | chars vs words vs BPE subwords on typed text | P1 | DOM chips; BPE from `bpe.ts` trained on own corpus at mount |
| b1-merge | b1 | BPE merges learned step by step | P1 | stepper list of first ~20 merges |
| b1-encode | b1 | encode one word greedily with merges | P2 | DOM, input |
| b2-embed | b2 | vectors learned from co-occurrence | P3 | 2D scatter from `precompute-embeddings.mts` (Precomputed tag), toggle random/trained |
| b2-arith | b2 | vector arithmetic, nearest neighbours | P3 | DOM over precomputed vectors, small vocabulary |
| b3-ngram | b3 | counting n-grams, where it fails | P2 | DOM/SVG over own corpus, n=1..3, unseen context case |
| b4-window | b4 | context window, re-sent history, cost growth | P1 | SVG calculator (turns, tokens/turn, window) |
| b5-bptt | b5 | gradient reaching k steps back, RNN vs LSTM | P3 | precomputed curve (script) or computed small seeded nets; Schematic allowed |
| c1-bottleneck | c1 | fixed state vs attention | P3 | static SVG schematic |
| c2-qkv + c3-matrix + c3-graph | c2, c3 | query·key scores /√d, softmax weights, causal mask, matrix & graph views | P1 (qkv, matrix), P3 (graph as a tab) | one `AttentionExplorer` component: sentence select, layer/head select, row click; uses `micro.ts` |
| c4-heads | c4 | head grid scored for copy/previous-token/etc. | P2 | grid from micro model probe |
| c5-rope | c5 | position as rotation, period per pair | P1 | SVG rotating pairs, position slider |
| c6-resid | c6 | residual stream, each block adds | P2 | bars from micro forward |
| c6-mlp | c6 | gated MLP neurons firing | P3 | heat strip from micro forward |
| c7-norm | c7 | RMSNorm before each half | P2 | before/after vectors; needs no model (own vector) |
| c8-flow | c8 | the whole model end to end | P2 | stage columns from micro forward |
| c9-sample | c9 | temperature, top-k, top-p | P1 | SVG bars over fixed logits; `sampling.ts`; link to Playground |
| c9-generate | c9 | generation loop | P2 | stepper using micro model + sampling |
| c10-circuits | c10 | QK vs OV circuits | P3 | matrices from weights; Schematic allowed |
| c11-shape | c11 | parameter count from config (MHA vs GQA, SwiGLU) | P1 | form + table; `param-count.ts`; presets with configs re-verified from official model cards |
| c12-count | c12 | parameters by the line that allocates them | P2 | table from `param-count.ts` |

Micro-model claims in prose must be phrased so they stay true for **our** trained model (e.g. "the head with the
highest copy score", not a fixed head number). After training, the trainer prints which head is the copy head and its
score; content cites only those printed numbers.

### 6.2 Paraphrasing process (per lesson)
1. **Concept checklist.** Read the Smiley lesson (body + meta). Write at the top of the content file a comment
   `/* source: smiley <id>; files: …; concepts: 1) … 2) … */`, one line per claim/example/number, in order.
2. **Write block by block** against the checklist: same topic order, same concepts, same examples and numbers, new
   wording and sentence structure. Do not reuse Smiley's distinctive phrases verbatim. Keep formulas identical in
   meaning (notation may be normalised).
3. **Questions:** same question idea and same correct answer; re-word prompt, options and explanations; keep one
   explanation per option. Mark `correct: true` on exactly one.
4. **Exercises:** keep the numbers; **recompute every answer** and add it to `exercise-answers.test.ts` as a formula,
   so a wrong number fails CI.
5. **Facts:** any real-world number (model shapes, parameter counts, paper years) is re-checked against the official
   model card/paper; note the source in a comment. If it cannot be checked offline, keep Smiley's value and add
   `// unverified` + log entry; the reviewer decides.
6. **Remove Smiley product references** (Explore, Benchmarks view, GGUF neuron explorer, "on this machine" claims
   about Smiley). Replace with LLMOps equivalents only where true (§6.3), else drop.
7. **Overlap check:** `node scripts/learn/overlap-check.mjs <smiley-js-dir> src/modules/learn/content/en/lessons/<id>.ts`
   reports any shared run of ≥ 8 words (ignores math, code, titles, proper names, reading titles). Target: 0 hits; each
   remaining hit is justified in the log.
8. **Review gate (before each track commit)**: a separate reviewer agent (Opus) checks each lesson against its
   checklist: every concept present, no concept invented, no factual drift, numbers identical, quiz correct option
   still correct, overlap report clean, no overclaim. Findings are fixed before commit and summarised in the log.

### 6.3 "Try it in LLMOps" mapping (honest only)
a5/a6/a7 → `/finetune` · b1 → `/playground` (token counts in metrics, if present) · b4 → `/playground` (context/max
tokens) · c9 → `/playground` (temperature and sampling controls; name only those that exist) · c11 → `/models`.
Verify each page actually shows what the text says before adding; drop otherwise. Tested: every `tryIt.href` is a nav href.

### 6.4 c12 code
The numpy listing is rewritten in our own words/names, same architecture, same shapes. numpy is not installed
locally: if a Python with numpy is available, run the listing and record the loss; otherwise log "listing not
executed" and have the reviewer read it line by line. Its parameter counts must match `param-count.ts` (tested).

---

## 7. Tests

### 7.1 Vitest (`src/modules/learn/**.test.ts(x)`)
- `content-integrity.test.ts`: catalog has 12 tracks / 85 stubs, ids unique and match `^[a-z]\d{1,2}$`, prefix = track;
  every `available` stub has a content module and vice versa; lesson `id`/`track` match stub; heading ids unique,
  kebab-case; every figure id exists in registry; every question ≥3 options, **exactly one correct**, all `why`
  non-empty, question ids unique; exercises: numeric `value` finite, `tol` in (0, 0.1], hint & solution non-empty;
  `prereq` ids exist and come earlier; internal links `/learn/<id>` and `/learn/<id>#<heading>` resolve;
  `[[term|…]]` keys exist in glossary; `tryIt.href` is a nav href; **every `$…$`/`$$…$$` renders with
  `katex.renderToString(tex, { throwOnError: true })`**; no text matches `/\bSmiley\b|\bExplore\b view|GGUF Neuron/`
  (credit lives in strings.ts only); no text matches demo `BAD_TEXT`; reading time > 0 for every lesson.
- `exercise-answers.test.ts` (§6.2 step 4).
- `parse-number.test.ts` / `judge.test.ts`: `0.25`, `.25`, `-0.2`, `1.5e9`, `1.5b`, `2k`, `6,553,600`, `12%`,
  garbage → null; tolerance and `abs` edges; text answers case/space-insensitive.
- `shuffle.test.ts`: deterministic per seed, a permutation, correct option not always first across the course.
- `progress-store.test.ts`: corrupt JSON → empty; wrong version → empty; `setItem` throws → no crash; auto-complete on
  all-correct; reset.
- `reading-time.test.ts`, `search.test.ts` (title hit ranks above body hit; "attention" returns c1–c4; heading
  anchors in results; empty query → []).
- `nn.test.ts`: MLP gradients vs finite differences (rel err < 1e-3); `micro.test.ts`: attention rows sum to 1, upper
  triangle 0, RoPE preserves norms, backward vs finite differences on a tiny config; loading `weights.json` gives the
  loss recorded by the trainer (±1e-3).
- `param-count.test.ts`: presets reproduce published totals within 0.5%.
- `figures.test.tsx`: every registry figure mounts in jsdom without throwing; controls have accessible names.
- `nav.test.ts`: `searchNav(groups,"course")[0].href === "/learn"`; Learn is pinned (not inside groups).
- Component tests: `check-question.test.tsx`, `exercise-card.test.tsx`.

### 7.2 Playwright `tests/learn-demo.spec.ts`
Pattern of `tests/cherrypick-demo.spec.ts` (skip unless demo build, viewport 1440×900, `watch(page)` for page errors and
5xx, SHOTS = `$LEARN_SHOTS` or `test-results/learn`). Run a demo build, `npx next start -p <port>` with
`RANTAI_DATA_DIR=$(mktemp -d) APP_PASSWORD= NEXT_PUBLIC_DEMO_MODE=true`, then
`BASE_URL=http://localhost:<port> APP_PASSWORD=rantai-admin npx playwright test tests/demo-smoke.spec.ts tests/learn-demo.spec.ts`.
Kill the server by the pid from `ss -ltnp | grep ":<port> "` (never `pkill -f`).
Each test starts with cleared `localStorage` except where it checks persistence.

| ID | Steps | Expect |
|---|---|---|
| L1 | Sidebar → Learn | URL `/learn`; H1 `Learn`; tracks A, B, C link lessons; 9 tracks show `Coming in a later update`; credit visible |
| L2 | Header search "course" → Enter | lands on `/learn` |
| L3 | Open A1 | kicker `A1 · Lesson 1 of 8`, "min read"; TOC lists headings; KaTeX present (`.katex`), no `.katex-error` |
| L4 | a1-dot: move a slider | sum readout changes |
| L5 | A1 check q: pick a wrong option, then the right one; reload | `Not quite.` then `Correct.`; after reload choice still shown |
| L6 | A1 exercise 1: wrong → Check; Hint; right → Enter; Show solution | `Not yet…`, hint visible, `Correct.`, "1 of N solved", solution visible |
| L7 | Press `→` then `←` (focus on body) | A2 then A1 |
| L8 | `Mark as complete` on A1 → back to /learn | "1 of 25 lessons completed"; A1 ✓; Continue card points to A1 |
| L9 | Overview search "attention", ArrowDown, Enter | a C-track lesson opens; URL has `#section` when the hit was a heading |
| L10 | A3 playground: Train, wait 4 s, read loss text twice 2 s apart | loss decreases; Pause stops changes |
| L11 | C3 attention explorer: click a row | weights row sum label reads `1.00`; upper-triangle cells empty |
| L12 | C9 sampling: set temperature 0.2 then 2.0 | top bar share higher at 0.2 than 2.0 |
| L13 | `/learn/zz` and `/learn/d1` | 404 page |
| L14 | Visit all available lessons | no page errors, no `.katex-error`, no figure error text, every figure frame rendered |
| L15 | Offline: record all requests during L1–L14 | every request URL is same-origin as BASE (no CDN/fonts/remote math) |

demo-smoke: add `/learn`, `/learn/a1`, `/learn/c3` to `PAGES` (add `/learn/c3` only once C exists).

### 7.3 Screenshots (test-results/learn/)
`learn-01-overview-empty`, `learn-02-overview-progress`, `learn-03-search-attention`, `learn-04-a1-top`,
`learn-05-a1-figure-dot`, `learn-06-a1-quiz-wrong`, `learn-07-a1-quiz-right`, `learn-08-a1-exercise-solution`,
`learn-09-a1-footer-prevnext`, `learn-10-a3-playground-trained`, `learn-11-b1-bpe-split`, `learn-12-c3-attention`,
`learn-13-c5-rope`, `learn-14-c9-sampling`, `learn-15-c11-shape`, `learn-16-c12-code`, `learn-17-a1-dark`,
`learn-18-overview-dark`. Haiku reviews each screenshot for overlap/clipping, contrast in dark mode, broken math,
empty figures, text overflowing the article column.

---

## 8. Another locale later (reference only; not built)
Add `content/<locale>/`, `strings.<locale>.ts`, `READING_WPM` per locale, number parsing with comma decimals where
needed, search normalisation. No structural change to `Lesson`.

---

## 9. Steps (one commit each) and effort

| Step | Content | Gate |
|---|---|---|
| S0 | Add `katex`, `remark-math`, `rehype-katex`; check licences (MIT) and that Turbopack, `DOCKER_BUILD=1` and demo builds pass | builds |
| S1 | Framework: types, course.ts (85 stubs), loader, strings, glossary skeleton, LessonMarkdown, LessonView, TOC, rail, check/exercise components, footer + keyboard, progress store, search (lazy index), overview, nav + app-shell edits, FigureFrame + registry; **lessons a1, a2** with their 6 figures; all §7.1 framework tests; learn-demo L1–L9, L13, L15; demo-smoke PAGES | tsc, lint, vitest, check:vercel, three builds, Playwright |
| S2 | a3–a8 + `nn.ts`, `datasets2d.ts`, figures of a3–a8; review gate track A | same + L10 |
| S3 | b1–b5 + `bpe.ts`, `ngram.ts`, `corpus.ts`, `precompute-embeddings.mts`; figures b1–b5; review gate track B | same |
| S4a | `micro.ts` (forward, backward, AdamW), `train-micro.mts`, `weights.json`, `sampling.ts`, `param-count.ts`, tests | vitest (finite differences, loss reproduction) |
| S4b | c1–c12 + Track C figures; review gate track C | same + L11, L12, L14 |
| S5 | Fixes from reviews and Haiku run; all screenshots; log | full Playwright (demo-smoke + learn-demo) green |

Order inside S1: types → course.ts → progress/judge/shuffle libs + tests → markdown/math rendering → lesson view
components → overview → nav → a1/a2 content (paraphrase per §6.2) → figures → Playwright.

Risks: (1) trained micro model may not form a clean induction head → prose uses measured numbers only; P2/P3 figures
fall back to Schematic. (2) a3 playground performance → train in small chunks per animation frame, stop when hidden.
(3) KaTeX CSS from a route layout stays loaded after leaving /learn; KaTeX classes are namespaced, harmless.
(4) Content volume: ~27,800 source words for A–C; paraphrase quality is the critical path, so the review gate is not
optional.
