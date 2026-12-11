"use client";

import { useState } from "react";

import { SegmentedTabs } from "@/components/ui/segmented-tabs";
import { AsrPanel } from "@/modules/playground/components/asr-panel";
import { TtsPanel } from "@/modules/playground/components/tts-panel";

const SUB_TABS = [
  { id: "transcribe", label: "Transcribe" },
  { id: "speak", label: "Speak" },
] as const;
type SubTab = (typeof SUB_TABS)[number]["id"];

/** Playground → Speech: Transcribe (speech recognition) and Speak (text to speech). Each panel says so when its engine is not set up. */
export function SpeechPlayground() {
  const [tab, setTab] = useState<SubTab>("transcribe");
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-lg border border-hairline bg-card">
      <div className="shrink-0 border-b border-hairline p-2">
        <SegmentedTabs label="Speech tools" tabs={SUB_TABS} value={tab} onChange={setTab} className="w-full max-w-xs" />
      </div>
      <div className="flex min-h-0 flex-1 overflow-hidden">{tab === "transcribe" ? <AsrPanel /> : <TtsPanel />}</div>
    </div>
  );
}
