#!/usr/bin/env node
/**
 * Static check for what a Vercel Hobby build rejects, run in CI so a red Vercel build is caught on the PR
 * instead of after the push.
 *
 * Scans src/app/**\/{route,page,layout}.{ts,tsx} and fails (exit 1) when:
 *   - `export const maxDuration` is not a plain integer literal, or is above the limit (default 300,
 *     override with VERCEL_MAX_DURATION). Hobby rejects the whole deployment above 300 s.
 *   - `export const runtime = "edge"` (not used here; keeps the Node runtime the box relies on).
 *   - `export const preferredRegion` holds an array (several regions need Pro).
 *
 * A self-hosted Next server ignores maxDuration, so capping the value costs the box nothing.
 * No dependencies: plain Node.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const appDir = path.join(root, "src", "app");
const limit = Number(process.env.VERCEL_MAX_DURATION ?? 300);
const FILE_RE = /^(route|page|layout)\.(ts|tsx)$/;

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) yield* walk(full);
    else if (FILE_RE.test(name)) yield full;
  }
}

const problems = [];
for (const file of walk(appDir)) {
  const rel = path.relative(root, file);
  readFileSync(file, "utf8")
    .split(/\r?\n/)
    .forEach((line, i) => {
      const at = `${rel}:${i + 1}`;
      const dur = /^\s*export\s+const\s+maxDuration\s*(?::\s*number\s*)?=\s*([^;\n]*?)\s*;?\s*(?:\/\/.*)?$/.exec(line);
      if (dur) {
        const raw = dur[1];
        if (!/^\d+$/.test(raw)) problems.push(`${at}  maxDuration must be an integer literal, found: ${raw}`);
        else if (Number(raw) > limit) problems.push(`${at}  maxDuration ${raw} is above the ${limit} s limit`);
      }
      if (/^\s*export\s+const\s+runtime\s*=\s*["']edge["']/.test(line)) problems.push(`${at}  runtime "edge" is not allowed`);
      if (/^\s*export\s+const\s+preferredRegion\s*=\s*\[/.test(line)) problems.push(`${at}  preferredRegion with several regions needs Pro`);
    });
}

if (problems.length) {
  console.error(`Vercel limits: ${problems.length} problem(s)`);
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
console.log(`Vercel limits OK (maxDuration <= ${limit} s, no edge runtime, no multi-region).`);
