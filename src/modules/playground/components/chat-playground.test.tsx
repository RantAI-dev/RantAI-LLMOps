import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const sessions = { loaded: false };
vi.mock("@/modules/playground/hooks/use-chat-sessions", () => ({
  useChatSessions: () => ({
    sessions: [],
    activeId: "s1",
    activeSession: { id: "s1", messages: [] },
    loaded: sessions.loaded,
    newChat: () => {},
    selectChat: () => {},
    deleteChat: () => {},
    setActiveMessages: () => {},
  }),
}));
vi.mock("@/modules/playground/components/chat-area", () => ({ ChatArea: () => <div>chat area</div> }));
vi.mock("@/modules/playground/components/chat-sessions-sidebar", () => ({ ChatSessionsSidebar: () => null }));

import { ChatPlayground } from "@/modules/playground/components/chat-playground";

describe("ChatPlayground", () => {
  it("waits for the saved chats before mounting the chat, so a model pick is not dropped by a remount", () => {
    sessions.loaded = false;
    const { rerender } = render(<ChatPlayground />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading chats");
    expect(screen.queryByText("chat area")).toBeNull();
    sessions.loaded = true;
    rerender(<ChatPlayground />);
    expect(screen.getByText("chat area")).toBeInTheDocument();
  });
});
