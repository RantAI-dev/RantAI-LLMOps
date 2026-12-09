import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EdgeTab } from "@/modules/serve/components/edge-tab";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const GIB = 1024 ** 3;
const NOW = Date.now();

const record = (id: string, quant: string, decode: number, extra: Record<string, unknown> = {}) => ({
  id,
  status: "done",
  updatedAt: NOW,
  createdAt: NOW - Number(id.slice(1)) * 1000,
  machine: { kind: "box" },
  model: { label: "Qwen/Qwen2.5-0.5B-Instruct-GGUF", source: "hf", hfRepo: "Qwen/Qwen2.5-0.5B-Instruct-GGUF", file: `q-${quant}.gguf`, quant, fileBytes: quant === "Q4_K_M" ? 0.4 * GIB : 0.65 * GIB },
  result: { prefillTokS: 800, decodeTokS: decode, ttftMsApprox: 640, peakRamBytes: 0.9 * GIB, simdTier: "neon-i8mm", threads: 4, promptTokens: 512, tokens: 128 },
  ...extra,
});

const MACHINE = {
  id: "m1",
  name: "Pi lab",
  url: "http://192.168.1.20:8201",
  notes: "shelf 2",
  hasToken: true,
  createdAt: NOW - 5000,
  lastProbe: { at: NOW, ok: true, latencyMs: 12, models: ["qwen3-1.7b"] },
  lastSeenAt: NOW,
};

type Routes = Record<string, (init?: RequestInit) => unknown>;
let routes: Routes;
let calls: Array<{ url: string; method: string; body?: unknown }>;

beforeEach(() => {
  calls = [];
  routes = {
    "/api/edge/benchmarks": () => ({ benchmarks: [] }),
    "/api/edge/machines": () => ({ machines: [] }),
    "/api/serve/peregrine/bench": () => ({ configured: true, status: { phase: "idle", message: null, error: null, startedAt: null, finishedAt: null, target: null, result: null }, savedId: null }),
    "/api/serve/peregrine": () => ({ configured: true, status: { phase: "idle", current: { file: "qwen3-1.7b-Q4_K_M.gguf", alias: "qwen3-1.7b", threads: 6, ctx: 8192, slots: 4, image: "ghcr.io/rantai-dev/peregrine:0.4.2" } } }),
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const path = url.split("?")[0];
      calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const handler = routes[path] ?? routes[Object.keys(routes).find((k) => k.endsWith("*") && path.startsWith(k.slice(0, -1))) ?? ""];
      if (!handler) return Response.json({}, { status: 404 });
      const out = handler(init) as { __status?: number } & Record<string, unknown>;
      return Response.json(out, { status: out.__status ?? 200 });
    })
  );
});
afterEach(() => vi.unstubAllGlobals());

const capacity = {
  memory: { totalBytes: 128 * GIB, availableBytes: 60 * GIB, usedBytes: 0, reservedBufferBytes: 8 * GIB, allocatableBytes: 52 * GIB, enginesMemoryBytes: 0, otherHostMemoryBytes: 0 },
  guardrails: { minFreeMemoryGiB: 8, maxPeregrineCpus: 8, minFreeDiskGiB: 20 },
  engines: [{ id: "peregrine", running: true }],
} as never;

