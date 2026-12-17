"use client";

import { FileText, TriangleAlert } from "lucide-react";
import { useState } from "react";

import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { ChatDocument } from "@/lib/chat-content";
import { docMeta, docSentNote } from "@/lib/chat-documents";
import { cn } from "@/lib/utils";

/**
 * An attached document inside a message: name, what was read, and a warning when only part was sent.
 * Click opens the extracted text, so the user can see exactly what the model got.
 */
export function DocumentChip({ doc, tone }: { doc: ChatDocument; tone: "user" | "assistant" }) {
  const [open, setOpen] = useState(false);
  const note = docSentNote(doc);
  const meta = docMeta(doc);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Show text of ${doc.name}`}
        className={cn(
          "flex max-w-full items-start gap-2 rounded-lg border px-2.5 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
          tone === "user"
            ? "border-primary-foreground/30 bg-primary-foreground/10 text-primary-foreground"
            : "border-border bg-card text-ink",
        )}
      >
        <FileText className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span className="min-w-0">
          <span className="block truncate text-[13px] font-semibold">{doc.name}</span>
          <span className="block text-[11px] opacity-80">{meta}</span>
          {note ? (
            <span className={cn("mt-0.5 flex items-start gap-1 text-[11px]", tone === "assistant" && "text-warning")}>
              <TriangleAlert className="mt-px size-3 shrink-0" aria-hidden />
              {note}
            </span>
          ) : null}
        </span>
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="break-all">{doc.name}</DialogTitle>
            <DialogDescription>
              {meta}
              {note ? ` · ${note}` : ""}
            </DialogDescription>
          </DialogHeader>
          <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap rounded-md bg-surface-2 p-3 text-[12.5px] text-ink">
            {doc.text}
          </pre>
          <DialogFooter className="sm:justify-start">
            <p className="text-[12px] text-ink-soft">
              This is the text extracted from the file. Layout, images and scanned pages are not included.
            </p>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
