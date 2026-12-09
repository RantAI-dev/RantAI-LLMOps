"use client";

import { AsrPanel } from "@/modules/playground/components/asr-panel";

/**
 * Playground → Speech. Speech recognition only for now; a text-to-speech panel is added when that engine exists
 * (nothing is shown for something that cannot work).
 */
export function SpeechPlayground() {
  return (
    <div className="flex h-full min-h-0 overflow-hidden rounded-lg border border-hairline bg-card">
      <AsrPanel />
    </div>
  );
}
