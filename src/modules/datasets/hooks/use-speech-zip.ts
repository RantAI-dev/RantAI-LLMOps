"use client";

import { useEffect, useState } from "react";

import type { SpeechPurpose } from "@/lib/speech-schema";
import { DEFAULT_VISION_DATASET_MAX_BYTES } from "@/lib/vision-limits";
import { normalizeSpeechZip, type SpeechZipResult } from "@/modules/datasets/lib/speech-zip";

export type OpenSpeechZip = { bytes: Uint8Array; result: SpeechZipResult; zipBytes: number };

export type SpeechZipState =
  | { status: "idle" }
  | { status: "reading"; done: number; total: number }
  | { status: "ready"; zip: OpenSpeechZip }
  | { status: "error"; message: string };

/**
 * Open the ZIP of a speech dataset the user picked and check it: every clip is decoded, its length measured, every
 * row validated (nothing is uploaded here). Re-runs when the file or the purpose changes; a stale pass never
 * overwrites a newer one. Pass `active: false` to stay idle (another dataset type is selected).
 */
export function useSpeechZip(file: File | null, purpose: SpeechPurpose, active: boolean): SpeechZipState {
  const [state, setState] = useState<SpeechZipState>({ status: "idle" });

  useEffect(() => {
    if (!active || !file) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- nothing to read: forget the previous ZIP
      setState({ status: "idle" });
      return;
    }
    const ctl = new AbortController();
    setState({ status: "reading", done: 0, total: 0 });
    (async () => {
      if (file.size > DEFAULT_VISION_DATASET_MAX_BYTES) throw new Error("That ZIP is over the 2 GB limit.");
      const bytes = new Uint8Array(await file.arrayBuffer());
      let result: SpeechZipResult;
      try {
        result = await normalizeSpeechZip(bytes, {
          purpose,
          keepFiles: false,
          signal: ctl.signal,
          onProgress: (done, total) => !ctl.signal.aborted && setState({ status: "reading", done, total }),
        });
      } catch (err) {
        if (ctl.signal.aborted) return;
        throw err instanceof Error && /zip|archive/i.test(err.message) ? new Error("That file is not a readable ZIP archive.") : err;
      }
      if (!ctl.signal.aborted) setState({ status: "ready", zip: { bytes, result, zipBytes: file.size } });
    })().catch((err) => {
      if (!ctl.signal.aborted) setState({ status: "error", message: err instanceof Error ? err.message : "The ZIP could not be read." });
    });
    return () => ctl.abort();
  }, [file, purpose, active]);

  return state;
}
