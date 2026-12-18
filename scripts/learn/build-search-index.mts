/**
 * Regenerates src/modules/learn/content/search-index.json, the slim search index the Learn search box downloads
 * (docs/RENCANA-LEARN-2.md section 2.3). Run it after adding or editing a lesson:
 *
 *   node --experimental-strip-types scripts/learn/build-search-index.mts [--check]
 *
 * `--check` writes nothing and exits 1 when the committed file differs from a fresh build. A vitest test (search-index.test.ts)
 * makes the same comparison, so a forgotten regeneration fails the suite.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../../src/modules/learn/", import.meta.url);
const { slimIndex } = (await import(new URL("lib/prose.ts", root).href)) as { slimIndex: (l: unknown) => unknown };

/** Lesson ids in syllabus order (the order lessons appear in the file), read from course.ts as text. */
const course = readFileSync(fileURLToPath(new URL("content/course.ts", root)), "utf8");
const order = [...course.matchAll(/\bid: "([a-z]\d{1,2})", title: [^\n]*status: "available"/g)].map((m) => m[1]);
const files = new Set(readdirSync(fileURLToPath(new URL("content/en/lessons/", root))).map((f) => f.replace(/\.ts$/, "")));
const missing = order.filter((id) => !files.has(id));
if (missing.length) throw new Error(`available in course.ts but no lesson file: ${missing.join(", ")}`);

const index: unknown[] = [];
for (const id of order) {
  const mod = (await import(new URL(`content/en/lessons/${id}.ts`, root).href)) as { default: unknown };
  index.push(slimIndex(mod.default));
}

const text = `[\n${index.map((x) => `  ${JSON.stringify(x)}`).join(",\n")}\n]\n`;
const target = fileURLToPath(new URL("content/search-index.json", root));
if (process.argv.includes("--check")) {
  let current = "";
  try {
    current = readFileSync(target, "utf8");
  } catch {
    // missing file counts as different
  }
  if (current !== text) {
    console.error("search-index.json is out of date: run scripts/learn/build-search-index.mts");
    process.exit(1);
  }
  console.log(`search-index.json is up to date (${index.length} lessons)`);
} else {
  writeFileSync(target, text);
  console.log(`wrote ${target}: ${index.length} lessons, ${(text.length / 1024).toFixed(1)} KB`);
}
