#!/usr/bin/env node
/**
 * Paraphrase overlap report for the Learn lessons.
 *
 *   node scripts/learn/overlap-check.mjs <smiley-js-dir> <lesson.ts> [<lesson.ts> ...] [--min=8] [--fail]
 *
 * The Smiley source is untrusted downloaded code: this script only reads its files as TEXT with fs.readFileSync and
 * never imports, requires or evaluates them. The directory is an argument, never a path baked into src/.
 *
 * It lists every run of at least `--min` (default 8) consecutive words that a lesson file shares with any
 * `tutorlessons*.js` file in the directory. Ignored on both sides: maths ($..$, $$..$$), fenced code, comments,
 * and the `id`/`title`/`authors`/`url`/... fields of the lesson file (titles, proper names, reading titles).
 */
import { readFileSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";

const args = process.argv.slice(2);
const flags = args.filter((a) => a.startsWith("--"));
const pos = args.filter((a) => !a.startsWith("--"));
const MIN = Number((flags.find((f) => f.startsWith("--min=")) ?? "--min=8").slice(6));
const FAIL = flags.includes("--fail");
if (pos.length < 2 || !(MIN >= 3)) {
  console.error("usage: overlap-check.mjs <smiley-js-dir> <lesson.ts>... [--min=8] [--fail]");
  process.exit(2);
}
const [dir, ...lessonFiles] = pos;

/** Lower-case words of a text with maths, code, property names and markup removed. */
function words(text) {
  const t = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/^\s*answer\s*:.*$/gm, " ")
    .replace(/\b[a-zA-Z_][a-zA-Z0-9_]*\s*:(?![\/\w])/g, " ")
    .replace(/\$\$[\s\S]*?\$\$/g, " ")
    .replace(/\$[^$\n]*?\$/g, " ")
    .replace(/\\\\/g, " ")
    .replace(/\\[nrt]/g, " ")
    .replace(/\[\[[a-z0-9-]+\|([^\]]+)\]\]/gi, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`#>]/g, " ")
    .replace(/[‘’]/g, "'")
    .toLowerCase();
  return t.match(/[a-z0-9]+(?:'[a-z]+)?/g) ?? [];
}

/** The prose of a Smiley file: the whole text, minus JS comments. */
function smileyProse(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^\s*\/\/.*$/gm, " ");
}

/** The prose of one of our lesson files: no comments, no bookkeeping fields. */
function lessonProse(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/^\s*\/\/.*$/gm, " ")
    .replace(/^\s*(?:id|title|authors|url|year|track|smileyId|files|kind|tone|type|unit|value|tol|abs|keywords|terms|prereq|href|label)\s*:.*$/gm, " ");
}

const smileyFiles = readdirSync(dir).filter((f) => /^tutorlessons.*\.js$/.test(f));
if (smileyFiles.length === 0) {
  console.error(`no tutorlessons*.js files in ${dir}`);
  process.exit(2);
}
const grams = new Map(); // 8-gram -> first "file" that has it
for (const f of smileyFiles) {
  const w = words(smileyProse(readFileSync(join(dir, f), "utf8")));
  for (let i = 0; i + MIN <= w.length; i++) {
    const k = w.slice(i, i + MIN).join(" ");
    if (!grams.has(k)) grams.set(k, f);
  }
}

let total = 0;
for (const file of lessonFiles) {
  const w = words(lessonProse(readFileSync(file, "utf8")));
  const hit = new Array(w.length).fill(null);
  for (let i = 0; i + MIN <= w.length; i++) {
    const src = grams.get(w.slice(i, i + MIN).join(" "));
    if (src) for (let j = i; j < i + MIN; j++) hit[j] = src;
  }
  const runs = [];
  for (let i = 0; i < w.length; ) {
    if (!hit[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < w.length && hit[j]) j++;
    runs.push({ from: i, to: j, src: hit[i] });
    i = j;
  }
  console.log(`${basename(file)}: ${w.length} words, ${runs.length} overlapping run(s) of ${MIN}+ words`);
  for (const r of runs) console.log(`  [${r.to - r.from} words, ${r.src}] "${w.slice(r.from, r.to).join(" ")}"`);
  total += runs.length;
}
console.log(`total: ${total} hit(s)`);
if (FAIL && total > 0) process.exit(1);
