import { documentsOf, textOf, type MessageContent } from "@/lib/chat-content";
import type { ChatSession } from "@/modules/playground/types";

// Chat history is persisted server-side (see use-chat-sessions + /api/conversations).
// These remain the small client-side helpers for creating new sessions.

export function generateSessionId(): string {
  return `chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function makeEmptySession(): ChatSession {
  const now = new Date().toISOString();
  return { id: generateSessionId(), title: "New chat", messages: [], createdAt: now, updatedAt: now };
}

/**
 * Title from the first user message: its text, else `Document: <name>` for a file sent without a
 * question, else "Image" for a picture sent without a caption.
 */
export function sessionTitle(content: MessageContent): string {
  const text = textOf(content).trim().slice(0, 48);
  if (text) return text;
  const doc = documentsOf(content)[0];
  return doc ? `Document: ${doc.name}`.slice(0, 48) : "Image";
}
