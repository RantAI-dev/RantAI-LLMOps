/** Quant tag from a GGUF filename, e.g. "Model-Q4_K_M.gguf" -> "Q4_K_M". Pure, so server and browser share it. */
export function quantFromFile(file: string): string {
  const base = file.replace(/\.gguf$/i, "");
  const m = base.match(/(?:^|[._-])((?:IQ|Q)\d[A-Za-z0-9_]*|F16|F32|BF16)$/i);
  return (m ? m[1] : (base.split(/[._-]/).pop() ?? "default")).toUpperCase();
}
