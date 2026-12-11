import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { scoreUtterance } from "@/lib/speech-metrics";
import { buildTtsReport, type TtsCase } from "@/lib/tts-eval";
import type { TtsEvalSet } from "@/lib/tts-eval-set-store";
import type { TtsEvalRun } from "@/lib/tts-eval-store";
import { TtsEval } from "@/modules/evals/components/tts-eval";

type Engines = {
  tts: { configured: boolean; available: boolean; models: { id: string }[] };
  asr: { configured: boolean; available: boolean; models: { id: string }[] };
};
const hoisted = vi.hoisted(() => ({ engines: null as unknown }));
vi.mock("@/modules/playground/hooks/use-speech-engines", () => ({
  useSpeechEngines: () => ({ loading: false, error: null, reload: () => {}, engines: hoisted.engines }),
}));

const READY: Engines = {
  tts: { configured: true, available: true, models: [{ id: "mms-tts-ind" }, { id: "mms-tts-ind-ft" }] },
  asr: { configured: true, available: true, models: [{ id: "whisper-small-id" }, { id: "whisper-small" }] },
};

const SET: TtsEvalSet = { id: "fleurs-id-tts", name: "fleurs id tts", language: "id", rows: 4, chars: 120, createdAt: 1 };
const TEXT = "saya pergi ke pasar kemarin sore";

const mkCase = (id: number, hyp: string, over: Partial<TtsCase> = {}): TtsCase => ({
  id,
  text: TEXT,
  hyp,
  ...scoreUtterance(TEXT, hyp),
  audioSeconds: 3,
  synthMs: 500,
  asrMs: 100,
  rms: 0.2,
  peak: 0.5,
  charsPerSecond: 10,
  flags: [],
  ...over,
});

const mkRun = (id: string, model: string, cases: TtsCase[], judgeModel = "whisper-small-id"): TtsEvalRun => ({
  id,
  setId: SET.id,
  setName: SET.name,
  model,
  judgeModel,
  language: "id",
  seed: 0,
  status: "done",
  startedAt: Date.now(),
  updatedAt: Date.now(),
  progress: { completed: cases.length, total: cases.length, errors: cases.filter((c) => c.error).length },
  report: buildTtsReport(cases),
  cases,
});

const runA = mkRun("run-a", "mms-tts-ind", [mkCase(0, "saya pergi ke pasar"), mkCase(1, "saya pergi pasar kemarin"), mkCase(2, TEXT), mkCase(3, "apa", { flags: ["silent"] })]);
const runB = mkRun("run-b", "mms-tts-ind-ft", [mkCase(0, TEXT), mkCase(1, TEXT), mkCase(2, TEXT), mkCase(3, TEXT)]);
const runOtherJudge = mkRun("run-c", "mms-tts-ind", [mkCase(0, TEXT), mkCase(1, TEXT), mkCase(2, TEXT), mkCase(3, TEXT)], "whisper-small");

let posts: Array<Record<string, unknown>>;
let patches: Array<{ url: string; body: Record<string, unknown> }>;
let listed: TtsEvalRun[];

