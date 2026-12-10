import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildAsrReport, type AsrCase } from "@/lib/asr-eval";
import type { AsrEvalSet } from "@/lib/asr-eval-set-store";
import type { AsrEvalRun } from "@/lib/asr-eval-store";
import { scoreUtterance } from "@/lib/speech-metrics";
import { AsrEval } from "@/modules/evals/components/asr-eval";

vi.mock("@/modules/playground/hooks/use-speech-engines", () => ({
  useSpeechEngines: () => ({
    loading: false,
    error: null,
    reload: () => {},
    engines: {
      asr: { configured: true, available: true, models: [{ id: "whisper-small" }, { id: "whisper-small-id" }] },
      tts: { configured: false, available: false, models: [] },
    },
  }),
}));

const SET: AsrEvalSet = { id: "fleurs-id-test", name: "fleurs id test", language: "id", rows: 4, audioSeconds: 40, source: "upload", createdAt: 1 };

const mkCase = (id: number, pred: string, over: Partial<AsrCase> = {}): AsrCase => ({
  id,
  audio: `audio/${String(id).padStart(4, "0")}.wav`,
  gold: "saya pergi ke pasar kemarin sore",
  pred,
  audioSeconds: 10,
  latencyMs: 500,
  ...scoreUtterance("saya pergi ke pasar kemarin sore", pred),
  ...over,
});

const mkRun = (id: string, model: string, cases: AsrCase[]): AsrEvalRun => ({
  id,
  setId: SET.id,
  setName: SET.name,
  model,
  language: "id",
  status: "done",
  startedAt: Date.now(),
  updatedAt: Date.now(),
  progress: { completed: cases.length, total: cases.length, errors: cases.filter((c) => c.error).length },
  report: buildAsrReport(cases),
  cases,
});

const GOOD = "saya pergi ke pasar kemarin sore";
const runA = mkRun("run-a", "whisper-small", [mkCase(0, "saya pergi ke pasar"), mkCase(1, "saya pergi pasar kemarin"), mkCase(2, GOOD), mkCase(3, "apa", {})]);
const runB = mkRun("run-b", "whisper-small-id", [mkCase(0, GOOD), mkCase(1, GOOD), mkCase(2, GOOD), mkCase(3, GOOD)]);

let posts: Array<Record<string, unknown>>;

