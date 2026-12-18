"use client";

import { useEffect } from "react";

import { useScrollSpy } from "@/modules/learn/components/lesson-toc";
import { progress } from "@/modules/learn/lib/progress-store";

/** Records that the lesson was opened and, while the learner reads, which section they are in (so Continue can resume there). */
export function LessonTracker({ lessonId, sectionIds }: { lessonId: string; sectionIds: string[] }) {
  useEffect(() => {
    progress.opened(lessonId);
  }, [lessonId]);

  const active = useScrollSpy(sectionIds);
  useEffect(() => {
    if (!active) return;
    const t = setTimeout(() => progress.section(lessonId, active), 1000);
    return () => clearTimeout(t);
  }, [lessonId, active]);

  return null;
}
