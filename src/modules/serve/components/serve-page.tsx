"use client";

import { useEffect, useState } from "react";

import { SegmentedTabs, useUrlTab } from "@/components/ui/segmented-tabs";
import { InfoTip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { LORA_ENGINES } from "@/lib/engine-catalog";
import { AdapterManager } from "@/modules/serve/components/adapter-manager";
import { EdgeTab } from "@/modules/serve/components/edge-tab";
import { DecisionDeploy } from "@/modules/serve/components/decision-deploy";
import { EngineStatus } from "@/modules/serve/components/engine-status";
import { GatewayAccess } from "@/modules/serve/components/gateway-access";
import { HostCapacityPanel } from "@/modules/serve/components/host-capacity";
import { SpeechTab } from "@/modules/serve/components/speech-tab";
import { VllmDeploy } from "@/modules/serve/components/vllm-deploy";
import { ComputePage } from "@/modules/compute";
import { useHostCapacity } from "@/modules/serve/hooks/use-host-capacity";

const TABS = [
  { id: "engines", label: "Engines" },
  { id: "adapters", label: "Adapters" },
  { id: "speech", label: "Speech" },
  { id: "edge", label: "CPU / Edge" },
  { id: "access", label: "API access" },
  { id: "hardware", label: "Hardware" },
] as const;
type Tab = (typeof TABS)[number]["id"];

/**
 * Deploy page, in six tabs: Engines (host capacity + guardrails when `rantai-deployer` is connected, engine
 * status with Start/Stop/Switch, deploy cards), Adapters (LoRA adapters per engine, Decision models), Speech
 * (the speech recognition engine), CPU / Edge
 * (Peregrine benchmarks and the registry of edge machines), API access (gateway keys for external clients) and
 * Hardware (compute providers + GPU meters, formerly Compute).
 */
export function ServePage() {
  // "Deploy vLLM" is gated off by default: on GB10 the provider path (pip vLLM)
  // has no working build and the container path needs the Docker socket, so the
  // card is non-functional there. Set NEXT_PUBLIC_ENABLE_DEPLOY_VLLM=true to show
  // it where a working launcher exists.
  const showDeployVllm = process.env.NEXT_PUBLIC_ENABLE_DEPLOY_VLLM === "true";
  // SGLang only has the container launcher, so it is gated the same way.
  const showDeploySglang = process.env.NEXT_PUBLIC_ENABLE_DEPLOY_SGLANG === "true";

  const { configured, reachable, capacity, error, loading, busyEngine, reload, controlEngine } = useHostCapacity();
  const [exposedGatewayModels, setExposedGatewayModels] = useState<string[]>([]);
  const [tab, setTab] = useUrlTab<Tab>(
    TABS.map((t) => t.id),
    "engines"
  );

  useEffect(() => {
    let active = true;
    fetch("/api/serve/gateway", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { deployedModels?: unknown } | null) => {
        if (!active || !d || !Array.isArray(d.deployedModels)) return;
        setExposedGatewayModels(d.deployedModels.filter((m): m is string => typeof m === "string"));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className={cn("mx-auto w-full space-y-5", tab === "edge" ? "max-w-6xl" : "max-w-3xl")}>
      <div className="flex items-center gap-1.5">
        <h1 className="text-lg font-semibold text-primary">Deploy</h1>
        <InfoTip label="About deploy">
          Put models in service and control who can reach them. Engines serve the models, adapters add your
          fine-tunes on top of a base model, and external clients (e.g. RantAI Agents) get in only through the
          API-key gateway: the engines themselves stay closed to the network.
        </InfoTip>
      </div>

      <SegmentedTabs label="Deploy sections" tabs={TABS} value={tab} onChange={setTab} />

      {tab === "engines" ? (
        <>
          <HostCapacityPanel
            configured={configured}
            reachable={reachable}
            capacity={capacity}
            error={error}
            loading={loading}
            onRefresh={() => void reload()}
          />
          <EngineStatus
            capacity={reachable ? capacity : null}
            busyEngine={busyEngine}
            exposedGatewayModels={exposedGatewayModels}
            onControl={reachable ? controlEngine : undefined}
            onRefreshCapacity={reload}
          />
          {showDeployVllm && <VllmDeploy />}
          {showDeploySglang && <VllmDeploy engine="sglang" />}
        </>
      ) : tab === "adapters" ? (
        <>
          {LORA_ENGINES.map((id) => (
            <AdapterManager key={id} engine={id} />
          ))}
          <DecisionDeploy />
        </>
      ) : tab === "speech" ? (
        <SpeechTab capacity={reachable ? capacity : null} />
      ) : tab === "edge" ? (
        <EdgeTab capacity={reachable ? capacity : null} />
      ) : tab === "access" ? (
        <GatewayAccess />
      ) : (
        <ComputePage embedded />
      )}
    </div>
  );
}
