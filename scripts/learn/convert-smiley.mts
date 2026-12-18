/**
 * One-off converter: the original course's lesson files (read as text, parsed with the TypeScript compiler API, never
 * run) to our lesson modules. See docs/RENCANA-LEARN-2.md section 2.1.
 *
 *   node --experimental-strip-types scripts/learn/convert-smiley.mts <smiley-ui-dir> --ids d1,d2,... | --ids all
 *        [--out src/modules/learn/content/en/lessons] [--raw <scratch dir>] [--dry-run] [--force]
 *
 * <smiley-ui-dir> is the folder that holds `js/`. Without `--raw` nothing is written but the report on stdout. With
 * `--dry-run` nothing is written to `--out` (the raw copies and the report still are). An existing lesson file is never
 * overwritten without `--force`.
 *
 * Written to --raw: `<id>.ts` (untouched converter output, to diff against the adapted file), `report.txt`,
 * `glossary-additions.ts` (term definitions the lessons use that our glossary lacks) and `figures.json`.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import katex from "katex";
import ts from "typescript";

import type * as Lib from "./convert-lib.mts";
import type { Call, ConvertContext, Counts, FigureInfo, LoadedFile, MarkupNotes, OurLesson } from "./convert-lib.mts";

// A string specifier keeps the type checker from asking for `allowImportingTsExtensions`; Node resolves it as written.
const lib: typeof Lib = await import("./convert-lib.mts" as string);
const { buildLesson, ConvertError, countLesson, emitLessonFile, emitValue, evalObjectLoose, kebab, KNOWN_KEYS, lessonTexts, loadFile, mathSegments, productFindings, readFigure } = lib;

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const LESSON_FILES = ["tutorlessons3.js", "tutorlessons4.js", "tutorlessons5.js", "tutorlessons-m.js", "tutorlessons-p.js", "tutorlessons-r.js", "tutorlessons-s.js", "tutorlessons-w.js"];
const META_FILES = ["tutorlessons-meta2.js", "tutorlessons-meta3.js"];
const TERM_FILES = ["glossary.js", "tutor.js"];
const STAGE2_TRACKS = "defgmprsw";

/** Source term keys that are the same idea as an entry we already have under another name. */
const TERM_ALIASES: Record<string, string> = {
  induction: "induction-head",
  residual: "residual-stream",
};

type Args = { dir: string; ids: string[] | "all"; out: string; raw?: string; dry: boolean; force: boolean };

function parseArgs(argv: string[]): Args {
  const a: Args = { dir: "", ids: "all", out: join(REPO, "src/modules/learn/content/en/lessons"), dry: false, force: false };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x === "--ids") {
      const v = argv[++i] ?? "";
      a.ids = v === "all" ? "all" : v.split(",").map((s) => s.trim()).filter(Boolean);
    } else if (x === "--out") a.out = resolve(argv[++i] ?? "");
    else if (x === "--raw") a.raw = resolve(argv[++i] ?? "");
    else if (x === "--dry-run") a.dry = true;
    else if (x === "--force") a.force = true;
    else if (x.startsWith("--")) throw new Error(`unknown option ${x}`);
    else if (!a.dir) a.dir = resolve(x);
    else throw new Error(`unexpected argument ${x}`);
  }
  if (!a.dir) throw new Error("usage: convert-smiley.mts <smiley-ui-dir> --ids d1,d2,… | --ids all [--out dir] [--raw dir] [--dry-run] [--force]");
  return a;
}

function readText(dir: string, name: string): string {
  return readFileSync(join(dir, "js", name), "utf8");
}

/** Lesson ids in syllabus order, from `course.ts` (text only). */
function courseOrder(): string[] {
  const text = readFileSync(join(REPO, "src/modules/learn/content/course.ts"), "utf8");
  return [...text.matchAll(/\bid: "([a-z]\d{1,2})"/g)].map((m) => m[1]);
}

