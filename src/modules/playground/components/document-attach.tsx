"use client";

import { FileText, Loader2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import type { ChatDocument } from "@/lib/chat-content";
import { DOC_ACCEPT, docMeta } from "@/lib/chat-documents";
import { clientDocLimits, documentAttachError, extractChatDocument } from "@/modules/playground/lib/document-prep";

export type DocumentItem = {
  id: string;
  name: string;
  status: "reading" | "ready";
  doc?: ChatDocument;
  ctrl: AbortController;
};

let seq = 0;

/**
 * Documents of the message being written: pick, paste or drop PDF, Word, .txt or .md files. Each one is
 * read once on the server and kept as extracted text; the message later carries that text, never the
 * file. `disabled` turns every entry point off (a reply still streaming).
 */
export function useDocumentAttachments({ disabled, onError }: { disabled: boolean; onError: (message: string | null) => void }) {
  const [items, setItems] = useState<DocumentItem[]>([]);
  // Count including files still being read, so a quick double drop cannot pass the limit.
  const countRef = useRef(0);
  const itemsRef = useRef<DocumentItem[]>([]);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);
  // Stop reads still running when the chat is left.
  useEffect(
    () => () => {
      for (const it of itemsRef.current) if (it.status === "reading") it.ctrl.abort();
    },
    [],
  );

  const addFiles = useCallback(
    async (files: File[]) => {
      if (disabled) return;
      onError(null);
      for (const file of files) {
        const problem = documentAttachError(file, countRef.current);
        if (problem) {
          onError(problem);
          if (countRef.current >= clientDocLimits().maxDocsPerMessage) break;
          continue;
        }
        countRef.current += 1;
        const id = `doc-${(seq += 1)}`;
        const ctrl = new AbortController();
        setItems((prev) => [...prev, { id, name: file.name, status: "reading", ctrl }]);
        try {
          const doc = await extractChatDocument(file, ctrl.signal);
          setItems((prev) => prev.map((a) => (a.id === id ? { ...a, doc, name: doc.name, status: "ready" } : a)));
        } catch (err) {
          if (ctrl.signal.aborted) continue; // removed while reading: nothing to report
          countRef.current = Math.max(0, countRef.current - 1);
          setItems((prev) => prev.filter((a) => a.id !== id));
          onError(err instanceof Error ? err.message : "Could not read the file.");
        }
      }
    },
    [disabled, onError],
  );

  const remove = useCallback((id: string) => {
    setItems((prev) => {
      const gone = prev.find((a) => a.id === id);
      if (!gone) return prev;
      gone.ctrl.abort();
      countRef.current = Math.max(0, countRef.current - 1);
      return prev.filter((a) => a.id !== id);
    });
  }, []);

  const clear = useCallback(() => {
    countRef.current = 0;
    setItems([]);
  }, []);

  return {
    items,
    addFiles,
    remove,
    clear,
    reading: items.some((a) => a.status === "reading"),
    docs: items.flatMap((a) => (a.status === "ready" && a.doc ? [a.doc] : [])),
  };
}

/** The document button, next to the image button. Stays enabled for text-only models: documents are text. */
export function DocumentButton({
  onFiles,
  disabled,
  disabledReason,
}: {
  onFiles: (files: File[]) => void;
  disabled?: boolean;
  disabledReason?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <span title={disabled ? disabledReason : "Attach a PDF, Word (.docx), .txt or .md file"} className="inline-flex">
      <input
        ref={inputRef}
        type="file"
        accept={DOC_ACCEPT}
        multiple
        hidden
        data-testid="document-file-input"
        onChange={(e) => {
          onFiles(Array.from(e.target.files ?? []));
          e.target.value = ""; // allow picking the same file again
        }}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        disabled={disabled}
        onClick={() => inputRef.current?.click()}
        aria-label="Attach documents"
      >
        <FileText className="size-4" aria-hidden />
      </Button>
    </span>
  );
}

/** Chips of the documents being read or ready, each with a remove button. */
export function PendingDocuments({ items, onRemove }: { items: DocumentItem[]; onRemove: (id: string) => void }) {
  if (items.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-2 px-1 pt-1" aria-label="Attached documents">
      {items.map((a) => (
        <li
          key={a.id}
          className="flex max-w-full items-center gap-1.5 rounded-lg border border-border bg-surface-2 px-2 py-1 text-[12px] text-ink"
        >
          <FileText className="size-3.5 shrink-0 text-ink-soft" aria-hidden />
          <span className="max-w-48 truncate font-medium">{a.name}</span>
          {a.status === "reading" ? (
            <span className="flex items-center gap-1 text-ink-soft">
              <Loader2 className="size-3 animate-spin text-primary" aria-hidden />
              Reading…
            </span>
          ) : a.doc ? (
            <span className="text-ink-soft">{docMeta(a.doc)}</span>
          ) : null}
          <button
            type="button"
            onClick={() => onRemove(a.id)}
            aria-label={`Remove ${a.name}`}
            className="grid size-4 shrink-0 place-items-center rounded-full text-ink-soft hover:text-danger"
          >
            <X className="size-3" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}
