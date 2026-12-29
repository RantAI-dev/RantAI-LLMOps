"use client";

import { FileSearch, MessageSquarePlus, Search, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { filterSessions } from "@/modules/playground/lib/session-inspector";
import { cn } from "@/lib/utils";
import type { ChatSession } from "@/modules/playground/types";

export function ChatSessionsSidebar({
  sessions,
  activeId,
  onNew,
  onSelect,
  onDelete,
  onInspect,
}: {
  sessions: ChatSession[];
  activeId: string;
  onNew: () => void;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
  onInspect?: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const visible = useMemo(() => filterSessions(sessions, query), [sessions, query]);

  return (
    <aside className="flex w-60 shrink-0 flex-col border-r border-hairline bg-surface">
      <div className="space-y-2 p-2">
        <Button type="button" variant="outline" className="w-full justify-start gap-2" onClick={onNew}>
          <MessageSquarePlus className="size-4" /> New chat
        </Button>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-2 size-3.5 text-ink-faint-strong" aria-hidden />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter sessions…"
            aria-label="Filter saved chat sessions"
            className="h-7.5 w-full rounded-md border border-input bg-background pl-7 pr-2 text-xs text-ink placeholder:text-ink-faint-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          />
        </div>
      </div>
      <div className="flex items-center justify-between px-3 pb-1 text-[12px] font-medium text-ink-soft">
        <span>Recents</span>
        <span className="tabular-nums text-[11px] text-ink-faint-strong">{visible.length}</span>
      </div>
      <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-2">
        {visible.map((s) => (
          <div
            key={s.id}
            className={cn(
              "group flex items-center rounded-md",
              s.id === activeId ? "bg-surface-2" : "hover:bg-surface-2"
            )}
          >
            <button
              type="button"
              onClick={() => onSelect(s.id)}
              className="min-w-0 flex-1 truncate px-2 py-1.5 text-left text-sm text-primary outline-none"
              title={s.title}
            >
              {s.title || "New chat"}
            </button>
            {onInspect && (
              <button
                type="button"
                onClick={() => onInspect(s.id)}
                className={cn(
                  "shrink-0 rounded p-1 text-ink-faint-strong outline-none hover:text-primary",
                  s.id === activeId ? "block" : "hidden group-hover:block"
                )}
                aria-label="Inspect session"
                title="Inspect session transcript & metrics"
              >
                <FileSearch className="size-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => onDelete(s.id)}
              className="mr-1 hidden shrink-0 rounded p-1 text-ink-faint-strong outline-none hover:text-danger group-hover:block"
              aria-label="Delete chat"
              title="Delete chat"
            >
              <Trash2 className="size-3.5" />
            </button>
          </div>
        ))}
        {!visible.length && (
          <p className="px-2 py-3 text-xs text-ink-soft">No matching sessions.</p>
        )}
      </div>
    </aside>
  );
}
