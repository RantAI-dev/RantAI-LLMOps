/**
 * Names shared by everything that reads a fine-tune's GGUF export: the Peregrine deployer, the CPU benchmark and
 * the signed download link. Pure (no Docker, no Node-only imports), so the browser bundle can use it too.
 */

/** An export tag as `fineTuneTag()` (src/lib/finetune.ts) makes it: rantai-<slug>-<job>. */
export const FINETUNE_TAG_RE = /^rantai-[a-z0-9][a-z0-9._-]{0,79}$/;

/** The GGUF types a fine-tune can be exported to (the same list as EXPORT_OUTTYPES in finetune.ts). */
export const EXPORT_QUANTS = ["q8_0", "f16", "bf16", "q4_k_m", "q5_k_m"] as const;
export type ExportQuant = (typeof EXPORT_QUANTS)[number];

export function isExportQuant(v: unknown): v is ExportQuant {
  return typeof v === "string" && (EXPORT_QUANTS as readonly string[]).includes(v);
}

export function isFineTuneTag(v: unknown): v is string {
  return typeof v === "string" && FINETUNE_TAG_RE.test(v) && !v.includes("..");
}

/** `<tag>.<quant>.gguf`, how the export script names the file under rantai_merged/<tag>/. */
export function exportFileName(tag: string, quant: ExportQuant): string {
  return `${tag}.${quant}.gguf`;
}
