import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

const preview = vi.hoisted(() => ({ value: { state: "ready" as const, preview: { columns: [] as string[], rows: [] as Array<Record<string, string>>, speech: false } } }));
vi.mock("@/modules/datasets/hooks/use-dataset-preview", () => ({ useDatasetPreview: () => preview.value }));

import { DatasetDetailView } from "@/modules/datasets/components/dataset-detail-view";
import type { Dataset } from "@/modules/datasets/types";

const dataset = {
  id: "fleurs-id",
  name: "fleurs-id",
  description: "",
  datasetType: "SFT",
  source: "Upload",
  currentVersion: "v1",
  totalRows: 2,
  validRows: 2,
  invalidRows: 0,
  validationStatus: "Ready",
  usageCount: 0,
  lastUpdated: "2026-12-09T00:00:00Z",
  owner: "me",
  tags: [],
  accessLevel: "Private",
  notes: "",
  format: "JSONL",
  createdAt: "2026-12-09T00:00:00Z",
  huggingFaceSource: null,
} as unknown as Dataset;

async function openPreview() {
  render(<DatasetDetailView dataset={dataset} onBack={() => undefined} />);
  await userEvent.click(screen.getByRole("tab", { name: /preview/i }));
}

describe("DatasetDetailView preview", () => {
  it("renders an audio player for audio_data_url cells", async () => {
    const cell = JSON.stringify({ audio_data_url: "data:audio/wav;base64,UklGRg==", sampling_rate: 16000, path: "a.wav" });
    preview.value = { state: "ready", preview: { columns: ["audio", "sentence"], rows: [{ audio: cell, sentence: "halo dunia" }], speech: false } };
    await openPreview();
    const player = document.querySelector("audio");
    expect(player).not.toBeNull();
    expect(player!.getAttribute("src")).toBe("data:audio/wav;base64,UklGRg==");
    expect(player!.hasAttribute("controls")).toBe(true);
    expect(screen.getByText("halo dunia")).toBeInTheDocument();
  });

  it("plays the clips of a speech dataset through the audio route", async () => {
    preview.value = { state: "ready", preview: { columns: ["audio", "text"], rows: [{ audio: "audio/0001.wav", text: "saya pergi ke pasar" }], speech: true } };
    await openPreview();
    const player = document.querySelector("audio");
    expect(player!.getAttribute("src")).toBe("/api/datasets/speech/fleurs-id/audio?path=audio%2F0001.wav");
    expect(player!.getAttribute("preload")).toBe("none");
    expect(screen.getByText("saya pergi ke pasar")).toBeInTheDocument();
  });
});
