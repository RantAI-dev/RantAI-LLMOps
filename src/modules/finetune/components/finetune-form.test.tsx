import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

// The pickers are network-backed; the test only needs to know which base and dataset are selected and to pick one.
vi.mock("@/modules/hub/components/hf-search", () => ({
  HfSearch: ({ kind, selected, onPick, presets }: { kind: string; selected: string; onPick: (id: string) => void; presets: { id: string; label: string }[] }) => (
    <div data-testid={`pick-${kind}`} data-selected={selected}>
      {presets.map((p) => (
        <button key={p.id} type="button" data-testid={`${kind}:${p.id}`} onClick={() => onPick(p.id)}>
          {p.id}
        </button>
      ))}
      <button type="button" data-testid={`${kind}:hf`} onClick={() => onPick(kind === "model" ? "unsloth/orpheus-3b-0.1-ft" : "SEACrowd/indspeech_news_tts")}>
        hf
      </button>
    </div>
  ),
}));
vi.mock("@/modules/datasets/components/add-dataset-dialog", () => ({
  AddDatasetDialog: ({ open, defaultKind }: { open: boolean; defaultKind: string }) => (open ? <div data-testid="add-dialog" data-kind={defaultKind} /> : null),
}));

import { FinetuneForm } from "@/modules/finetune/components/finetune-form";

const options = {
  models: [],
  datasets: [{ id: "indspeech-tts-150", name: "indspeech-tts-150", sizeMb: 20, downloaded: true }],
};

function setup() {
  const onSubmit = vi.fn(async () => true);
  render(
    <FinetuneForm
      options={options as never}
      loading={false}
      submitting={false}
      error={null}
      onSubmit={onSubmit}
      onDeleteDataset={async () => {}}
      onDatasetAdded={async () => {}}
    />
  );
  return onSubmit;
}

const chooseTts = () => fireEvent.click(screen.getByRole("button", { name: /Indonesian voice \(MMS-VITS\)/ }));

describe("FinetuneForm text-to-speech", () => {
  it("the TTS tile promises an Indonesian voice from 80-150 clips", () => {
    setup();
    expect(screen.getByRole("button", { name: /Needs 80–150 clips of one speaker/ })).toBeInTheDocument();
  });

  it("choosing it selects the MMS base, 200 epochs and lr 2e-5, and states the licence", () => {
    const onSubmit = setup();
    chooseTts();
    expect(screen.getByTestId("pick-model").getAttribute("data-selected")).toBe("facebook/mms-tts-ind");
    expect(screen.getByDisplayValue("200")).toBeInTheDocument();
    expect(screen.getByText(/CC-BY-NC 4\.0/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("dataset:indspeech-tts-150"));
    fireEvent.click(screen.getByRole("button", { name: "Start voice training" }));
    expect(onSubmit).toHaveBeenCalledOnce();
    const body = (onSubmit.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(body).toMatchObject({ method: "tts", baseModel: "facebook/mms-tts-ind", epochs: 200, learningRate: 0.00002, dataset: "indspeech-tts-150" });
    // No Orpheus columns and no speaker keys for a local dataset.
    expect(body).not.toHaveProperty("textColumn");
    expect(body).not.toHaveProperty("speakerColumn");
  });

  it("hides the LoRA fields for the voice trainer and offers a speech dataset upload", () => {
    setup();
    chooseTts();
    fireEvent.click(screen.getByRole("button", { name: /Advanced/ }));
    expect(screen.queryByText("LoRA rank (r)")).toBeNull();
    expect(screen.queryByText("Max context length")).toBeNull();
    expect(screen.getByText("Learning rate")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add dataset" }));
    expect(screen.getByTestId("add-dialog").getAttribute("data-kind")).toBe("speech");
  });

  it("a Hugging Face dataset shows the speaker fields and sends them", () => {
    const onSubmit = setup();
    chooseTts();
    fireEvent.click(screen.getByTestId("dataset:indspeech-tts-150"));
    expect(screen.queryByLabelText("Speaker column")).toBeNull();
    fireEvent.click(screen.getByTestId("dataset:hf"));
    fireEvent.change(screen.getByLabelText("Speaker column"), { target: { value: "speaker_id" } });
    fireEvent.change(screen.getByLabelText("Speaker to keep"), { target: { value: "SPK00_F" } });
    fireEvent.click(screen.getByRole("button", { name: "Start voice training" }));
    const body = (onSubmit.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(body).toMatchObject({ dataset: "SEACrowd/indspeech_news_tts", audioColumn: "audio", textColumn: "text", speakerColumn: "speaker_id", speakerValue: "SPK00_F" });
  });

  it("an Orpheus base keeps the old behaviour", () => {
    const onSubmit = setup();
    chooseTts();
    fireEvent.click(screen.getByTestId("model:unsloth/orpheus-3b-0.1-ft"));
    expect(screen.getByDisplayValue("1")).toBeInTheDocument();
    expect(screen.getByText(/The base model is 3B/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("dataset:indspeech-tts-150"));
    fireEvent.click(screen.getByRole("button", { name: "Start fine-tune" }));
    const body = (onSubmit.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(body).toMatchObject({ method: "tts", baseModel: "unsloth/orpheus-3b-0.1-ft", epochs: 1, textColumn: "text_to_synthesize" });
  });
});
