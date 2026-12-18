import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";

import { ExerciseCard, ExerciseCounter } from "@/modules/learn/components/exercise-card";
import { getProgress, resetProgressCacheForTests } from "@/modules/learn/lib/progress-store";

beforeEach(() => {
  window.localStorage.clear();
  resetProgressCacheForTests();
});

const card = (
  <>
    <ExerciseCard
      lessonId="a1"
      exId="e1"
      number={1}
      prompt="Compute it."
      answer={{ type: "number", value: -0.2, tol: 0.02, abs: 0.005 }}
      hint="Multiply, then add."
      solution="It is minus 0.2."
    />
    <ExerciseCounter lessonId="a1" ids={["e1", "e2", "e3"]} />
  </>
);

describe("ExerciseCard", () => {
  it("says what to do for text that is not a number", async () => {
    const user = userEvent.setup();
    render(card);
    await user.type(screen.getByLabelText(/your answer to exercise 1/i), "lots");
    await user.click(screen.getByRole("button", { name: "Check" }));
    expect(screen.getByRole("status")).toHaveTextContent("Enter a number, e.g. 0.25 or 1.5e9.");
  });
  it("walks wrong, hint, right (with Enter), solution", async () => {
    const user = userEvent.setup();
    render(card);
    const input = screen.getByLabelText(/your answer to exercise 1/i);
    await user.type(input, "5");
    await user.click(screen.getByRole("button", { name: "Check" }));
    expect(screen.getByRole("status")).toHaveTextContent("Not yet. Try the hint.");
    expect(screen.queryByTestId("exercise-hint")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Hint" }));
    expect(screen.getByTestId("exercise-hint")).toHaveTextContent("Multiply, then add.");
    await user.clear(input);
    await user.type(input, "-0.2{Enter}");
    expect(screen.getByRole("status")).toHaveTextContent("Correct.");
    expect(screen.getByTestId("exercise-counter")).toHaveTextContent("1 of 3 solved");
    await user.click(screen.getByRole("button", { name: "Show solution" }));
    expect(screen.getByTestId("exercise-solution")).toHaveTextContent("It is minus 0.2.");
    expect(getProgress().lessons.a1.ex?.e1).toEqual({ hint: true, solved: true, solution: true });
  });
});