describe("EdgeTab", () => {
  it("shows both empty states without errors when there is nothing yet", async () => {
    render(<EdgeTab capacity={null} />);
    expect(await screen.findByText("No benchmarks yet")).toBeInTheDocument();
    expect(await screen.findByText("No machines yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Run benchmark/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: /Add machine/ })).toBeEnabled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("groups the quants of one model, marks the fastest, shows the accuracy delta, and lists the machine with its status", async () => {
    routes["/api/edge/benchmarks"] = () => ({
      benchmarks: [
        record("r1", "Q8_0", 8.4),
        record("r2", "Q4_K_M", 14.25, { accuracy: { kind: "classification", dataset: "4 rows · 0a0b0c0d", cpuRunId: "a", refRunId: "b", cpuScore: 0.8, refScore: 0.9, metric: "Accuracy" } }),
        record("r3", "Q4_K_M", 3.1, { machine: { kind: "edge", machineId: "m1", name: "Pi lab" } }),
      ],
    });
    routes["/api/edge/machines"] = () => ({ machines: [MACHINE] });
    routes["/api/edge/machines/m1/probe"] = () => ({ machine: MACHINE });
    render(<EdgeTab capacity={null} />);

    const table = await screen.findByRole("table");
    expect(within(table).getByText("Qwen/Qwen2.5-0.5B-Instruct-GGUF")).toBeInTheDocument(); // one group header
    const rows = within(table).getAllByRole("row").filter((r) => within(r).queryAllByRole("cell").length > 0);
    expect(rows).toHaveLength(3);
    // Q4_K_M before Q8_0 on this box, then the Pi
    expect(within(rows[0]).getByText("Q4_K_M")).toBeInTheDocument();
    expect(within(rows[0]).getByText("14.3")).toBeInTheDocument();
    expect(within(rows[0]).getByText("fastest")).toBeInTheDocument();
    expect(within(rows[0]).getByText(/80\.0% vs 90\.0%/)).toBeInTheDocument();
    expect(within(rows[0]).getByText(/−10\.0 pts/)).toBeInTheDocument();
    expect(within(rows[1]).getByText("Q8_0")).toBeInTheDocument();
    expect(within(rows[1]).getByRole("button", { name: "Link accuracy" })).toBeInTheDocument();
    expect(within(rows[2]).getByText("Pi lab")).toBeInTheDocument();
    expect(within(rows[0]).getByText("This box")).toBeInTheDocument();
    // the footer notes the accuracy meaning; sizes and RAM are formatted
    expect(within(table).getAllByText("922 MiB").length).toBeGreaterThan(0);
    expect(within(table).getByText("RAM needed (est.)")).toBeInTheDocument();
    expect(within(table).getAllByText("(measured, legacy)").length).toBeGreaterThan(0); // stored before the estimate existed

    const card = await screen.findByRole("article", { name: "Pi lab" });
    expect(await within(card).findByText("Online")).toBeInTheDocument();
    expect(within(card).getByText("qwen3-1.7b")).toBeInTheDocument();
    expect(within(card).getByText("12 ms")).toBeInTheDocument();
    expect(within(card).getByText("http://192.168.1.20:8201")).toBeInTheDocument();
    // probed once when the tab opened, and never sends the token anywhere in the UI
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith("/probe")).length).toBe(1));
    expect(document.body.textContent).not.toMatch(/tok_/);
  });

  it("shows an offline machine with the reason", async () => {
    const offline = { ...MACHINE, lastProbe: { at: NOW, ok: false, latencyMs: null, models: [], error: "Could not connect (is Peregrine running and the port open?)." } };
    routes["/api/edge/machines"] = () => ({ machines: [offline] });
    routes["/api/edge/machines/m1/probe"] = () => ({ machine: offline });
    render(<EdgeTab capacity={null} />);
    const card = await screen.findByRole("article", { name: "Pi lab" });
    expect(await within(card).findByText("Offline")).toBeInTheDocument();
    expect(within(card).getByText(/Could not connect/)).toBeInTheDocument();
  });

  it("shows the progress of a running benchmark and a failed one's error", async () => {
    routes["/api/serve/peregrine/bench"] = () => ({
      configured: true,
      savedId: null,
      status: { phase: "running", message: "Benchmarking q.gguf on 4 CPU threads…", error: null, startedAt: "x", finishedAt: null, target: { file: "q.gguf" }, result: null },
    });
    const { unmount } = render(<EdgeTab capacity={null} />);
    expect(await screen.findByRole("status")).toHaveTextContent(/Benchmarking.*q\.gguf/);
    expect(screen.getByRole("button", { name: /Run benchmark/ })).toBeDisabled();
    unmount();

    routes["/api/serve/peregrine/bench"] = () => ({
      configured: true,
      savedId: null,
      status: { phase: "failed", message: null, error: "peregrine bench failed (exit 1): unsupported architecture", startedAt: "x", finishedAt: "2026-12-09T08:00:00Z", target: null, result: null },
    });
    render(<EdgeTab capacity={null} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/unsupported architecture/);
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("explains that running needs the deployer when it is not configured, but still lets a result be pasted", async () => {
    routes["/api/serve/peregrine/bench"] = () => ({ configured: false, status: null, savedId: null });
    render(<EdgeTab capacity={null} />);
    expect(await screen.findByText(/needs rantai-deployer/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Run benchmark/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Paste result/ })).toBeEnabled();
  });

  it("runs a benchmark of the currently served model with the chosen size and warns that Peregrine is serving", async () => {
    routes["/api/serve/peregrine/bench"] = (init) =>
      init?.method === "POST"
        ? { __status: 202, phase: "running", message: "Preparing…", error: null, startedAt: "x", finishedAt: null, target: { file: "qwen3-1.7b-Q4_K_M.gguf" }, result: null }
        : { configured: true, savedId: null, status: { phase: "idle", target: null, result: null } };
    render(<EdgeTab capacity={capacity} />);
    await userEvent.click(await screen.findByRole("button", { name: /Run benchmark/ }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("tab", { name: "Currently served" }));
    expect(within(dialog).getByText("qwen3-1.7b")).toBeInTheDocument();
    expect(within(dialog).getByText(/results are lower while it handles traffic/)).toBeInTheDocument();
    const prompt = within(dialog).getByLabelText("Prompt tokens");
    await userEvent.clear(prompt);
    await userEvent.type(prompt, "256");
    await userEvent.click(within(dialog).getByRole("button", { name: "Run benchmark" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url === "/api/serve/peregrine/bench")).toBe(true));
    const post = calls.find((c) => c.method === "POST" && c.url === "/api/serve/peregrine/bench")!;
    expect(post.body).toEqual({ source: "served", threads: 6, promptTokens: 256, tokens: 128 });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByRole("status")).toHaveTextContent(/qwen3-1\.7b-Q4_K_M\.gguf/);
  });

  it("shows why a benchmark was refused", async () => {
    routes["/api/serve/peregrine/bench"] = (init) =>
      init?.method === "POST" ? { __status: 409, error: "Another engine operation (deploy:peregrine:x) is already in progress." } : { configured: true, savedId: null, status: { phase: "idle", target: null, result: null } };
    render(<EdgeTab capacity={null} />);
    await userEvent.click(await screen.findByRole("button", { name: /Run benchmark/ }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("tab", { name: "Currently served" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Run benchmark" }));
    expect(await within(dialog).findByText(/already in progress/)).toBeInTheDocument();
  });

  it("pastes a result from another machine", async () => {
    routes["/api/edge/machines"] = () => ({ machines: [MACHINE] });
    routes["/api/edge/machines/m1/probe"] = () => ({ machine: MACHINE });
    routes["/api/edge/benchmarks"] = (init) => (init?.method === "POST" ? { __status: 201, benchmark: {} } : { benchmarks: [] });
    render(<EdgeTab capacity={null} />);
    await userEvent.click(await screen.findByRole("button", { name: /Paste result/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Save result" })).toBeDisabled();
    await userEvent.selectOptions(within(dialog).getByLabelText("Measured on"), "m1");
    await userEvent.click(within(dialog).getByLabelText("Output of peregrine bench --json"));
    await userEvent.paste('{"prefill_tok_s": 120.5, "decode_tok_s": 9.7}');
    await userEvent.click(within(dialog).getByRole("button", { name: "Save result" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url === "/api/edge/benchmarks")).toBe(true));
    expect(calls.find((c) => c.method === "POST" && c.url === "/api/edge/benchmarks")!.body).toEqual({ json: '{"prefill_tok_s": 120.5, "decode_tok_s": 9.7}', machineId: "m1" });
  });

  it("adds a machine and shows a refusal from the server", async () => {
    routes["/api/edge/machines"] = (init) => (init?.method === "POST" ? { __status: 400, error: "That address is this server or an internal service, not another machine." } : { machines: [] });
    render(<EdgeTab capacity={null} />);
    await userEvent.click(await screen.findByRole("button", { name: /Add machine/ }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText("Name"), "Laptop");
    await userEvent.type(within(dialog).getByLabelText("Address of Peregrine"), "http://localhost:8201");
    await userEvent.type(within(dialog).getByLabelText(/Access token/), "tok_secret_1");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add machine" }));
    expect(await within(dialog).findByText(/not another machine/)).toBeInTheDocument();
    const post = calls.find((c) => c.method === "POST" && c.url === "/api/edge/machines")!;
    expect(post.body).toEqual({ name: "Laptop", url: "http://localhost:8201", notes: "", token: "tok_secret_1" });
  });

  it("builds the install commands for a Hugging Face model, as a program or as Docker", async () => {
    routes["/api/edge/machines"] = () => ({ machines: [MACHINE] });
    routes["/api/edge/machines/m1/probe"] = () => ({ machine: MACHINE });
    routes["/api/hub/model"] = () => ({ id: "unsloth/Qwen3-1.7B-GGUF", quants: [{ file: "Qwen3-1.7B-Q4_K_M.gguf", quant: "Q4_K_M", sizeBytes: 1.1 * GIB }, { file: "Qwen3-1.7B-Q8_0.gguf", quant: "Q8_0", sizeBytes: 1.8 * GIB }] });
    render(<EdgeTab capacity={null} />);
    const card = await screen.findByRole("article", { name: "Pi lab" });
    await userEvent.click(within(card).getByRole("button", { name: /Install command/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Pick a model to see the commands.")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: /unsloth\/Qwen3-1\.7B-GGUF/ }));

    const install = await within(dialog).findByText(/install\.sh/);
    expect(install.textContent).toContain("curl -fsSL https://peregrine.rantai.dev/install.sh | sh -s -- --version v0.4.2");
    expect(install.textContent).toContain("peregrine serve -m hf:unsloth/Qwen3-1.7B-GGUF/Qwen3-1.7B-Q4_K_M.gguf --host 0.0.0.0 --port 8201 -t 4 --background");
    expect(within(dialog).getByText("curl http://192.168.1.20:8201/health")).toBeInTheDocument();
    expect(within(dialog).getByText(/Peregrine has no authentication/)).toBeInTheDocument();
    expect(within(dialog).getByText(/^peregrine bench -m hf:unsloth/)).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole("radio", { name: "Docker" }));
    const docker = await within(dialog).findByText(/docker run -d --name peregrine/);
    expect(docker.textContent).toContain("ghcr.io/rantai-dev/peregrine:0.4.2");
    expect(docker.textContent).toContain("-m hf:unsloth/Qwen3-1.7B-GGUF/Qwen3-1.7B-Q4_K_M.gguf --host 0.0.0.0 --port 8201 -t 4");
  });

  it("makes a signed link for a fine-tune export and puts it in the commands", async () => {
    routes["/api/edge/machines"] = () => ({ machines: [MACHINE] });
    routes["/api/edge/machines/m1/probe"] = () => ({ machine: MACHINE });
    routes["/api/finetune/jobs"] = () => ({ jobs: [{ id: "ab12cd34-1", name: "ask", status: "COMPLETE" }, { id: "zz", name: "running one", status: "RUNNING" }, { id: "t", name: "voice", status: "COMPLETE", kind: "tts" }] });
    routes["/api/edge/artifacts/sign"] = () => ({ url: "https://llmops.example/api/edge/artifacts/download?tag=rantai-ask-ab12cd34&quant=q4_k_m&exp=1&sig=abc", expiresAt: Date.now() + 3600_000 });
    render(<EdgeTab capacity={null} />);
    const card = await screen.findByRole("article", { name: "Pi lab" });
    await userEvent.click(within(card).getByRole("button", { name: /Install command/ }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("radio", { name: "Fine-tune export" }));
    const select = await within(dialog).findByLabelText("Fine-tune");
    expect(within(select).queryByText("running one")).toBeNull(); // only finished text fine-tunes
    expect(within(select).queryByText("voice")).toBeNull();
    await userEvent.selectOptions(select, "ab12cd34-1");
    expect(within(dialog).getByText("Create the download link to see the commands.")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Create download link" }));
    const cmds = await within(dialog).findByText(/curl -fL -o model\.gguf/);
    expect(cmds.textContent).toContain("'https://llmops.example/api/edge/artifacts/download?tag=rantai-ask-ab12cd34&quant=q4_k_m&exp=1&sig=abc'");
    expect(cmds.textContent).toContain("peregrine serve -m ./model.gguf --host 0.0.0.0 --port 8201 -t 4 --background");
    expect(calls.find((c) => c.url === "/api/edge/artifacts/sign")!.body).toEqual({ fineTuneJobId: "ab12cd34-1", quant: "q4_k_m" });
    expect(within(dialog).getByText(/one hour/)).toBeInTheDocument();
  });

  it("links an Peregrine eval run and a reference run to a benchmark", async () => {
    routes["/api/edge/benchmarks"] = () => ({ benchmarks: [record("r1", "Q4_K_M", 14)] });
    routes["/api/evals/classification"] = () => ({
      runs: [
        { id: "c1", model: "qwen3-1.7b", engine: "peregrine", status: "done", createdAt: NOW, report: { accuracy: 0.8 } },
        { id: "g1", model: "qwen3-1.7b", engine: "vllm", status: "done", createdAt: NOW, report: { accuracy: 0.9 } },
        { id: "x1", model: "other", engine: "vllm", status: "running", createdAt: NOW },
      ],
    });
    routes["/api/edge/benchmarks/r1/accuracy"] = () => ({ benchmark: {} });
    render(<EdgeTab capacity={null} />);
    await userEvent.click(await screen.findByRole("button", { name: "Link accuracy" }));
    const dialog = await screen.findByRole("dialog");
    const cpu = await within(dialog).findByLabelText(/CPU run/);
    expect(within(cpu).getAllByRole("option")).toHaveLength(2); // the placeholder + the one Peregrine run
    await userEvent.selectOptions(cpu, "c1");
    await userEvent.selectOptions(within(dialog).getByLabelText(/Reference run/), "g1");
    await userEvent.click(within(dialog).getByRole("button", { name: "Link runs" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    expect(calls.find((c) => c.method === "PUT")!.body).toEqual({ kind: "classification", cpuRunId: "c1", refRunId: "g1" });
  });
});
