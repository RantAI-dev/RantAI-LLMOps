import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SpeechPlayground } from "@/modules/playground/components/speech-playground";

beforeEach(() => {
  const off = { configured: false, available: false, models: [] };
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ asr: off, tts: off })));
});
afterEach(() => vi.unstubAllGlobals());

describe("SpeechPlayground", () => {
  it("opens on Transcribe and switches to Speak", async () => {
    render(<SpeechPlayground />);
    expect(await screen.findByText("Speech recognition is not set up")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Transcribe" }).getAttribute("aria-selected")).toBe("true");
    await userEvent.click(screen.getByRole("tab", { name: "Speak" }));
    expect(await screen.findByText("Text to speech is not set up")).toBeTruthy();
    expect(screen.queryByText("Speech recognition is not set up")).toBeNull();
  });
});
