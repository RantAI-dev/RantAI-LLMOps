"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  CircleAlert,
  CircleDashed,
  Cpu,
  Loader2,
  MemoryStick,
  Play,
  Square,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { InfoTip } from "@/components/ui/tooltip";
import { ENGINES, isEngineId, type EngineId } from "@/lib/engine-catalog";
import {
  formatGiB,
  isGpuEngineId,
  type EngineControlAction,
  type GpuEngineDeployStatus,
  type GpuEngineId,
  type HostCapacity,
  type ManagedEngineStatus,
  type OllamaManageResponse,
  type PeregrineDeployStatus,
} from "@/lib/engine-deployer-types";
import { cn } from "@/lib/utils";
import { GpuModelDialog } from "@/modules/serve/components/gpu-model-dialog";
import { OllamaModelsDialog } from "@/modules/serve/components/ollama-models-dialog";
import { PeregrineModelDialog } from "@/modules/serve/components/peregrine-model-dialog";
import { useEngines, type EngineInfo } from "@/modules/serve/hooks/use-engines";
import type { ControlCallOutcome } from "@/modules/serve/hooks/use-host-capacity";

/** What each engine is for and how it is configured: engine-catalog.ts (pure data, safe here). */
const descriptorOf = (id: string) => (isEngineId(id) ? ENGINES[id] : null);

type Status = { label: string; tone: "ok" | "off" | "warn"; icon: typeof CheckCircle2 };

function statusOf(e: EngineInfo, managed?: ManagedEngineStatus): Status {
  if (!e.configured) return { label: "Not configured", tone: "off", icon: CircleDashed };
  if (e.available) return { label: "Active", tone: "ok", icon: CheckCircle2 };
  if (managed?.exists && !managed.running) return { label: "Stopped", tone: "off", icon: CircleDashed };
  return { label: "Unreachable", tone: "warn", icon: CircleAlert };
}

type PendingControl = {
  engine: EngineInfo;
  managed: ManagedEngineStatus;
  action: EngineControlAction;
};

type EngineCardProps = {
  engine: EngineInfo;
  managed?: ManagedEngineStatus;
  ollamaState: OllamaManageResponse | null;
  peregrineStatus: PeregrineDeployStatus | null;
  gpuStatus: GpuEngineDeployStatus | null;
  busy: boolean;
  anyBusy: boolean;
  onRequestControl?: (pending: PendingControl) => void;
  onOpenOllamaModels?: () => void;
  onOpenPeregrineSwitch?: () => void;
  onOpenGpuDeploy?: () => void;
};

