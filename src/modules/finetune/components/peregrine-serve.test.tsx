import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { _resetPeregrineStatusCacheForTest, PeregrineServe } from "@/modules/finetune/components/peregrine-serve";

const JOB = "f7c2ce1d-1234-4abc-9def-0123456789ab";
const MINE = "rantai-ask-f7c2ce1d";

function status(over: Record<string, unknown> = {}, alias = "qwen3-1.7b") {
  return {
    phase: "idle",
    message: null,
    error: null,
    startedAt: null,
    finishedAt: null,
    target: null,
    current: { file: "x.gguf", alias, threads: 6, ctx: 8192, slots: 4, image: "ghcr.io/rantai-dev/peregrine:0.4.2" },
    ...over,
  };
}

let reply: unknown;
let posts: number;

beforeEach(() => {
  _resetPeregrineStatusCacheForTest();
  posts = 0;
  reply = { configured: true, status: status() };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        posts++;
        return Response.json(status({ phase: "fetching", message: "Copying…", target: { source: "finetune", fineTuneTag: MINE } }), { status: 202 });
      }
      return Response.json(reply);
    })
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("PeregrineServe", () => {
  it("asks first and names the model it replaces", async () => {
    render(<PeregrineServe jobId={JOB} baseModel="unsloth/Qwen2.5-0.5B-Instruct" />);
    await userEvent.click(await screen.findByRole("button", { name: /Run on CPU/ }));
    expect(screen.getByText(/runs one model at a time/)).toBeInTheDocument();
    expect(screen.getByText("qwen3-1.7b")).toBeInTheDocument();
    expect(screen.getByText(/File ~300 MB/)).toBeInTheDocument();
    expect(posts).toBe(0);
    await userEvent.click(screen.getByRole("button", { name: "Replace and run" }));
    await waitFor(() => expect(posts).toBe(1));
    expect(await screen.findByRole("status")).toHaveTextContent("Copying…");
  });

  it("shows a switch to this fine-tune that is already running (after leaving and coming back)", async () => {
    reply = { configured: true, status: status({ phase: "recreating", message: "Starting Peregrine…", target: { source: "finetune", fineTuneTag: MINE } }) };
    render(<PeregrineServe jobId={JOB} />);
    expect(await screen.findByRole("status")).toHaveTextContent("Starting Peregrine…");
    expect(screen.queryByRole("button", { name: /Run on CPU/ })).toBeNull();
  });

  it("says when this fine-tune is the one Peregrine runs", async () => {
    reply = { configured: true, status: status({}, MINE) };
    render(<PeregrineServe jobId={JOB} />);
    expect(await screen.findByText("Running on CPU")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Chat with it in Playground" })).toHaveAttribute(
      "href",
      `/playground?engine=peregrine&model=${MINE}`
    );
  });

  it("waits while Peregrine switches to another model", async () => {
    reply = { configured: true, status: status({ phase: "fetching", target: { source: "hf", fineTuneTag: null } }) };
    render(<PeregrineServe jobId={JOB} />);
    expect(await screen.findByText(/switching to another model/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Run on CPU/ })).toBeDisabled();
  });

  it("is hidden when Peregrine is not configured", async () => {
    reply = { configured: false, status: null };
    const { container } = render(<PeregrineServe jobId={JOB} />);
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});
