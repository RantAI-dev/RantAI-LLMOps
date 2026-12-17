"use client";

import { useEffect, useState } from "react";
import {
  Boxes,
  Database,
  FlaskConical,
  Hash,
  ListTodo,
  Loader2,
  MessageSquare,
  Sparkles,
  Timer,
  Zap,
} from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { GetStarted } from "@/modules/dashboard/components/get-started";

type CatalogModel = { id: string };
type Catalog = {
  loaded: string | null;
  // `servable` = the Ollama-resident models (what the registry counts); `downloaded`
  // is TL's safetensors registry, which stays empty when models are pulled via Ollama.
  servable?: CatalogModel[];
  fineTuned?: Array<{ ready: boolean }>;
};
type DatasetsResp = { datasets?: unknown[] };
type Job = {
  type: string;
  subtype: string;
  status: string;
  score: number | null;
  template: string;
  model: string;
};
type TasksResp = { jobs?: Job[] };
type EvalScore = { type: string; score: number };
type EvalJob = { model?: string; benchmark?: string; scores?: EvalScore[]; finishedAt?: string };
type EvalsResp = { jobs?: EvalJob[] };

type InferenceStats = {
  total: number;
  errors: number;
  errorRate: number;
  last24h: number;
  totalTokens: number;
  avgTtftMs: number;
  avgTotalMs: number;
  avgTokS: number;
  byModel: Array<{ model: string; count: number }>;
};

const EMPTY_INFERENCE: InferenceStats = {
  total: 0,
  errors: 0,
  errorRate: 0,
  last24h: 0,
  totalTokens: 0,
  avgTtftMs: 0,
  avgTotalMs: 0,
  avgTokS: 0,
  byModel: [],
};

type Summary = {
  models: number;
  fineTuned: number;
  fineTunedReady: number;
  loaded: string | null;
  datasets: number;
  jobsActive: number;
  jobsTotal: number;
  recent: Job[];
  inference: InferenceStats;
};

