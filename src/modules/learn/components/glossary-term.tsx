"use client";

import type { ReactNode } from "react";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/** A glossary word inside a lesson: dotted underline, definition on hover or keyboard focus. */
export function GlossaryTerm({ term, short, children }: { term: string; short: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            tabIndex={0}
            data-glossary={term}
            className="cursor-help underline decoration-ink-faint decoration-dotted underline-offset-4 focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent className="max-w-sm">
        <span className="font-semibold">{term}.</span> {short}
      </TooltipContent>
    </Tooltip>
  );
}
