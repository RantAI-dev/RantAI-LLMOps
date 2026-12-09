"use client";

import { SegmentedTabs, useUrlTab } from "@/components/ui/segmented-tabs";
import { ChatPlayground } from "@/modules/playground/components/chat-playground";
import { SpeechPlayground } from "@/modules/playground/components/speech-playground";

const TABS = [
  { id: "chat", label: "Chat" },
  { id: "speech", label: "Speech" },
] as const;
type Tab = (typeof TABS)[number]["id"];

/**
 * Playground: Chat (unchanged) and Speech. The chat stays mounted while the other tab is open, so a reply that is
 * still streaming is not lost by a look at Speech. `?tab=speech` links straight to it.
 */
export function PlaygroundPage() {
  const [tab, setTab] = useUrlTab<Tab>(
    TABS.map((t) => t.id),
    "chat"
  );
  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <SegmentedTabs label="Playground sections" tabs={TABS} value={tab} onChange={setTab} className="w-full max-w-xs shrink-0" />
      <div className={tab === "chat" ? "min-h-0 flex-1" : "hidden"}>
        <ChatPlayground />
      </div>
      {tab === "speech" ? (
        <div className="min-h-0 flex-1">
          <SpeechPlayground />
        </div>
      ) : null}
    </div>
  );
}