const fmtMs = (ms: number): string => (ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms} ms`);
const fmtNum = (n: number): string => new Intl.NumberFormat("id-ID").format(n);

const ACTIVE = new Set(["RUNNING", "STARTED", "QUEUED", "NOT_STARTED"]);

const ui = {
  title: "text-2xl font-semibold leading-8 tracking-tight",
  subheading: "text-base leading-6 text-ink-soft",
  metric: "text-2xl font-semibold leading-8 tabular-nums tracking-tight",
  cardHeading: "text-base font-semibold leading-6",
} as const;

type LastEval = { score: number; label: string } | null;

async function loadSummary(): Promise<Summary> {
  const [cat, ds, tk, inf] = await Promise.all([
    fetch("/api/models/catalog", { cache: "no-store" }).then((r) => r.json() as Promise<Catalog>),
    fetch("/api/datasets/list", { cache: "no-store" }).then((r) => r.json() as Promise<DatasetsResp>),
    fetch("/api/tasks/list", { cache: "no-store" }).then((r) => r.json() as Promise<TasksResp>),
    // Real chat usage from the inference request log.
    fetch("/api/dashboard/inference-stats", { cache: "no-store" })
      .then((r) => r.json() as Promise<InferenceStats>)
      .catch(() => EMPTY_INFERENCE),
  ]);
  const servable = cat.servable ?? [];
  const jobs = tk.jobs ?? [];
  return {
    models: servable.length,
    fineTuned: (cat.fineTuned ?? []).length,
    fineTunedReady: (cat.fineTuned ?? []).filter((f) => f.ready).length,
    loaded: cat.loaded,
    datasets: (ds.datasets ?? []).length,
    jobsActive: jobs.filter((j) => ACTIVE.has(j.status.toUpperCase())).length,
    jobsTotal: jobs.length,
    recent: jobs.slice(0, 6),
    inference: inf ?? EMPTY_INFERENCE,
  };
}

/**
 * The newest eval score, loaded on its own after the rest of the overview.
 *
 * Real eval accuracy lives in the evals API (derived from eval artifacts), not in
 * tasks/list, whose `score` is always null for v0.40.0 provider jobs. That API
 * reads every finished eval's artifact or log, so it takes seconds and grows with
 * eval history; the overview must not wait for it, and it starts only after the
 * other requests finish so it doesn't hold them up in the backend queue.
 */
async function loadLastEval(): Promise<LastEval> {
  const ev = await fetch("/api/evals/jobs", { cache: "no-store" })
    .then((r) => r.json() as Promise<EvalsResp>)
    .catch(() => ({ jobs: [] as EvalJob[] }));
  // The evals API order isn't reliably newest-first, so pick the scored eval with
  // the latest finish time. Timestamps are "YYYY-MM-DD HH:MM:SS" — lexically sortable.
  const scored = (ev.jobs ?? [])
    .filter((j) => (j.scores?.length ?? 0) > 0)
    .sort((a, b) => (b.finishedAt ?? "").localeCompare(a.finishedAt ?? ""))[0];
  const headline = scored?.scores?.find((s) => s.type?.toLowerCase() === "acc") ?? scored?.scores?.[0];
  return scored && headline
    ? {
        score: headline.score,
        label: [scored.model?.split("/").pop() ?? scored.model, scored.benchmark]
          .filter(Boolean)
          .join(" · "),
      }
    : null;
}

function MetricCard({
  title,
  icon,
  iconBg,
  iconColor,
  value,
  sub,
}: {
  title: string;
  icon: React.ReactNode;
  iconBg: string;
  iconColor: string;
  value: React.ReactNode;
  sub: React.ReactNode;
}) {
  return (
    <Card className="shadow-[0_1px_2px_rgba(0,0,0,0.1)]">
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="font-medium text-primary">{title}</CardTitle>
          <div className={cn("rounded p-1", iconBg)}>
            <span className={iconColor}>{icon}</span>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-1.5">
        <p className={cn("text-primary", ui.metric)}>{value}</p>
        <p className="text-sm leading-5 text-ink-soft">{sub}</p>
      </CardContent>
    </Card>
  );
}

export default function Page() {
  const [data, setData] = useState<Summary | null>(null);
  const [error, setError] = useState(false);
  // undefined = still loading; null = no scored eval yet.
  const [lastEval, setLastEval] = useState<LastEval | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    loadSummary()
      .then((s) => {
        if (!cancelled) setData(s);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      })
      .finally(() => {
        if (cancelled) return;
        loadLastEval()
          .then((e) => {
            if (!cancelled) setLastEval(e);
          })
          .catch(() => {
            if (!cancelled) setLastEval(null);
          });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="min-w-0 flex-1 space-y-4">
      <div className="border-b border-border pb-3">
        <h1 className={cn("text-primary", ui.title)}>Dashboard</h1>
        <p className={cn("mt-1", ui.subheading)}>
          Live overview of your models, datasets, and jobs.
        </p>
      </div>

      <GetStarted />

      {!data ? (
        <div className="flex items-center gap-2 px-1 py-10 text-sm text-ink-soft">
          {error ? (
            "Failed to load the overview. Check your connection to the backend."
          ) : (
            <>
              <Loader2 className="size-4 animate-spin" /> Loading overview…
            </>
          )}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 xl:grid-cols-4">
            <MetricCard
              title="Models"
              icon={<Boxes className="size-4" />}
              iconBg="bg-warning-soft"
              iconColor="text-warning-gold"
              value={data.models}
              sub="Available in Ollama (GGUF)"
            />
            <MetricCard
              title="Fine-tuned"
              icon={<Sparkles className="size-4" />}
              iconBg="bg-purple-soft"
              iconColor="text-purple-bright"
              value={data.fineTuned}
              sub={`${data.fineTunedReady} ready to serve (GGUF)`}
            />
            <MetricCard
              title="Datasets"
              icon={<Database className="size-4" />}
              iconBg="bg-info-soft"
              iconColor="text-info-bright"
              value={data.datasets}
              sub="On the workspace disk"
            />
            <MetricCard
              title="Jobs"
              icon={<ListTodo className="size-4" />}
              iconBg="bg-success-soft"
              iconColor="text-success-bright"
              value={
                <>
                  {data.jobsActive}
                  <span className="text-lg font-semibold text-ink-soft"> active</span>
                </>
              }
              sub={`${data.jobsTotal} total (train/eval/export)`}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
            {/* Last eval */}
            <Card className="shadow-[0_1px_2px_rgba(0,0,0,0.1)]">
              <CardHeader className="pb-2">
                <div className="flex items-center gap-2">
                  <FlaskConical className="size-4 text-primary" />
                  <CardTitle className={cn("text-primary", ui.cardHeading)}>
                    Last eval score
                  </CardTitle>
                </div>
              </CardHeader>
              <CardContent>
                {lastEval === undefined ? (
                  <p className="flex items-center gap-2 text-sm text-ink-soft">
                    <Loader2 className="size-4 animate-spin" /> Loading eval results…
                  </p>
                ) : lastEval ? (
                  <div className="space-y-1">
                    <p className={cn("text-primary", ui.metric)}>
                      {(lastEval.score * 100).toFixed(1)}%
                    </p>
                    <p className="text-sm text-ink-soft">{lastEval.label}</p>
                  </div>
                ) : (
                  <p className="text-sm text-ink-soft">No evals yet. Run one from the Evals menu.</p>
                )}
              </CardContent>
            </Card>

            {/* Recent jobs */}
            <Card className="shadow-[0_1px_2px_rgba(0,0,0,0.1)] lg:col-span-2">
              <CardHeader className="pb-2">
                <div className="flex items-center gap-2">
                  <ListTodo className="size-4 text-primary" />
                  <CardTitle className={cn("text-primary", ui.cardHeading)}>Recent jobs</CardTitle>
                </div>
              </CardHeader>
              <CardContent>
                {data.recent.length === 0 ? (
                  <p className="text-sm text-ink-soft">No jobs yet.</p>
                ) : (
                  <ul className="divide-y divide-border">
                    {data.recent.map((j, i) => (
                      <li key={i} className="flex items-center justify-between gap-3 py-2 text-sm">
                        <div className="min-w-0">
                          <p className="truncate font-medium text-ink">{j.template}</p>
                          <p className="truncate text-[12px] text-ink-soft">
                            {[j.subtype, j.model && j.model !== "—" ? j.model.split("/").pop() : null]
                              .filter(Boolean)
                              .join(" · ") || j.type}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          {j.score != null ? (
                            <span className="rounded bg-primary-soft px-1.5 py-0.5 text-[12px] font-semibold text-primary tabular-nums">
                              {(j.score * 100).toFixed(1)}%
                            </span>
                          ) : null}
                          <span className="text-[12px] text-ink-soft">{j.status}</span>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Chat inference usage — real, from the request log */}
          <div>
            <div className="mb-2 flex items-center gap-2">
              <MessageSquare className="size-4 text-primary" />
              <h2 className={cn("text-primary", ui.cardHeading)}>Chat usage (inference)</h2>
            </div>
            {data.inference.total === 0 ? (
              <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-ink-soft">
                No chat requests yet. Try a chat in <strong>Playground</strong> — usage statistics will
                appear here.
              </p>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-3 xl:grid-cols-4">
                  <MetricCard
                    title="Request"
                    icon={<MessageSquare className="size-4" />}
                    iconBg="bg-info-soft"
                    iconColor="text-info-bright"
                    value={fmtNum(data.inference.total)}
                    sub={`${data.inference.last24h} in the last 24h · ${(data.inference.errorRate * 100).toFixed(0)}% errors`}
                  />
                  <MetricCard
                    title="Average latency"
                    icon={<Timer className="size-4" />}
                    iconBg="bg-warning-soft"
                    iconColor="text-warning-gold"
                    value={fmtMs(data.inference.avgTotalMs)}
                    sub={`ttft ~${data.inference.avgTtftMs} ms`}
                  />
                  <MetricCard
                    title="Average tok/s"
                    icon={<Zap className="size-4" />}
                    iconBg="bg-success-soft"
                    iconColor="text-success-bright"
                    value={data.inference.avgTokS}
                    sub="generation speed"
                  />
                  <MetricCard
                    title="Total tokens"
                    icon={<Hash className="size-4" />}
                    iconBg="bg-purple-soft"
                    iconColor="text-purple-bright"
                    value={fmtNum(data.inference.totalTokens)}
                    sub={`${data.inference.byModel.length} models used`}
                  />
                </div>

                {data.inference.byModel.length > 0 ? (
                  <Card className="shadow-[0_1px_2px_rgba(0,0,0,0.1)]">
                    <CardHeader className="pb-2">
                      <CardTitle className={cn("text-primary", ui.cardHeading)}>
                        Requests per model
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      <ul className="divide-y divide-border">
                        {data.inference.byModel.map((m) => (
                          <li
                            key={m.model}
                            className="flex items-center justify-between gap-3 py-1.5 text-sm"
                          >
                            <span className="min-w-0 truncate text-ink">{m.model.split("/").pop()}</span>
                            <span className="shrink-0 tabular-nums text-ink-soft">
                              {fmtNum(m.count)} requests
                            </span>
                          </li>
                        ))}
                      </ul>
                    </CardContent>
                  </Card>
                ) : null}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
