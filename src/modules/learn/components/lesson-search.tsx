"use client";

import { Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useId, useMemo, useRef, useState } from "react";

import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { typingTarget } from "@/modules/learn/components/lesson-keys";
import { searchLessons, type IndexedLesson } from "@/modules/learn/lib/search";
import { STR } from "@/modules/learn/strings";

const hrefOf = (h: { id: string; section?: string }) => `/learn/${h.id}${h.section ? `#${h.section}` : ""}`;

function Highlight({ text, terms }: { text: string; terms: string[] }) {
  if (terms.length === 0) return <>{text}</>;
  const re = new RegExp(`(${terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "ig");
  return (
    <>
      {text.split(re).map((part, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="rounded-sm bg-warning-soft px-0.5 text-ink">
            {part}
          </mark>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </>
  );
}

/** Search over the lessons' titles, headings and text. The index is fetched the first time the box is focused. */
export function LessonSearch() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [index, setIndex] = useState<IndexedLesson[] | null>(null);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const loading = useRef(false);

  function ensureIndex() {
    if (index || loading.current) return;
    loading.current = true;
    void import("@/modules/learn/content/search-index").then((m) => m.loadSearchIndex()).then(setIndex);
  }

  // "/" jumps to the box from anywhere on the page.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || typingTarget(e.target)) return;
      e.preventDefault();
      inputRef.current?.focus();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const hits = useMemo(() => (index ? searchLessons(index, query) : []), [index, query]);
  const terms = useMemo(() => query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean), [query]);
  const active = Math.min(cursor, Math.max(0, hits.length - 1));
  const showList = query.trim() !== "";

  return (
    <div className="relative">
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-soft" aria-hidden />
      <Input
        ref={inputRef}
        value={query}
        onFocus={ensureIndex}
        onChange={(e) => {
          ensureIndex();
          setQuery(e.target.value);
          setCursor(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && hits.length) {
            e.preventDefault();
            setCursor(Math.min(hits.length - 1, active + 1));
          } else if (e.key === "ArrowUp" && hits.length) {
            e.preventDefault();
            setCursor(Math.max(0, active - 1));
          } else if (e.key === "Enter" && hits[active]) {
            e.preventDefault();
            router.push(hrefOf(hits[active]));
          } else if (e.key === "Escape") {
            setQuery("");
            setCursor(0);
          }
        }}
        placeholder={STR.searchPlaceholder}
        aria-label={STR.searchLabel}
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={hits[active] ? `${listId}-${active}` : undefined}
        className="h-10 pl-9"
        data-testid="learn-search"
      />
      {showList ? (
        <ul id={listId} role="listbox" className="absolute top-full right-0 left-0 z-30 mt-1 max-h-96 overflow-y-auto rounded-lg border border-border bg-popover py-1 shadow-lg">
          {hits.length ? (
            hits.map((h, i) => (
              <li key={`${h.id}-${h.section ?? ""}`} id={`${listId}-${i}`} role="option" aria-selected={i === active}>
                <Link
                  href={hrefOf(h)}
                  onMouseEnter={() => setCursor(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  className={cn("flex items-start gap-3 px-3 py-2 text-sm", i === active ? "bg-surface-2" : "hover:bg-surface-2")}
                >
                  <span className="mt-0.5 w-8 shrink-0 rounded bg-primary-soft px-1 py-0.5 text-center text-[11px] font-semibold text-ink">{h.code}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium text-ink">
                      <Highlight text={h.title} terms={terms} />
                    </span>
                    {h.sectionTitle ? <span className="block text-xs text-ink-soft">In: <Highlight text={h.sectionTitle} terms={terms} />
                      </span> : null}
                    <span className="block text-[13px] leading-5 text-ink-soft">
                      <Highlight text={h.snippet} terms={terms} />
                    </span>
                  </span>
                </Link>
              </li>
            ))
          ) : (
            <li className="px-3 py-2 text-sm text-ink-soft">{index ? `No lesson matches “${query.trim()}”.` : "Searching…"}</li>
          )}
        </ul>
      ) : null}
    </div>
  );
}
