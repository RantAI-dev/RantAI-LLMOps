import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GetStarted } from "@/modules/dashboard/components/get-started";

const KEY = "llmops.dashboard.getStarted";
const fetchMock = vi.fn();

beforeEach(() => {
  window.localStorage.clear();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("GetStarted", () => {
  it("shows the heading, three actions and six Learn links with their targets", () => {
    render(<GetStarted />);
    expect(screen.getByRole("heading", { name: "Get started" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Playground" })).toHaveAttribute("href", "/playground");
    expect(screen.getByRole("link", { name: "Start fine-tuning" })).toHaveAttribute("href", "/finetune");
    expect(screen.getByRole("link", { name: "Go to Deploy" })).toHaveAttribute("href", "/deploy");
    const learn = within(screen.getByRole("navigation", { name: "Learn" }));
    const expected: Array<[string, string]> = [
      ["Prepare a dataset", "/datasets"],
      ["Compare base vs fine-tune", "/evals?tab=retention"],
      ["Compare models side by side", "/playground?tab=compare"],
      ["Serve via the API gateway", "/deploy?tab=access"],
      ["Try speech", "/playground?tab=speech"],
      ["Run on CPU or edge", "/deploy?tab=edge"],
    ];
    expect(learn.getAllByRole("link")).toHaveLength(6);
    for (const [name, href] of expected) expect(learn.getByRole("link", { name })).toHaveAttribute("href", href);
  });

  it("makes no request", () => {
    render(<GetStarted />);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("folds with Hide, remembers it, and unfolds with Show", async () => {
    const { unmount } = render(<GetStarted />);
    await userEvent.click(screen.getByRole("button", { name: "Hide" }));
    expect(screen.queryByRole("link", { name: "Open Playground" })).toBeNull();
    expect(screen.getByRole("button", { name: "Show" })).toBeInTheDocument();
    expect(window.localStorage.getItem(KEY)).toBe("collapsed");

    unmount();
    render(<GetStarted />);
    expect(screen.queryByRole("link", { name: "Open Playground" })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(screen.getByRole("link", { name: "Open Playground" })).toBeInTheDocument();
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it("still renders expanded when storage throws", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    render(<GetStarted />);
    expect(screen.getByRole("link", { name: "Open Playground" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Hide" })); // must not crash
    expect(screen.getByRole("heading", { name: "Get started" })).toBeInTheDocument();
  });
});
