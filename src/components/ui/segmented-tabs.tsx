"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback } from "react";

import { cn } from "@/lib/utils";

export type SegmentedTab<T extends string> = { id: T; label: string };

/**
 * The tab row used across the app's pages (Fine-tune, Evaluate, Deploy, Models, Datasets): one rounded bar,
 * the active tab raised. Plain buttons with tab roles, so the keyboard and screen readers know what it is.
 */
export function SegmentedTabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
  className,
}: {
  tabs: readonly SegmentedTab<T>[];
  value: T;
  onChange: (id: T) => void;
  label: string;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className={cn("flex gap-1 overflow-x-auto rounded-lg border border-border bg-surface-2 p-1", className)}
    >
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={cn(
            "flex-1 whitespace-nowrap rounded-md px-3 py-1.5 text-[13px] font-medium transition",
            value === t.id ? "bg-surface text-primary shadow-sm" : "text-ink-soft hover:text-ink"
          )}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

/**
 * The page's current tab, kept in `?tab=` so a tab can be linked to and survives a reload (old menu routes
 * redirect to their new tab this way). `aliases` maps older tab ids onto current ones. Needs a Suspense
 * boundary above it (useSearchParams).
 */
export function useUrlTab<T extends string>(
  ids: readonly T[],
  fallback: T,
  aliases: Record<string, T> = {}
): [T, (id: T) => void] {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const raw = params.get("tab") ?? "";
  const tab = (ids as readonly string[]).includes(raw) ? (raw as T) : (aliases[raw] ?? fallback);

  const setTab = useCallback(
    (id: T) => {
      const next = new URLSearchParams(params.toString());
      if (id === fallback) next.delete("tab");
      else next.set("tab", id);
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [params, router, pathname, fallback]
  );

  return [tab, setTab];
}
