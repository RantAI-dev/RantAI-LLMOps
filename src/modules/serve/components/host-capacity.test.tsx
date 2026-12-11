import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { GIB, type HostCapacity } from "@/lib/engine-deployer-types";
import { HostCapacityPanel } from "@/modules/serve/components/host-capacity";

function capacity(over: { speech?: HostCapacity["speech"]; speechMemoryBytes?: number } = {}): HostCapacity {
  return {
    ts: "x",
    memory: {
      totalBytes: 128 * GIB,
      availableBytes: 40 * GIB,
      usedBytes: 88 * GIB,
      reservedBufferBytes: 8 * GIB,
      allocatableBytes: 32 * GIB,
      enginesMemoryBytes: 5 * GIB + (over.speechMemoryBytes ?? 0),
      ...(over.speechMemoryBytes !== undefined ? { speechMemoryBytes: over.speechMemoryBytes } : {}),
      otherHostMemoryBytes: 80 * GIB,
    },
    cpu: { totalCores: 20, load1m: 0, load5m: 0, load15m: 0, allocatedEngineCores: 0, peregrineMaxCores: 8 },
    disk: { totalBytes: 900 * GIB, freeBytes: 500 * GIB, minFreeBytes: 20 * GIB, ok: true },
    guardrails: { minFreeMemoryGiB: 8, maxPeregrineCpus: 8, minFreeDiskGiB: 20 },
    engines: [],
    ...(over.speech ? { speech: over.speech } : {}),
  };
}

const asr = {
  id: "asr" as const,
  label: "Speech recognition" as const,
  containerName: "rantai-asr",
  exists: true,
  running: true,
  state: "running",
  image: "vllm/vllm-openai:cu130-nightly",
  memoryBytes: 0.4 * GIB,
  reservedBytes: 7.4 * GIB,
  gpuUtil: 0.05,
  model: "openai/whisper-small",
  servedName: "whisper-small-id",
};
const props = { configured: true, reachable: true, error: null, loading: false, onRefresh: vi.fn() };

describe("HostCapacityPanel speech", () => {
  it("panel shows the speech share", () => {
    render(<HostCapacityPanel {...props} capacity={capacity({ speech: [asr], speechMemoryBytes: 7.4 * GIB })} />);
    const row = screen.getByTestId("speech-capacity");
    expect(row.textContent).toMatch(/Speech recognition/);
    expect(row.textContent).toMatch(/whisper-small-id/);
    expect(row.textContent).toMatch(/Running/);
    expect(row.textContent).toMatch(/7\.4 GiB.*counted/);
    expect(screen.getByText(/incl\. speech recognition 7\.4 GiB/)).toBeTruthy();
    expect(screen.getByRole("img").getAttribute("aria-label")).toMatch(/including 7\.4 GiB for speech recognition/);
  });

  it("says nothing about speech when the deployer is older or the container does not exist", () => {
    const { rerender } = render(<HostCapacityPanel {...props} capacity={capacity()} />);
    expect(screen.queryByTestId("speech-capacity")).toBeNull();
    expect(screen.queryByText(/speech recognition/i)).toBeNull();
    rerender(<HostCapacityPanel {...props} capacity={capacity({ speech: [{ ...asr, exists: false, running: false, state: "missing", memoryBytes: 0, reservedBytes: 0 }], speechMemoryBytes: 0 })} />);
    expect(screen.queryByTestId("speech-capacity")).toBeNull();
  });

  it("shows a stopped container without counting memory", () => {
    render(<HostCapacityPanel {...props} capacity={capacity({ speech: [{ ...asr, running: false, state: "exited", memoryBytes: 0 }], speechMemoryBytes: 0 })} />);
    expect(screen.getByTestId("speech-capacity").textContent).toMatch(/Stopped/);
    expect(screen.queryByText(/incl\. speech recognition/)).toBeNull();
  });

  it("shows recognition and text to speech side by side with their own share", () => {
    const tts = { ...asr, id: "tts" as const, label: "Text to speech" as const, containerName: "rantai-tts", memoryBytes: 0.9 * GIB, reservedBytes: 4 * GIB, gpuUtil: null, model: "facebook/mms-tts-ind", servedName: "mms-tts-ind" };
    render(<HostCapacityPanel {...props} capacity={capacity({ speech: [asr, tts], speechMemoryBytes: 11.4 * GIB })} />);
    const row = screen.getByTestId("speech-capacity");
    expect(row.textContent).toMatch(/Text to speech.*mms-tts-ind/);
    expect(row.textContent).toMatch(/4\.0 GiB.*counted/);
    expect(screen.getByText(/incl\. speech recognition 7\.4 GiB · text to speech 4\.0 GiB/)).toBeTruthy();
    expect(screen.getByRole("img").getAttribute("aria-label")).toMatch(/including 7\.4 GiB for speech recognition, 4\.0 GiB for text to speech/);
  });
});
