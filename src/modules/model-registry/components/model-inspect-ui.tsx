import type { ReactNode } from "react";

/** Collapsed "Technical details" block: keeps exact axes, byte counts, identities and caveats one click away. */
export function TechnicalDetails({ children }: { children: ReactNode }) {
  return (
    <details className="text-xs text-ink-soft">
      <summary className="cursor-pointer">Technical details</summary>
      <div className="mt-2 space-y-1.5">{children}</div>
    </details>
  );
}

/** Human-friendly size (1,024-based) for visible copy; exact byte counts stay in Technical details. */
export function humanBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "—";
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${units[u]}`;
}