function EngineCard({
  engine,
  managed,
  ollamaState,
  peregrineStatus,
  gpuStatus,
  busy,
  anyBusy,
  onRequestControl,
  onOpenOllamaModels,
  onOpenPeregrineSwitch,
  onOpenGpuDeploy,
}: EngineCardProps) {
  const s = statusOf(engine, managed);
  const Icon = s.icon;
  const d = descriptorOf(engine.id);
  const blockedToStart = Boolean(managed && managed.exists && !managed.running && managed.startViolations.length > 0);
  const pgDeploying =
    engine.id === "peregrine" &&
    (peregrineStatus?.phase === "fetching" || peregrineStatus?.phase === "recreating");
  const gpuDeploying =
    isGpuEngineId(engine.id) &&
    (gpuStatus?.phase === "pulling" || gpuStatus?.phase === "recreating");
  const deploying = pgDeploying || gpuDeploying;

  return (
    <div className="flex flex-col rounded-xl border border-border bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-1.5">
          <Cpu className="size-4 text-ink-soft" aria-hidden />
          <h3 className="text-sm font-semibold text-ink">{engine.label}</h3>
          {d?.blurb ? <InfoTip label={`About ${engine.label}`}>{d.blurb}</InfoTip> : null}
        </div>
        <span
          className={cn(
            "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium",
            s.tone === "ok" && "bg-success-soft text-success",
            s.tone === "warn" && "bg-warning-soft text-warning",
            s.tone === "off" && "bg-surface-2 text-ink-soft"
          )}
        >
          <Icon className="size-3" aria-hidden />
          {s.label}
        </span>
      </div>

      {engine.configured ? (
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12px]">
          <dt className="text-ink-soft">Internal address</dt>
          <dd className="truncate font-mono text-[11px] text-ink-soft" title={engine.v1BaseUrl}>
            {engine.v1BaseUrl}
          </dd>
          <dt className="text-ink-soft">Model</dt>
          <dd className="text-ink" title={engine.baseModel ?? engine.loaded ?? undefined}>
            <span className="tabular-nums">{engine.models.length}</span>
            {engine.baseModel ?? engine.loaded ? (
              <span className="text-ink-soft"> · {(engine.baseModel ?? engine.loaded)!.split("/").pop()}</span>
            ) : null}
          </dd>
          {managed ? (
            <>
              <dt className="text-ink-soft">Resource</dt>
              <dd className="tabular-nums text-ink-soft">
                {!managed.exists ? (
                  <span title={`Container ${managed.containerName} not found on host`}>No container yet</span>
                ) : managed.running ? (
                  <>
                    <span className="text-ink">{formatGiB(managed.memoryBytes)}</span> RAM
                    {managed.cpuLimitCores ? ` · cap ${managed.cpuLimitCores}c` : ""}
                  </>
                ) : (
                  <>Stopped · needs ~{formatGiB(managed.estimatedStartBytes)}</>
                )}
              </dd>
            </>
          ) : null}
          {engine.id === "ollama" && engine.available && ollamaState ? (
            <>
              <dt className="text-ink-soft">In RAM</dt>
              <dd className="truncate text-ink-soft">
                {ollamaState.loaded.length === 0 ? (
                  <span>Idle (0 loaded)</span>
                ) : (
                  <span className="tabular-nums text-ink">
                    {ollamaState.loaded.map((m) => `${m.name.split("/").pop()} (${formatGiB(m.sizeBytes)})`).join(", ")}
                  </span>
                )}
              </dd>
            </>
          ) : null}
        </dl>
      ) : null}

      {/* Live model-switch / deploy status (Peregrine, vLLM, SGLang) */}
      {pgDeploying ? (
        <div className="mt-2.5 flex items-center gap-2 rounded-md bg-primary/10 px-2.5 py-1.5 text-[11px] text-primary">
          <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden />
          <span className="truncate">{peregrineStatus?.message ?? "Switching Peregrine model…"}</span>
        </div>
      ) : engine.id === "peregrine" && peregrineStatus?.phase === "error" && peregrineStatus.error ? (
        <p className="mt-2.5 rounded-md bg-destructive/10 px-2.5 py-1.5 text-[11px] leading-4 text-destructive">
          The last switch failed and Peregrine kept its earlier model: {peregrineStatus.error}
        </p>
      ) : gpuDeploying ? (
        <div className="mt-2.5 flex items-center gap-2 rounded-md bg-primary/10 px-2.5 py-1.5 text-[11px] text-primary">
          <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden />
          <span className="truncate">{gpuStatus?.message ?? `Deploying ${engine.label}…`}</span>
        </div>
      ) : isGpuEngineId(engine.id) && gpuStatus?.phase === "error" && gpuStatus.error ? (
        <p className="mt-2.5 rounded-md bg-destructive/10 px-2.5 py-1.5 text-[11px] leading-4 text-destructive">
          Last deploy failed: {gpuStatus.error}
        </p>
      ) : null}

      {/* vLLM / SGLang either serve a single fixed model, or a base + LoRA
          adapters the client routes to by `model` name. Show whichever is live;
          an unreachable engine serves nothing, so it gets neither line. */}
      {engine.available && d?.capabilities.lora ? (
        engine.models.length > 1 ? (
          <div className="mt-2">
            <p className="text-[11px] leading-4 text-ink-faint">
              Serving a base + {engine.models.length - 1} adapter
              {engine.models.length - 1 > 1 ? "s" : ""} — clients route by the{" "}
              <span className="font-mono">model</span> field, no reload.
            </p>
            <div className="mt-1.5 flex flex-wrap gap-1">
              {engine.models.map((m, i) => (
                <span
                  key={m.id}
                  title={i === 0 ? `base model — ${engine.baseModel ?? m.root ?? m.name}` : `LoRA adapter — ${m.root ?? m.id}`}
                  className={cn(
                    "rounded-full px-2 py-0.5 font-mono text-[11px]",
                    i === 0 ? "bg-surface-2 text-ink-soft" : "bg-success-soft text-success"
                  )}
                >
                  {m.name.split("/").pop()}
                </span>
              ))}
            </div>
          </div>
        ) : (
          <p className="mt-2 text-[11px] leading-4 text-ink-faint">
            Serving one model. Attach LoRA adapters with{" "}
            <span className="font-mono">{d.launchAdapters}</span> (base + adapters, routed
            per request), then redeploy.
          </p>
        )
      ) : null}

      {!engine.configured && d?.optIn ? (
        <p className="mt-3 rounded-md bg-surface-2 px-2.5 py-1.5 text-[11px] text-ink-soft">
          Set <span className="font-mono">{d.urlVar}</span> to the {engine.label} endpoint
          (e.g.<span className="font-mono"> {d.exampleUrl}</span>) to enable it, then
          redeploy.
        </p>
      ) : null}

      {blockedToStart && managed ? (
        <p className="mt-2.5 rounded-md bg-warning-soft px-2.5 py-1.5 text-[11px] leading-4 text-warning">
          {managed.startViolations[0].message}
        </p>
      ) : null}

      {managed && onRequestControl ? (
        <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-3">
          <span className="truncate font-mono text-[11px] text-ink-faint" title={managed.containerName}>
            {managed.containerName}
          </span>
          <div className="flex items-center gap-1.5">
            {engine.id === "ollama" && engine.available && onOpenOllamaModels ? (
              <Button variant="outline" size="xs" disabled={anyBusy} onClick={onOpenOllamaModels}>
                <MemoryStick className="size-3" aria-hidden />
                Manage RAM
              </Button>
            ) : null}

            {engine.id === "peregrine" && onOpenPeregrineSwitch ? (
              <Button
                variant="outline"
                size="xs"
                disabled={anyBusy || deploying}
                onClick={onOpenPeregrineSwitch}
              >
                <ArrowLeftRight className="size-3" aria-hidden />
                {managed.exists ? "Switch model" : "Deploy model"}
              </Button>
            ) : null}

            {isGpuEngineId(engine.id) && onOpenGpuDeploy ? (
              <Button
                variant={managed.exists ? "outline" : "default"}
                size="xs"
                disabled={anyBusy || deploying}
                onClick={onOpenGpuDeploy}
              >
                <ArrowLeftRight className="size-3" aria-hidden />
                {managed.exists ? "Switch model" : "Deploy model"}
              </Button>
            ) : null}

            {managed.exists ? (
              managed.running ? (
                <Button
                  variant="outline"
                  size="xs"
                  disabled={anyBusy || deploying}
                  onClick={() => onRequestControl({ engine, managed, action: "stop" })}
                >
                  {busy ? <Loader2 className="size-3 animate-spin" aria-hidden /> : <Square className="size-3" aria-hidden />}
                  Stop
                </Button>
              ) : (
                <Button
                  variant="default"
                  size="xs"
                  disabled={anyBusy || deploying || blockedToStart}
                  onClick={() => onRequestControl({ engine, managed, action: "start" })}
                >
                  {busy ? <Loader2 className="size-3 animate-spin" aria-hidden /> : <Play className="size-3" aria-hidden />}
                  Start
                </Button>
              )
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

type EngineStatusProps = {
  capacity?: HostCapacity | null;
  busyEngine?: EngineId | null;
  exposedGatewayModels?: string[];
  onControl?: (engine: EngineId, action: EngineControlAction) => Promise<ControlCallOutcome>;
  onRefreshCapacity?: () => void;
};

/** The inference engines and their live status, on the Deployments page. */
export function EngineStatus({
  capacity = null,
  busyEngine = null,
  exposedGatewayModels = [],
  onControl,
  onRefreshCapacity,
}: EngineStatusProps) {
  const { engines, loading, reload } = useEngines();
  const [pending, setPending] = useState<PendingControl | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const [ollamaState, setOllamaState] = useState<OllamaManageResponse | null>(null);
  const [ollamaDialogOpen, setOllamaDialogOpen] = useState(false);

  const [peregrineStatus, setPeregrineStatus] = useState<PeregrineDeployStatus | null>(null);
  const [peregrineDialogOpen, setPeregrineDialogOpen] = useState(false);

  const [gpuStatuses, setGpuStatuses] = useState<Record<GpuEngineId, GpuEngineDeployStatus | null>>({
    vllm: null,
    sglang: null,
  });
  const [gpuDialogEngine, setGpuDialogEngine] = useState<GpuEngineId | null>(null);

  // Load Ollama live RAM state
  useEffect(() => {
    let active = true;
    fetch("/api/serve/ollama", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: OllamaManageResponse | null) => {
        if (active && d) setOllamaState(d);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Load Peregrine deploy status & poll while a swap is in progress
  const hasCapacity = Boolean(capacity);
  const pgInProgress =
    peregrineStatus?.phase === "fetching" || peregrineStatus?.phase === "recreating";

  useEffect(() => {
    if (!hasCapacity) return;
    let active = true;
    const loadPg = () =>
      fetch("/api/serve/peregrine", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { status?: PeregrineDeployStatus | null } | null) => {
          if (!active || !d?.status) return;
          setPeregrineStatus((prev) => {
            const wasActive = prev?.phase === "fetching" || prev?.phase === "recreating";
            const nowDone = d.status?.phase === "ready" || d.status?.phase === "error";
            if (wasActive && nowDone) {
              reload();
              onRefreshCapacity?.();
            }
            return d.status ?? null;
          });
        })
        .catch(() => {});

    void loadPg();
    if (!pgInProgress) {
      return () => {
        active = false;
      };
    }
    const timer = setInterval(() => void loadPg(), 2500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [hasCapacity, pgInProgress, reload, onRefreshCapacity]);

  // Load vLLM & SGLang deploy statuses & poll while either is deploying
  const gpuInProgress =
    gpuStatuses.vllm?.phase === "pulling" ||
    gpuStatuses.vllm?.phase === "recreating" ||
    gpuStatuses.sglang?.phase === "pulling" ||
    gpuStatuses.sglang?.phase === "recreating";

  useEffect(() => {
    if (!hasCapacity) return;
    let active = true;
    const loadOne = (eng: GpuEngineId) =>
      fetch(`/api/serve/gpu?engine=${eng}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { status?: GpuEngineDeployStatus | null } | null) => {
          if (!active || !d?.status) return;
          setGpuStatuses((prev) => {
            const prevSt = prev[eng];
            const wasActive = prevSt?.phase === "pulling" || prevSt?.phase === "recreating";
            const nowDone = d.status?.phase === "ready" || d.status?.phase === "error";
            if (wasActive && nowDone) {
              reload();
              onRefreshCapacity?.();
            }
            return { ...prev, [eng]: d.status ?? null };
          });
        })
        .catch(() => {});

    const loadAll = () => {
      void loadOne("vllm");
      void loadOne("sglang");
    };
    loadAll();
    if (!gpuInProgress) {
      return () => {
        active = false;
      };
    }
    const timer = setInterval(loadAll, 3000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [hasCapacity, gpuInProgress, reload, onRefreshCapacity]);

  if (loading || engines.length === 0) return null;

  const managedById = new Map<string, ManagedEngineStatus>(
    (capacity?.engines ?? []).map((m) => [m.id, m])
  );

  async function confirmControl() {
    if (!pending || !onControl) return;
    if (!isEngineId(pending.engine.id)) return;
    setSubmitting(true);
    setActionError(null);
    const out = await onControl(pending.engine.id, pending.action);
    setSubmitting(false);
    if (!out.ok) {
      setActionError(out.error);
      return;
    }
    setPending(null);
    reload();
    setTimeout(() => reload(), 2500);
  }

  const showOllamaGatewayWarning =
    pending?.engine.id === "ollama" && pending.action === "stop" && exposedGatewayModels.length > 0;

  return (
    <div>
      <h2 className="mb-2 text-sm font-semibold text-primary">Inference engines</h2>
      <div className={cn("grid gap-3", engines.length === 3 ? "md:grid-cols-3" : "sm:grid-cols-2")}>
        {engines.map((e) => {
          const gpuId = isGpuEngineId(e.id) ? e.id : null;
          return (
          <EngineCard
            key={e.id}
            engine={e}
            managed={managedById.get(e.id)}
            ollamaState={e.id === "ollama" ? ollamaState : null}
            peregrineStatus={e.id === "peregrine" ? peregrineStatus : null}
            gpuStatus={gpuId ? gpuStatuses[gpuId] : null}
            busy={busyEngine === e.id}
            anyBusy={busyEngine !== null || submitting}
            onRequestControl={
              onControl
                ? (req) => {
                    setActionError(null);
                    setPending(req);
                  }
                : undefined
            }
            onOpenOllamaModels={e.id === "ollama" ? () => setOllamaDialogOpen(true) : undefined}
            onOpenPeregrineSwitch={
              e.id === "peregrine" && capacity ? () => setPeregrineDialogOpen(true) : undefined
            }
            onOpenGpuDeploy={
              gpuId && capacity ? () => setGpuDialogEngine(gpuId) : undefined
            }
          />
          );
        })}
      </div>

      <Dialog
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open && !submitting) {
            setPending(null);
            setActionError(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          {pending ? (
            <>
              <DialogHeader>
                <DialogTitle>
                  {pending.action === "stop" ? "Stop" : "Start"} {pending.engine.label}?
                </DialogTitle>
                <DialogDescription>
                  Container <span className="font-mono text-ink">{pending.managed.containerName}</span> will be{" "}
                  {pending.action === "stop" ? "stopped cleanly" : "started on this host"}.
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-2.5 text-[12px] text-ink-soft">
                {pending.action === "stop" ? (
                  <p>
                    Stopping frees approximately{" "}
                    <strong className="text-ink">{formatGiB(pending.managed.memoryBytes)}</strong> of host memory.
                    Active chat requests to {pending.engine.label} will stop until it is started again.
                  </p>
                ) : (
                  <p>
                    Estimated memory needed:{" "}
                    <strong className="text-ink">~{formatGiB(pending.managed.estimatedStartBytes)}</strong>
                    {capacity ? (
                      <>
                        {" "}
                        (allocatable right now:{" "}
                        <strong className="text-ink">{formatGiB(capacity.memory.allocatableBytes)}</strong> above the{" "}
                        {capacity.guardrails.minFreeMemoryGiB} GiB buffer).
                      </>
                    ) : null}
                  </p>
                )}

                {showOllamaGatewayWarning ? (
                  <div className="rounded-lg border border-warning/40 bg-warning-soft p-3 text-warning">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <AlertTriangle className="size-4 shrink-0" aria-hidden />
                      <span>External Gateway models are active</span>
                    </div>
                    <p className="mt-1 text-[12px] leading-4">
                      Stopping Ollama will interrupt{" "}
                      <strong>{exposedGatewayModels.length} exposed Gateway model{exposedGatewayModels.length > 1 ? "s" : ""}</strong>{" "}
                      and embeddings for external clients:
                    </p>
                    <ul className="mt-1.5 list-disc pl-4 font-mono text-[11px]">
                      {exposedGatewayModels.slice(0, 5).map((m) => (
                        <li key={m} className="truncate">
                          {m}
                        </li>
                      ))}
                      {exposedGatewayModels.length > 5 ? (
                        <li>and {exposedGatewayModels.length - 5} more</li>
                      ) : null}
                    </ul>
                  </div>
                ) : null}

                {actionError ? (
                  <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-[12px] text-destructive">
                    {actionError}
                  </div>
                ) : null}
              </div>

              <DialogFooter>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={submitting}
                  onClick={() => {
                    setPending(null);
                    setActionError(null);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  variant={pending.action === "stop" ? "destructive" : "default"}
                  size="sm"
                  disabled={submitting}
                  onClick={() => void confirmControl()}
                >
                  {submitting ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
                  {pending.action === "stop" ? `Stop ${pending.engine.label}` : `Start ${pending.engine.label}`}
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      <OllamaModelsDialog
        open={ollamaDialogOpen}
        onOpenChange={setOllamaDialogOpen}
        ollamaState={ollamaState}
        capacity={capacity}
        exposedGatewayModels={exposedGatewayModels}
        onChanged={(next) => {
          setOllamaState(next);
          reload();
          onRefreshCapacity?.();
        }}
      />

      <PeregrineModelDialog
        open={peregrineDialogOpen}
        onOpenChange={setPeregrineDialogOpen}
        capacity={capacity}
        currentStatus={peregrineStatus}
        onDeployStarted={(st) => {
          setPeregrineStatus(st);
          onRefreshCapacity?.();
        }}
      />

      {gpuDialogEngine ? (
        <GpuModelDialog
          key={gpuDialogEngine}
          engine={gpuDialogEngine}
          open={true}
          onOpenChange={(open) => {
            if (!open) setGpuDialogEngine(null);
          }}
          capacity={capacity}
          currentStatus={gpuStatuses[gpuDialogEngine]}
          onDeployStarted={(st) => {
            setGpuStatuses((prev) => ({ ...prev, [st.engine]: st }));
            onRefreshCapacity?.();
          }}
        />
      ) : null}
    </div>
  );
}
