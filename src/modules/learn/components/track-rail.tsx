import Link from "next/link";

import { cn } from "@/lib/utils";
import { LessonStatusMark } from "@/modules/learn/components/lesson-status";
import type { Track } from "@/modules/learn/types";

/** The lessons of the current track, to jump between them (done ticks come from the browser's progress). */
export function TrackRail({ track, currentId }: { track: Track; currentId: string }) {
  return (
    <nav aria-label={`${track.name} lessons`} className="text-[13px]">
      <p className="mb-2 px-2 text-xs font-semibold tracking-wide text-ink-soft uppercase">
        {track.code} · {track.name}
      </p>
      <ul className="space-y-0.5">
        {track.lessons.map((l) => {
          const code = l.id.toUpperCase();
          const current = l.id === currentId;
          if (l.status !== "available") {
            return (
              <li key={l.id} className="flex gap-2 rounded-md px-2 py-1.5 text-ink-faint" title="Coming in a later update">
                <span className="w-6 shrink-0 font-medium">{code}</span>
                <span className="min-w-0 flex-1 leading-5">{l.title}</span>
              </li>
            );
          }
          return (
            <li key={l.id}>
              <Link
                href={`/learn/${l.id}`}
                aria-current={current ? "page" : undefined}
                className={cn("flex items-start gap-2 rounded-md px-2 py-1.5 leading-5 transition-colors", current ? "bg-primary-soft font-medium text-ink" : "text-ink-soft hover:bg-surface-2 hover:text-ink")}
              >
                <span className="w-6 shrink-0 font-medium">{code}</span>
                <span className="min-w-0 flex-1">{l.title}</span>
                <span className="mt-1.5">
                  <LessonStatusMark id={l.id} />
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
