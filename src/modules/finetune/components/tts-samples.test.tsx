import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TtsSamples } from "@/modules/finetune/components/tts-samples";

afterEach(() => vi.unstubAllGlobals());

const stub = (samples: unknown) => vi.stubGlobal("fetch", vi.fn(async () => Response.json({ samples })));

describe("TtsSamples", () => {
  it("a tts job shows Before and After players", async () => {
    stub([
      { name: "sample_orpheus_before_training.wav", stage: "before" },
      { name: "sample_orpheus_after_training.wav", stage: "after" },
    ]);
    render(<TtsSamples jobId="42" />);
    const before = await screen.findByLabelText("Before training sample");
    const after = screen.getByLabelText("After training sample");
    expect(before.getAttribute("src")).toBe("/api/finetune/42/artifacts/sample_orpheus_before_training.wav");
    expect(after.getAttribute("src")).toBe("/api/finetune/42/artifacts/sample_orpheus_after_training.wav");
    expect(before.getAttribute("preload")).toBe("none");
  });

  it("no samples shows the empty message", async () => {
    stub([]);
    render(<TtsSamples jobId="42" />);
    expect(await screen.findByText("No audio samples were saved by this run.")).toBeInTheDocument();
    expect(screen.queryByLabelText(/training sample/)).toBeNull();
  });

  it("says when only one of the two was saved", async () => {
    stub([{ name: "sample_orpheus_after_training.wav", stage: "after" }]);
    render(<TtsSamples jobId="42" />);
    await waitFor(() => expect(screen.getByLabelText("After training sample")).toBeInTheDocument());
    expect(screen.getByText("Not saved.")).toBeInTheDocument();
  });

  it("shows the empty message when the request fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("down"); }));
    render(<TtsSamples jobId="42" />);
    expect(await screen.findByText("No audio samples were saved by this run.")).toBeInTheDocument();
  });
});
