"use client";

import { Check, FileText, Loader2, Copy, Sheet } from "lucide-react";
import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { copyText } from "@/lib/copy-text";
import { downloadBlob, stamp } from "@/lib/download-blob";
import { markdownTables, parseMarkdown } from "@/modules/playground/lib/markdown-ast";

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/**
 * What to do with a finished reply: copy its Markdown, download it as Word, or download its tables as Excel
 * (one sheet per table). Everything runs in the browser, so it works in the demo and offline. The Word and
 * Excel writers load on click, so they cost nothing until used.
 */
export function MessageActions({ markdown }: { markdown: string }) {
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const [word, setWord] = useState<"idle" | "busy" | "failed">("idle");
  const [excel, setExcel] = useState<"idle" | "busy" | "failed">("idle");
  const tables = useMemo(() => markdownTables(markdown), [markdown]);

  async function onCopy() {
    const ok = await copyText(markdown);
    setCopy(ok ? "copied" : "failed");
    setTimeout(() => setCopy("idle"), ok ? 1500 : 2000);
  }

  async function onWord() {
    if (word === "busy") return;
    setWord("busy");
    try {
      const { replyDocument, toDocxBlob } = await import("@/modules/playground/lib/export-docx");
      const now = new Date();
      downloadBlob(await toDocxBlob(await replyDocument(markdown, { created: now, parse: parseMarkdown })), `reply-${stamp(now)}.docx`);
      setWord("idle");
    } catch (err) {
      console.error("[export] Word export failed:", err);
      setWord("failed");
      setTimeout(() => setWord("idle"), 2000);
    }
  }

  async function onExcel() {
    if (excel === "busy") return;
    setExcel("busy");
    try {
      const { buildTablesXlsx } = await import("@/modules/playground/lib/export-xlsx");
      const now = new Date();
      const bytes = buildTablesXlsx(tables, { title: "Playground tables", created: now });
      downloadBlob(new Blob([bytes as BlobPart], { type: XLSX_MIME }), `tables-${stamp(now)}.xlsx`);
      setExcel("idle");
    } catch (err) {
      console.error("[export] Excel export failed:", err);
      setExcel("failed");
      setTimeout(() => setExcel("idle"), 2000);
    }
  }

  const noTable = tables.length === 0;
  return (
    <div data-testid="message-actions" className="flex items-center gap-1 px-1 text-[12px] text-ink-soft">
      <Button type="button" variant="ghost" size="xs" onClick={() => void onCopy()} aria-label="Copy reply">
        {copy === "copied" ? <Check aria-hidden /> : <Copy aria-hidden />}
        {copy === "copied" ? "Copied" : copy === "failed" ? "Copy failed" : "Copy"}
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        onClick={() => void onWord()}
        disabled={word === "busy"}
        aria-label="Download reply as Word (.docx)"
      >
        {word === "busy" ? <Loader2 className="animate-spin" aria-hidden /> : <FileText aria-hidden />}
        {word === "failed" ? "Export failed" : "Word"}
      </Button>
      {noTable ? (
        <span title="No table in this reply" className="inline-flex">
          <Button type="button" variant="ghost" size="xs" disabled aria-label="Download tables as Excel (.xlsx)">
            <Sheet aria-hidden />
            Excel
          </Button>
        </span>
      ) : (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => void onExcel()}
          disabled={excel === "busy"}
          title={tables.length === 1 ? "1 table, one sheet" : `${tables.length} tables, one sheet each`}
          aria-label="Download tables as Excel (.xlsx)"
        >
          {excel === "busy" ? <Loader2 className="animate-spin" aria-hidden /> : <Sheet aria-hidden />}
          {excel === "failed" ? "Export failed" : "Excel"}
        </Button>
      )}
    </div>
  );
}