function ourGlossaryKeys(): Set<string> {
  const text = readFileSync(join(REPO, "src/modules/learn/content/glossary.ts"), "utf8");
  return new Set([...text.matchAll(/^ {2}"?([a-z0-9-]+)"?: \{/gm)].map((m) => m[1]));
}

type SrcTerm = { key: string; term: string; short: string; file: string };

function main() {
  const args = parseArgs(process.argv.slice(2));
  const report: string[] = [];
  const say = (s = "") => {
    report.push(s);
  };
  let hardErrors = 0;

  // ---- 1. parse every source file (text only) ----
  const loaded = new Map<string, LoadedFile>();
  for (const f of [...LESSON_FILES, ...META_FILES, ...TERM_FILES]) loaded.set(f, loadFile(readText(args.dir, f), f));

  // ---- 2. collect lessons, augments, glossary terms, figures ----
  const registers = new Map<string, { call: Call; file: string }>();
  const augments = new Map<string, { call: Call; file: string }[]>();
  const srcTerms = new Map<string, SrcTerm>();
  const figuresByFile = new Map<string, Map<string, FigureInfo>>();
  const fileOfCall = new Map<Call, string>();

  for (const [file, lf] of loaded) {
    const figs = new Map<string, FigureInfo>();
    for (const [name, init] of lf.env.consts) {
      if (ts.isObjectLiteralExpression(init)) {
        try {
          const fig = readFigure(lf.env, name, init);
          if (fig) figs.set(name, fig);
        } catch (e) {
          if (!(e instanceof ConvertError)) throw e;
        }
      }
    }
    figuresByFile.set(file, figs);
    for (const call of lf.calls) {
      fileOfCall.set(call, file);
      if (call.kind === "register") {
        const { value } = evalObjectLoose(lf.env, call.obj);
        const id = String(value.id);
        if (!registers.has(id)) registers.set(id, { call, file });
      } else if (call.kind === "augment" && call.id) {
        const list = augments.get(call.id) ?? [];
        list.push({ call, file });
        augments.set(call.id, list);
      } else if (call.kind === "terms") {
        collectTerms(lf, call.obj, file, srcTerms);
      }
    }
    if (lf.glossaryTable) collectTerms(lf, lf.glossaryTable, file, srcTerms);
  }

  // ---- 3. which ids ----
  const wanted =
    args.ids === "all"
      ? [...registers.keys()].filter((id) => STAGE2_TRACKS.includes(id[0])).sort((x, y) => x[0].localeCompare(y[0]) || Number(x.slice(1)) - Number(y.slice(1)))
      : args.ids;
  const missing = wanted.filter((id) => !registers.has(id));
  if (missing.length) {
    console.error(`ids not found in the source: ${missing.join(", ")}`);
    process.exit(2);
  }

  // ---- 4. convert ----
  const ours = ourGlossaryKeys();
  const usedKeys = new Map<string, Set<string>>(); // source key -> lessons
  const termKey = (key: string): string => TERM_ALIASES[key] ?? kebab(key.replace(/_/g, "-"));
  const converted: { lesson: OurLesson; notes: MarkupNotes; files: string; unknown: string[] }[] = [];
  for (const id of wanted) {
    const reg = registers.get(id)!;
    const notes: MarkupNotes = { tags: [], lessonLinks: [], termKeys: [] };
    const figs = figuresByFile.get(reg.file) ?? new Map();
    const ctx: ConvertContext = { termKey, figures: figs, notes, files: [], order: courseOrder() };
    try {
      const { lesson, unknownKeys } = buildLesson(
        { register: reg.call, augments: (augments.get(id) ?? []).map((a) => a.call) },
        (c) => loaded.get(fileOfCall.get(c)!)!.env,
        ctx,
        (c) => fileOfCall.get(c)!,
      );
      const files = describeFiles(lesson, reg, augments.get(id) ?? []);
      converted.push({ lesson, notes, files, unknown: unknownKeys });
      for (const k of [...notes.termKeys, ...(registerTerms(reg))]) {
        const set = usedKeys.get(k) ?? new Set();
        set.add(id);
        usedKeys.set(k, set);
      }
    } catch (e) {
      if (!(e instanceof ConvertError)) throw e;
      hardErrors++;
      say(`HARD ERROR converting ${id}: ${e.message}`);
    }
  }

  // ---- 5. report ----
  const order = courseOrder();
  const existingLessons = existsSync(args.out) ? new Set(readdirSync(args.out).filter((f) => f.endsWith(".ts")).map((f) => f.replace(/\.ts$/, ""))) : new Set<string>();
  const batch = new Set(converted.map((c) => c.lesson.id));

  say(`Converted ${converted.length} of ${wanted.length} lessons from ${args.dir}`);
  say();
  say("== Counts per lesson ==");
  say("id  blocks p  h  callout fig ex  q  read goals take terms");
  const total: Counts = { blocks: 0, paragraphs: 0, headings: 0, callouts: 0, figures: 0, exercises: 0, questions: 0, readings: 0, goals: 0, takeaways: 0, terms: 0 };
  const byTrack = new Map<string, Counts & { lessons: number }>();
  for (const { lesson } of converted) {
    const c = countLesson(lesson);
    say([lesson.id.padEnd(4), pad(c.blocks, 6), pad(c.paragraphs, 2), pad(c.headings, 2), pad(c.callouts, 7), pad(c.figures, 3), pad(c.exercises, 3), pad(c.questions, 2), pad(c.readings, 4), pad(c.goals, 5), pad(c.takeaways, 4), pad(c.terms, 5)].join(" "));
    const t = byTrack.get(lesson.track) ?? { ...zero(), lessons: 0 };
    for (const k of Object.keys(total) as (keyof Counts)[]) {
      total[k] += c[k];
      t[k] += c[k];
    }
    t.lessons++;
    byTrack.set(lesson.track, t);
  }
  say();
  say("== Totals per track (lessons, figure placements, exercises, questions, readings) ==");
  for (const [tr, t] of [...byTrack].sort()) say(`${tr.toUpperCase()}: ${t.lessons} lessons, ${t.figures} figures, ${t.exercises} exercises, ${t.questions} questions, ${t.readings} readings`);
  say(`ALL: ${converted.length} lessons, ${total.figures} figure placements, ${total.exercises} exercises, ${total.questions} questions, ${total.readings} readings, ${total.terms} term references`);

  const distinctFigs = new Map<string, { info: FigureInfo; lessons: string[] }>();
  for (const { lesson } of converted) {
    const file = registers.get(lesson.id)!.file;
    for (const b of lesson.body) {
      if (b.kind !== "figure") continue;
      const info = [...(figuresByFile.get(file) ?? new Map<string, FigureInfo>()).values()].find((f) => f.figureId === b.id)!;
      const e: { info: FigureInfo; lessons: string[] } = distinctFigs.get(b.id) ?? { info, lessons: [] as string[] };
      e.lessons.push(lesson.id);
      distinctFigs.set(b.id, e);
    }
  }
  say();
  say(`== Distinct figures: ${distinctFigs.size} ==`);
  for (const [id, e] of distinctFigs) say(`${id}  (${e.lessons.join(", ")})  controls: ${e.info.controls.map((c) => c.label ?? c.key ?? c.type).join(" | ")}${e.info.skipped.filter((k) => k !== "controls" && k !== "build").length ? `  [not literal: ${e.info.skipped.filter((k) => k !== "controls" && k !== "build").join(", ")}]` : ""}`);

  say();
  say("== Lines that name the original product, engine or machine (adapt or drop) ==");
  let nProduct = 0;
  for (const { lesson } of converted) {
    for (const f of productFindings(lesson)) {
      say(`${f.lesson} ${f.where}: ${f.text}`);
      nProduct++;
    }
  }
  say(`(${nProduct} lines)`);

  say();
  say("== HTML tags left in the text ==");
  let nTags = 0;
  for (const { lesson, notes } of converted) {
    const uniq = [...new Set(notes.tags)];
    if (uniq.length) {
      say(`${lesson.id}: ${uniq.join(" ")}`);
      nTags += uniq.length;
    }
  }
  say(`(${nTags})`);

  say();
  say("== Lesson links ==");
  for (const { lesson, notes } of converted) {
    for (const target of new Set(notes.lessonLinks)) {
      const where = !order.includes(target) ? "NOT IN THE SYLLABUS" : existingLessons.has(target) ? "available" : batch.has(target) ? "in this batch" : "not available yet (renders as plain text)";
      say(`${lesson.id} -> ${target}: ${where}`);
    }
  }

  say();
  say("== Prerequisites (must exist and come earlier in the syllabus) ==");
  for (const { lesson } of converted) {
    for (const p of lesson.prereq) {
      const i = order.indexOf(p);
      const me = order.indexOf(lesson.id);
      if (i < 0) say(`${lesson.id}: prereq ${p} is not in the syllabus`);
      else if (i > me) say(`${lesson.id}: prereq ${p} comes LATER in the syllabus order`);
    }
  }

  say();
  say("== Glossary terms ==");
  const newTerms: SrcTerm[] = [];
  const known: string[] = [];
  const unknownTerms: string[] = [];
  const keysUsed = new Set<string>();
  for (const { lesson } of converted) for (const t of lesson.terms) keysUsed.add(t);
  for (const k of usedKeys.keys()) keysUsed.add(termKey(k));
  const bySrc = new Map<string, string>(); // our key -> source key
  for (const k of [...usedKeys.keys(), ...[...srcTerms.keys()]]) if (!bySrc.has(termKey(k))) bySrc.set(termKey(k), k);
  for (const key of [...keysUsed].sort()) {
    if (ours.has(key)) {
      known.push(key);
      continue;
    }
    const src = srcTerms.get(bySrc.get(key) ?? key) ?? [...srcTerms.values()].find((t) => termKey(t.key) === key);
    if (!src) unknownTerms.push(key);
    else newTerms.push({ ...src, key });
  }
  say(`used: ${keysUsed.size}; already in our glossary: ${known.length} (${known.join(", ")}); new: ${newTerms.length}; undefined anywhere: ${unknownTerms.length}${unknownTerms.length ? ` (${unknownTerms.join(", ")})` : ""}`);
  const aliased = [...new Set([...usedKeys.keys()])].filter((k) => TERM_ALIASES[k]);
  if (aliased.length) say(`aliased to existing keys: ${aliased.map((k) => `${k}->${TERM_ALIASES[k]}`).join(", ")}`);

  say();
  say("== Glossary entries naming the product (adapt) ==");
  for (const t of newTerms) {
    const m = /Smiley|Explore|GNE|wspedit|this machine|your machine|installed|catalogue|Settings →|llama\.cpp|Core\b|<[a-z]/.exec(t.short + " " + t.term);
    if (m) say(`${t.key}: ${t.short.slice(0, 160)}`);
  }

  say();
  say("== Unknown lesson keys (not converted) ==");
  for (const { lesson, unknown } of converted) {
    const u = unknown.filter((k) => !KNOWN_KEYS.has(k));
    if (u.length) say(`${lesson.id}: ${u.join(", ")}`);
  }

  say();
  say("== Changes the converter made on purpose, and answers it could not compute ==");
  for (const { lesson } of converted) {
    for (const m of lesson.edits ?? []) say(`${lesson.id}: ${m}`);
    for (const m of lesson.manual ?? []) say(`${lesson.id}: MANUAL ${m}`);
  }

  say();
  say("== Quiz and exercise sanity ==");
  for (const { lesson } of converted) {
    for (const q of lesson.checks) {
      const right = q.options.filter((o) => o.correct).length;
      if (right !== 1) say(`${lesson.id} ${q.id}: ${right} correct options`);
      if (q.options.length < 3) say(`${lesson.id} ${q.id}: only ${q.options.length} options`);
      if (q.options.some((o) => !o.why.trim())) say(`${lesson.id} ${q.id}: an option has no explanation`);
    }
    for (const e of lesson.exercises) {
      if (e.answer.type === "number") {
        const tol = e.answer.tol ?? 0.02;
        if (!Number.isFinite(e.answer.value)) say(`${lesson.id} ${e.id}: answer is not finite`);
        if (tol > 0.1) say(`${lesson.id} ${e.id}: tol ${tol} above 0.1`);
        if (tol === 0 && !(e.answer.abs && e.answer.abs > 0)) say(`${lesson.id} ${e.id}: tol 0 without abs`);
      } else say(`${lesson.id} ${e.id}: text answer ${JSON.stringify(e.answer.accept)}`);
      if (!e.hint.trim()) say(`${lesson.id} ${e.id}: no hint`);
      if (!e.solution.trim()) say(`${lesson.id} ${e.id}: no solution`);
    }
  }

  say();
  say("== Plain-text fields that contain $ (title, headings, reading titles) ==");
  for (const { lesson } of converted) {
    if (lesson.title.includes("$")) say(`${lesson.id} title`);
    for (const b of lesson.body) if (b.kind === "h" && b.text.includes("$")) say(`${lesson.id} heading: ${b.text}`);
    for (const r of lesson.readings) if (r.title.includes("$") || r.authors.includes("$")) say(`${lesson.id} reading: ${r.title}`);
  }

  say();
  say("== KaTeX (every $..$ and $$..$$, throwOnError) ==");
  let nMath = 0;
  let nBad = 0;
  for (const { lesson } of converted) {
    for (const t of lessonTexts(lesson)) {
      for (const m of mathSegments(t.md)) {
        nMath++;
        try {
          katex.renderToString(m.tex, { throwOnError: true, strict: "ignore", displayMode: m.display });
        } catch (e) {
          nBad++;
          say(`${lesson.id} ${t.where}: ${(e as Error).message.slice(0, 120)} :: ${m.tex.slice(0, 80)}`);
        }
      }
    }
  }
  say(`${nMath} formulas, ${nBad} failures`);

  const text = report.join("\n") + "\n";
  process.stdout.write(text);

  // ---- 6. write ----
  if (args.raw) {
    mkdirSync(args.raw, { recursive: true });
    writeFileSync(join(args.raw, "report.txt"), text);
    writeFileSync(
      join(args.raw, "figures.json"),
      JSON.stringify(
        [...distinctFigs].map(([id, e]) => ({ id, title: e.info.title, kind: e.info.kind, caption: e.info.caption, note: e.info.note, lessons: e.lessons, controls: e.info.controls })),
        null,
        2,
      ) + "\n",
    );
    const glossary = Object.fromEntries(newTerms.map((t) => [t.key, { term: t.term, short: t.short }]));
    writeFileSync(join(args.raw, "glossary-additions.ts"), `// Generated by scripts/learn/convert-smiley.mts: definitions our glossary lacks (short text verbatim).\nexport const ADDITIONS: Record<string, { term: string; short: string }> = ${emitValue(glossary)};\n`);
    for (const c of converted) writeFileSync(join(args.raw, `${c.lesson.id}.ts`), emitLessonFile(c.lesson, c.files));
  }
  if (!args.dry) {
    mkdirSync(args.out, { recursive: true });
    for (const c of converted) {
      const target = join(args.out, `${c.lesson.id}.ts`);
      if (existsSync(target) && !args.force) {
        console.error(`not overwriting ${target} (use --force)`);
        continue;
      }
      writeFileSync(target, emitLessonFile(c.lesson, c.files));
    }
  }
  if (hardErrors) process.exit(1);
}

function zero(): Counts {
  return { blocks: 0, paragraphs: 0, headings: 0, callouts: 0, figures: 0, exercises: 0, questions: 0, readings: 0, goals: 0, takeaways: 0, terms: 0 };
}

const pad = (n: number, w: number) => String(n).padStart(w);

function registerTerms(reg: { call: Call; file: string }): string[] {
  for (const p of reg.call.obj.properties) {
    if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === "terms" && ts.isArrayLiteralExpression(p.initializer)) {
      return p.initializer.elements.filter(ts.isStringLiteral).map((e) => e.text);
    }
  }
  return [];
}

function describeFiles(lesson: OurLesson, reg: { file: string }, aug: { file: string }[]): string {
  const meta = [...new Set(aug.map((a) => a.file))];
  if (!meta.length) return `${reg.file} (everything is inline in that file)`;
  return `${reg.file} (body, quiz, blurb), ${meta.join(", ")} (goals, takeaways, exercises, checks, readings)`;
}

function collectTerms(lf: LoadedFile, obj: ts.ObjectLiteralExpression, file: string, into: Map<string, SrcTerm>) {
  for (const p of obj.properties) {
    if (!ts.isPropertyAssignment(p) || !(ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) continue;
    const key = p.name.text;
    if (into.has(key)) continue;
    const init = p.initializer;
    if (!ts.isObjectLiteralExpression(init)) continue;
    const { value } = evalObjectLoose(lf.env, init);
    if (typeof value.term === "string" && typeof value.short === "string") into.set(key, { key, term: value.term, short: value.short, file });
  }
}

main();
