"use client";

import { useState } from "react";

import { SegmentedTabs, useUrlTab } from "@/components/ui/segmented-tabs";
import { CompareView } from "@/modules/playground/components/compare-view";
import { ChatPlayground } from "@/modules/playground/components/chat-playground";
import { SpeechPlayground } from "@/modules/playground/components/speech-playground";

const TABS = [
  { id: "chat", label: "Chat" },
  { id: "compare", label: "Compare" },
  { id: "speech", label: "Speech" },
] as const;
type Tab = (typeof TABS)[number]["id"];

/**
 * Playground: Chat, Compare and Speech. The chat stays mounted while another tab is open, so a reply that is
 * still streaming is not lost by a look at Speech. Compare is mounted on first visit and then kept (hidden), so a
 * running comparison survives a look at Chat. `?tab=compare` and `?tab=speech` link straight to them.
 */
export function PlaygroundPage() {
  const [tab, setTab] = useUrlTab<Tab>(
    TABS.map((t) => t.id),
    "chat"
  );
  const [compareMounted, setCompareMounted] = useState(tab === "compare");
  // Also true when the URL itself moves to Compare (a link from elsewhere), not only a click on the tab.
  if (tab === "compare" && !compareMounted) setCompareMounted(true);
  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <SegmentedTabs label="Playground sections" tabs={TABS} value={tab} onChange={setTab} className="w-full max-w-sm shrink-0" />
      <div className={tab === "chat" ? "min-h-0 flex-1" : "hidden"}>
        <ChatPlayground />
      </div>
      {compareMounted ? (
        <div className={tab === "compare" ? "min-h-0 flex-1" : "hidden"}>
          <CompareView />
        </div>
      ) : null}
      {tab === "speech" ? (
        <div className="min-h-0 flex-1">
          <SpeechPlayground />
        </div>
      ) : null}
    </div>
  );
}
