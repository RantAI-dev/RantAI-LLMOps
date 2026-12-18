import type { Exercise } from "@/modules/learn/types";
import { parseNumber, usesDecimalComma } from "@/modules/learn/lib/parse-number";

/** `format` = a number written with a decimal comma: asked to retype it, never marked wrong. */
export type Verdict = "correct" | "wrong" | "invalid" | "format";

/** Default relative tolerance of a numeric answer. */
export const DEFAULT_TOL = 0.02;

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/**
 * Marks an exercise answer. Numbers pass when within the relative tolerance (default 2%) of the target, or within
 * `abs` of it (whichever is looser). An exact count sets `tol: 0` and a small `abs`; text answers ignore case and spacing. Unreadable numbers are `invalid`, not wrong.
 */
export function judge(answer: Exercise["answer"], input: string): Verdict {
  if (answer.type === "text") {
    const got = norm(input);
    if (!got) return "invalid";
    return answer.accept.some((a) => norm(a) === got) ? "correct" : "wrong";
  }
  if (usesDecimalComma(input)) return "format";
  const x = parseNumber(input);
  if (x === null) return "invalid";
  const tol = answer.tol ?? DEFAULT_TOL;
  const slack = Math.max(Math.abs(answer.value) * tol, answer.abs ?? 1e-9);
  return Math.abs(x - answer.value) <= slack ? "correct" : "wrong";
}
