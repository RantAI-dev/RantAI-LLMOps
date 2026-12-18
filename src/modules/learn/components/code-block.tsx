"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";

import { copyText } from "@/lib/copy-text";

/** A fenced code block of a lesson: dark panel with a Copy button. */
export function CodeBlock({ lang, text }: { lang: string; text: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  async function copy() {
    const ok = await copyText(text);
    setState(ok ? "copied" : "failed");
    setTimeout(() => setState("idle"), ok ? 1500 : 2000);
  }
  return (
    <div className="my-4 overflow-hidden rounded-md bg-[#1a1a1a]">
      <div className="flex items-center justify-between px-3 py-1 text-[11px] text-[#a1a1aa]">
        <span>{lang || "code"}</span>
        <button
          type="button"
          aria-label="Copy code"
          onClick={() => void copy()}
          className="inline-flex items-center gap-1 rounded px-1 py-0.5 hover:text-[#e4e4e7]"
        >
          {state === "copied" ? (
            <>
              <Check className="size-3" aria-hidden /> Copied
            </>
          ) : state === "failed" ? (
            "Copy failed"
          ) : (
            <>
              <Copy className="size-3" aria-hidden /> Copy
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto px-3 pb-3 font-mono text-xs leading-5 text-[#e4e4e7]">
        <code>{text}</code>
      </pre>
    </div>
  );
}
