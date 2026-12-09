/**
 * The playable source of an audio cell: a `data:audio/...` string, or the `{audio_data_url, ...}` object that
 * Transformer Lab makes of a Hugging Face Audio column (arrives here as JSON text). Null for anything else.
 */
export function audioDataUrlOf(value: string | undefined): string | null {
  if (typeof value !== "string") return null;
  if (/^data:audio\/[a-z0-9.+-]+;base64,/i.test(value)) return value;
  if (value.startsWith("{") && value.includes('"audio_data_url"')) {
    try {
      const url = (JSON.parse(value) as { audio_data_url?: unknown }).audio_data_url;
      return typeof url === "string" && /^data:audio\/[a-z0-9.+-]+;base64,/i.test(url) ? url : null;
    } catch {
      return null;
    }
  }
  return null;
}
