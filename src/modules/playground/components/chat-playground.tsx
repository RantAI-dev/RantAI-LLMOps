"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { ChatArea } from "@/modules/playground/components/chat-area";
import { DEFAULT_CHAT_SELECTION, type ChatSelection } from "@/modules/playground/lib/chat-selection";
import { ChatSessionsSidebar } from "@/modules/playground/components/chat-sessions-sidebar";
import { SessionInspectorDrawer } from "@/modules/playground/components/session-inspector-drawer";
import { useChatSessions } from "@/modules/playground/hooks/use-chat-sessions";

export function ChatPlayground() {
  const {
    sessions,
    activeId,
    activeSession,
    loaded,
    newChat,
    selectChat,
    deleteChat,
    setActiveMessages,
  } = useChatSessions();

  // Arriving from Model Registry's "Test" (`/playground?model=<id>`): open a FRESH
  // chat with that model preselected. We wait for `loaded` first — creating the
  // chat before the saved conversations arrive would let the load discard it (an
  // empty session isn't kept). `presetModel` lives here (not in the per-session
  // ChatArea, which remounts) and is cleared once the new chat's ChatArea applies it.
  const [presetModel, setPresetModel] = useState("");
  // `&engine=peregrine` (from a fine-tune's "Run on CPU"): the engine that serves that model.
  const [presetEngine, setPresetEngine] = useState("");
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const inspectedSession = inspectedId ? (sessions.find((s) => s.id === inspectedId) ?? null) : null;
  const clearPreset = useCallback(() => {
    setPresetModel("");
    setPresetEngine("");
  }, []);
  // The last engine + model picked. ChatArea is keyed by session, so "New chat" remounts it; without this
  // the pick resets and the next message silently loads the default Ollama model.
  const [selection, setSelection] = useState<ChatSelection>(DEFAULT_CHAT_SELECTION);
  const updateSelection = useCallback((update: Partial<ChatSelection>) => {
    setSelection((s) => ({ ...s, ...update }));
  }, []);
  const preselectHandled = useRef(false);
  useEffect(() => {
    if (!loaded || preselectHandled.current) return;
    preselectHandled.current = true;
    const params = new URLSearchParams(window.location.search);
    const m = params.get("model");
    if (!m) return;
    const t = setTimeout(() => {
      newChat();
      setPresetModel(m);
      setPresetEngine(params.get("engine") ?? "");
      params.delete("model");
      params.delete("engine");
      const qs = params.toString();
      window.history.replaceState(null, "", window.location.pathname + (qs ? `?${qs}` : ""));
    }, 0);
    return () => clearTimeout(t);
  }, [loaded, newChat]);

  return (
    <div className="flex h-full min-h-0 overflow-hidden rounded-lg border border-hairline bg-card">
      <ChatSessionsSidebar
        sessions={sessions}
        activeId={activeId}
        onNew={newChat}
        onSelect={selectChat}
        onDelete={deleteChat}
        onInspect={setInspectedId}
      />
      {/* Wait for the saved chats: a placeholder chat shown before they arrive is swapped for the newest
          saved one when they do, remounting ChatArea and dropping a model picked in between. */}
      {!loaded ? (
        <div role="status" className="flex flex-1 items-center justify-center text-[13px] text-ink-soft">
          Loading chats…
        </div>
      ) : activeSession ? (
        <ChatArea
          key={activeSession.id}
          messages={activeSession.messages}
          title={activeSession.title}
          setMessages={setActiveMessages}
          presetModel={presetModel}
          presetEngine={presetEngine}
          onPresetApplied={clearPreset}
          initialSelection={selection}
          onSelectionChange={updateSelection}
          onInspectSession={() => setInspectedId(activeSession.id)}
        />
      ) : null}
      <SessionInspectorDrawer session={inspectedSession} onClose={() => setInspectedId(null)} />
    </div>
  );
}