beforeEach(() => {
  posts = [];
  const runs: Record<string, AsrEvalRun> = { "run-a": runA, "run-b": runB };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/evals/asr" && init?.method === "POST") {
        posts.push(JSON.parse(String(init.body)));
        return Response.json({ runId: "run-b" });
      }
      if (url === "/api/evals/asr") {
        const { cases: _c, ...a } = runA;
        void _c;
        return Response.json({ runs: [a], sets: [SET] });
      }
      const m = /^\/api\/evals\/asr\/([\w-]+)$/.exec(url);
      if (m) return Response.json({ run: runs[m[1]!] });
      return Response.json({});
    })
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("AsrEval", () => {
  it("renders the run history with WER and CER", async () => {
    render(<AsrEval />);
    const history = (await screen.findByText("Run history")).closest("div")!;
    const table = within(history.parentElement ?? history).getByRole("table");
    for (const h of ["WER", "CER", "Errors", "Speed"]) expect(within(table).getByRole("columnheader", { name: h })).toBeInTheDocument();
    const row = within(table).getAllByRole("row")[1]!;
    expect(within(row).getByText("whisper-small")).toBeInTheDocument();
    expect(within(row).getByText(/^\d+(\.\d+)?%$/, { selector: "td:nth-child(5)" })).toBeInTheDocument();
  });

  it("starts a run with the served model and the chosen test set", async () => {
    const user = userEvent.setup();
    render(<AsrEval />);
    await waitFor(() => expect(screen.getByRole("option", { name: /fleurs id test · 4 clips/ })).toBeInTheDocument());
    await user.selectOptions(screen.getByLabelText("Model (served)"), "whisper-small-id");
    await user.click(screen.getByRole("button", { name: "Run eval" }));
    await waitFor(() => expect(posts).toEqual([{ model: "whisper-small-id", setId: "fleurs-id-test" }]));
    expect(await screen.findByText("Word error rate (WER)")).toBeInTheDocument();
  });

  it("compare shows the verdict in words", async () => {
    const user = userEvent.setup();
    render(<AsrEval />);
    await waitFor(() => expect(screen.getByRole("option", { name: /fleurs id test · 4 clips/ })).toBeInTheDocument());
    await user.selectOptions(screen.getByLabelText("Model (served)"), "whisper-small-id");
    await user.click(screen.getByRole("button", { name: "Run eval" }));
    const select = await screen.findByLabelText(/Compare with another run/);
    await user.selectOptions(select, "run-a");
    expect(await screen.findByText(/95% interval/)).toBeInTheDocument();
    expect(screen.getByText(/better, beyond the measurement error|no clear difference/)).toBeInTheDocument();
    expect(screen.getByText(/clips scored in both runs/)).toBeInTheDocument();
  });

  it("opens a past run and lists the worst clips first, each with an audio player", async () => {
    const user = userEvent.setup();
    render(<AsrEval />);
    const history = (await screen.findByText("Run history")).parentElement!;
    const row = within(history).getAllByRole("row")[1]!;
    await user.click(within(row).getAllByRole("button")[0]!);
    expect(await screen.findByText("Word error rate (WER)")).toBeInTheDocument();
    const players = await screen.findAllByLabelText(/^Clip audio\//);
    expect(players).toHaveLength(4);
    // Clip 3 ("apa") is the worst, clip 2 is perfect and comes last.
    expect(players[0]!.getAttribute("src")).toContain("path=audio%2F0003.wav");
    expect(players[3]!.getAttribute("src")).toContain("path=audio%2F0002.wav");
    expect(players[0]!.getAttribute("src")).toContain("/api/evals/asr/sets/fleurs-id-test/audio");
  });

  it("shows median and p90 next to the mean, and compares the medians", async () => {
    const user = userEvent.setup();
    render(<AsrEval />);
    await waitFor(() => expect(screen.getByRole("option", { name: /fleurs id test · 4 clips/ })).toBeInTheDocument());
    await user.selectOptions(screen.getByLabelText("Model (served)"), "whisper-small-id");
    await user.click(screen.getByRole("button", { name: "Run eval" }));
    expect(await screen.findByText(/median 0\.50 s · p90 0\.50 s/)).toBeInTheDocument();
    await user.selectOptions(await screen.findByLabelText(/Compare with another run/), "run-a");
    expect(await screen.findByText("Time per clip")).toBeInTheDocument();
    expect(screen.getAllByText(/median 0\.50 s · mean 0\.50 s/)).toHaveLength(2);
    expect(screen.getByText("1.00x the median of A")).toBeInTheDocument();
  });

  it("an old report without median still renders", async () => {
    const user = userEvent.setup();
    const strip = (r: AsrEvalRun): AsrEvalRun => {
      const { medianLatencyMs: _m, p90LatencyMs: _p, maxLatencyMs: _x, ...rest } = r.report!;
      void _m; void _p; void _x;
      return { ...r, report: rest };
    };
    const old = strip(runB);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url === "/api/evals/asr" && init?.method === "POST") return Response.json({ runId: "run-b" });
        if (url === "/api/evals/asr") {
          const { cases: _c, ...a } = strip(runA);
          void _c;
          return Response.json({ runs: [a], sets: [SET] });
        }
        const m = /^\/api\/evals\/asr\/([\w-]+)$/.exec(url);
        if (m) return Response.json({ run: m[1] === "run-a" ? strip(runA) : old });
        return Response.json({});
      })
    );
    render(<AsrEval />);
    await waitFor(() => expect(screen.getByRole("option", { name: /fleurs id test · 4 clips/ })).toBeInTheDocument());
    await user.selectOptions(screen.getByLabelText("Model (served)"), "whisper-small-id");
    await user.click(screen.getByRole("button", { name: "Run eval" }));
    expect(await screen.findByText(/0\.5 s per clip/)).toBeInTheDocument();
    expect(screen.queryByText(/median/)).toBeNull();
    await user.selectOptions(await screen.findByLabelText(/Compare with another run/), "run-a");
    expect(await screen.findByText("Time per clip")).toBeInTheDocument();
    expect(screen.getAllByText("mean 0.50 s")).toHaveLength(2);
  });
});
