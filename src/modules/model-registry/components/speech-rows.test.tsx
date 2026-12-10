import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { ModelDetailToolbar } from "@/modules/model-registry/components/model-detail-toolbar";
import { ModelTable } from "@/modules/model-registry/components/model-table";
import { speechToRegistryModel, tlToRegistryModel } from "@/modules/model-registry/lib/from-tl";

const now = "2026-12-10T00:00:00Z";
const chat = tlToRegistryModel({ id: "qwen2.5:0.5b", name: "qwen2.5:0.5b", architecture: "Qwen2ForCausalLM", sizeMb: 400, isGguf: true, downloaded: true }, now);
const whisper = speechToRegistryModel(
  { source: "finetune", jobId: "42", name: "whisper-id", status: "COMPLETE", base: "openai/whisper-small", kind: "asr", path: "/root/.transformerlab/x", language: "id", werBefore: null, werAfter: null, dtype: null, weightsBytes: 10, served: true },
  now
);
const noop = vi.fn();

describe("speech rows in the registry", () => {
  it("speech rows offer no delete", async () => {
    render(<ModelTable models={[chat, whisper]} onView={noop} onTest={noop} onFineTune={noop} onCompare={noop} onDelete={noop} />);
    expect(screen.getByText("Speech Recognition")).toBeTruthy();
    // one actions menu (the chat model); the speech row only has View Detail
    const menus = screen.getAllByRole("button", { name: "More actions" });
    expect(menus).toHaveLength(1);
    expect(screen.getAllByTitle("View Detail")).toHaveLength(2);
    await userEvent.click(menus[0]!);
    expect(await screen.findByText("Delete")).toBeTruthy();
  });

  it("the detail toolbar is empty for a speech model and complete for a chat model", () => {
    const { container, rerender } = render(<ModelDetailToolbar model={whisper} onTest={noop} onFineTune={noop} onCompare={noop} onDelete={noop} />);
    expect(container.innerHTML).toBe("");
    rerender(<ModelDetailToolbar model={chat} onTest={noop} onFineTune={noop} onCompare={noop} onDelete={noop} />);
    expect(screen.getByRole("button", { name: /Fine-tune/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "More actions" })).toBeTruthy();
  });
});