beforeEach(() => {
  hoisted.engines = READY;
  posts = [];
  patches = [];
  listed = [runA];
  const runs: Record<string, TtsEvalRun> = { "run-a": runA, "run-b": runB, "run-c": runOtherJudge };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/evals/tts" && init?.method === "POST") {
        posts.push(JSON.parse(String(init.body)));
        return Response.json({ runId: "run-b" });
      }
      if (url === "/api/evals/tts") {
        return Response.json({ runs: listed.map(({ cases: _c, ...r }) => (void _c, r)), sets: [SET] });
      }
      const rate = /^\/api\/evals\/tts\/([\w-]+)\/cases\/(\d+)$/.exec(url);
      if (rate && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body)) as { rating: number | null };
        patches.push({ url, body });
        const cases = runs[rate[1]!]!.cases!.map((c) => (c.id === Number(rate[2]) ? { ...c, rating: body.rating ?? undefined } : c));
        return Response.json({ report: buildTtsReport(cases) });
      }
      const m = /^\/api\/evals\/tts\/([\w-]+)$/.exec(url);
      if (m) return Response.json({ run: runs[m[1]!] });
      return Response.json({});
    })
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("TtsEval", () => {
  it("history shows CER and the judge", async () => {
    render(<TtsEval />);
    const history = (await screen.findByText("Run history")).parentElement!;
    const table = within(history).getByRole("table");
    for (const h of ["Voice", "Judge", "CER", "WER", "Errors", "Speed"]) expect(within(table).getByRole("columnheader", { name: h })).toBeInTheDocument();
    const row = within(table).getAllByRole("row")[1]!;
    expect(within(row).getByText("mms-tts-ind")).toBeInTheDocument();
    expect(within(row).getByText("whisper-small-id")).toBeInTheDocument();
    // CER is the 6th column
    expect(within(row).getByText(/^\d+(\.\d+)?%$/, { selector: "td:nth-child(6)" })).toBeInTheDocument();
  });

  it("starts a run with the chosen voice, judge, text set and seed", async () => {
    const user = userEvent.setup();
    render(<TtsEval />);
    await waitFor(() => expect(screen.getByRole("option", { name: /fleurs id tts · 4 sentences/ })).toBeInTheDocument());
    await user.selectOptions(screen.getByLabelText("Voice (served)"), "mms-tts-ind-ft");
    await user.selectOptions(screen.getByLabelText("Judge (speech recognition, served)"), "whisper-small");
    await user.type(screen.getByLabelText("Seed (optional)"), "7");
    await user.click(screen.getByRole("button", { name: "Run eval" }));
    await waitFor(() => expect(posts).toEqual([{ model: "mms-tts-ind-ft", setId: "fleurs-id-tts", judgeModel: "whisper-small", seed: 7 }]));
    expect(await screen.findByText("Character error rate (CER)")).toBeInTheDocument();
    expect(screen.getByText(/does not measure how natural the voice sounds/)).toBeInTheDocument();
  });

  it("compare shows the verdict in words, and only offers runs with the same judge", async () => {
    const user = userEvent.setup();
    listed = [runA, runOtherJudge];
    render(<TtsEval />);
    await waitFor(() => expect(screen.getByRole("option", { name: /fleurs id tts · 4 sentences/ })).toBeInTheDocument());
    await user.selectOptions(screen.getByLabelText("Voice (served)"), "mms-tts-ind-ft");
    await user.click(screen.getByRole("button", { name: "Run eval" }));
    const select = await screen.findByLabelText(/Compare with another run/);
    // the run judged by a different model is not offered
    expect(within(select).getAllByRole("option")).toHaveLength(2);
    await user.selectOptions(select, "run-a");
    expect(await screen.findByText(/95% interval/)).toBeInTheDocument();
    expect(screen.getByText(/better, beyond the measurement error|no clear difference/)).toBeInTheDocument();
    expect(screen.getByText(/sentences scored in both runs/)).toBeInTheDocument();
    expect(screen.getByText(/Both were judged by whisper-small-id/)).toBeInTheDocument();
  });

  it("opens a past run: worst first, a player and a rating for each sentence, and a rating is saved", async () => {
    const user = userEvent.setup();
    render(<TtsEval />);
    const history = (await screen.findByText("Run history")).parentElement!;
    const row = within(history).getAllByRole("row")[1]!;
    await user.click(within(row).getAllByRole("button")[0]!);
    expect(await screen.findByText("Character error rate (CER)")).toBeInTheDocument();
    const players = await screen.findAllByLabelText(/^Speech for sentence/);
    expect(players).toHaveLength(4);
    // sentence 4 ("apa") is the worst, sentence 3 is perfect and comes last
    expect(players[0]!.getAttribute("src")).toBe("/api/evals/tts/run-a/audio?n=3");
    expect(players[3]!.getAttribute("src")).toBe("/api/evals/tts/run-a/audio?n=2");
    expect(screen.getByText("silent")).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Rate sentence 4"), "2");
    await waitFor(() => expect(patches).toEqual([{ url: "/api/evals/tts/run-a/cases/3", body: { rating: 2 } }]));
    expect(await screen.findByText("Your ratings (1 to 5)")).toBeInTheDocument();
    expect(screen.getByText(/mean of 1 rated sentence/)).toBeInTheDocument();
  });

  it("not configured says so and links to Deploy, with no run button enabled", async () => {
    hoisted.engines = { tts: { configured: false, available: false, models: [] }, asr: { configured: true, available: true, models: [{ id: "whisper-small-id" }] } } satisfies Engines;
    render(<TtsEval />);
    expect(await screen.findByText(/Text to speech is not set up\./)).toBeInTheDocument();
    const link = screen.getAllByRole("link", { name: /Deploy → Speech/ })[0]!;
    expect(link.getAttribute("href")).toBe("/deploy?tab=speech");
    expect(screen.getByRole("button", { name: "Run eval" })).toBeDisabled();
  });

  it("with no judge served it explains that the judge listens to the voice", async () => {
    hoisted.engines = { tts: READY.tts, asr: { configured: false, available: false, models: [] } } satisfies Engines;
    render(<TtsEval />);
    expect(await screen.findByText(/The judge listens to the voice/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run eval" })).toBeDisabled();
  });
});
