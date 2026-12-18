const SUFFIX: Record<string, number> = { k: 1e3, m: 1e6, g: 1e9, b: 1e9, t: 1e12, "%": 1 };

/**
 * Reads the number a learner typed: `0.25`, `.25`, `-0.2`, `1.5e9`, `1.5b` (billions), `2k`, `6,553,600`, `12%`
 * (the percent sign is dropped, so it reads 12). Anything else returns null.
 */
export function parseNumber(input: string): number | null {
  if (usesDecimalComma(input)) return null;
  const t = input.trim().replace(/−/g, "-").replace(/,/g, "").replace(/\s+/g, "");
  const m = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)([kmgtb%]?)$/i.exec(t);
  if (!m) return null;
  const x = Number(m[1]) * (m[2] ? SUFFIX[m[2].toLowerCase()] : 1);
  return Number.isFinite(x) ? x : null;
}

/**
 * True when the input uses a comma as the decimal mark ("0,3775", "1,5"): a single comma, no dot, that is not a
 * thousands separator. A comma followed by exactly three digits ("6,553", "1,500") still counts as a thousands
 * separator, except after a leading zero ("0,375"), which can only be a decimal.
 */
export function usesDecimalComma(input: string): boolean {
  const t = input.trim().replace(/−/g, "-").replace(/\s+/g, "");
  const m = /^[-+]?(\d*),(\d+)(?:e[-+]?\d+)?[kmgtb%]?$/i.exec(t);
  if (!m) return false;
  const whole = /^[-+]?(\d*)/.exec(t)?.[1] ?? "";
  return m[2].length !== 3 || /^0*$/.test(whole);
}
