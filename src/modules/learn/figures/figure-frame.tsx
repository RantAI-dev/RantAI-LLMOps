"use client";

import type { ReactNode } from "react";

import { cn } from "@/lib/utils";
import { useFigureCaption } from "@/modules/learn/figures/figure-context";

export type FigureTag = "Computed live" | "Precomputed" | "Schematic";

/**
 * The card every figure sits in: title, the figure, a caption, and a tag saying where its numbers come from
 * (computed live in the browser, precomputed by a script, or a schematic that only illustrates).
 */
export function FigureFrame({
  id,
  title,
  tag,
  caption,
  children,
  className,
  bodyClassName,
}: {
  id: string;
  title: string;
  tag: FigureTag;
  /** The figure's own caption. A caption given by the lesson (`{ kind: "figure", caption }`) takes its place. */
  caption?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  const fromLesson = useFigureCaption();
  return (
    <figure data-figure={id} className={cn("my-6 overflow-hidden rounded-lg border border-border bg-card", className)}>
      <div className="flex items-center justify-between gap-3 border-b border-hairline px-4 py-2.5">
        <h3 className="text-[13px] font-semibold text-ink">{title}</h3>
        <span className="shrink-0 rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-ink-soft">{tag}</span>
      </div>
      <div className={cn("p-4", bodyClassName)}>{children}</div>
      <figcaption className="border-t border-hairline px-4 py-2.5 text-[13px] leading-6 text-ink-soft">{fromLesson ?? caption}</figcaption>
    </figure>
  );
}
