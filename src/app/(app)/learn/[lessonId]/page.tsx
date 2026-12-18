import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { getLesson, LessonView } from "@/modules/learn";

export async function generateMetadata({ params }: PageProps<"/learn/[lessonId]">): Promise<Metadata> {
  const { lessonId } = await params;
  const lesson = await getLesson(lessonId);
  return { title: lesson ? `${lesson.id.toUpperCase()} · ${lesson.title} · Learn` : "Learn" };
}

export default async function Page({ params }: PageProps<"/learn/[lessonId]">) {
  const { lessonId } = await params;
  const lesson = await getLesson(lessonId);
  if (!lesson) notFound();
  return <LessonView lesson={lesson} />;
}
