import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";

import { CheckQuestion } from "@/modules/learn/components/check-question";
import { getProgress, resetProgressCacheForTests } from "@/modules/learn/lib/progress-store";

beforeEach(() => {
  window.localStorage.clear();
  resetProgressCacheForTests();
});

const props = {
  lessonId: "a1",
  qid: "q1",
  number: 1,
  prompt: "Which?",
  options: [
    { label: "Right one", why: "because it is" },
    { label: "Wrong one", why: "because it is not" },
    { label: "Other wrong", why: "nope" },
  ],
  correctIndex: 0,
  order: [2, 0, 1],
  plan: { q1: 0 },
};

describe("CheckQuestion", () => {
  it("shows the options in the given order and nothing is marked at first", () => {
    render(<CheckQuestion {...props} />);
    const buttons = screen.getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual(["Other wrong", "Right one", "Wrong one"]);
    expect(screen.queryByRole("status")).toBeNull();
  });
  it("explains a wrong pick, lets the learner reveal the answer, and try again", async () => {
    const user = userEvent.setup();
    render(<CheckQuestion {...props} />);
    await user.click(screen.getByRole("button", { name: "Wrong one" }));
    expect(screen.getByRole("status")).toHaveTextContent("Not quite.");
    expect(screen.getByText("because it is not")).toBeInTheDocument();
    expect(screen.queryByText("because it is")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Show answer" }));
    expect(screen.getByText("because it is")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.queryByRole("status")).toBeNull();
    expect(getProgress().lessons.a1?.checks?.q1).toBeUndefined();
  });
  it("says Correct. for the right option, remembers it, and completes the lesson", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<CheckQuestion {...props} />);
    await user.click(screen.getByRole("button", { name: "Wrong one" }));
    await user.click(screen.getByRole("button", { name: "Right one" }));
    expect(screen.getByRole("status")).toHaveTextContent("Correct.");
    expect(getProgress().lessons.a1.completed).toBeGreaterThan(0);
    unmount();
    render(<CheckQuestion {...props} />);
    expect(screen.getByRole("status")).toHaveTextContent("Correct.");
    expect(screen.getByRole("button", { name: "Right one" })).toHaveAttribute("aria-pressed", "true");
  });
});
