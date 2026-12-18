const SUFFIX: Record<string, number> = { k: 1e3, m: 1e6, g: 1e9, b: 1e9, t: 1e12, "%": 1 };

/**
 * Reads the number a learner typed: `0.25`, `.25`, `-0.2`, `1.5e9`, `1.5b` (billions), `2k`, `6,553,600`, `12%`
 * (the percent sign is dropped, so it reads 12). Anything else returns null.
 */
export function parseNumber(input: string): number | null {
  const t = input.trim().replace(/−/g, "-").replace(/,/g, "").replace(/\s+/g, "");
  const m = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)([kmgtb%]?)$/i.exec(t);
  if (!m) return null;
  const x = Number(m[1]) * (m[2] ? SUFFIX[m[2].toLowerCase()] : 1);
  return Number.isFinite(x) ? x : null;
}
