import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { getLesson, LessonView } from "@/modules/learn";

type Props = { params: Promise<{ lessonId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lessonId } = await params;
  const lesson = await getLesson(lessonId);
  return { title: lesson ? `${lesson.id.toUpperCase()} · ${lesson.title} · Learn` : "Learn" };
}

export default async function Page({ params }: Props) {
  const { lessonId } = await params;
  const lesson = await getLesson(lessonId);
  if (!lesson) notFound();
  return <LessonView lesson={lesson} />;
}
