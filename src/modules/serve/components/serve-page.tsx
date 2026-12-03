"use client";

import { useEffect, useState } from "react";

import { InfoTip } from "@/components/ui/tooltip";
import { LORA_ENGINES } from "@/lib/engine-catalog";
import { AdapterManager } from "@/modules/serve/components/adapter-manager";
import { DecisionDeploy } from "@/modules/serve/components/decision-deploy";
import { EngineStatus } from "@/modules/serve/components/engine-status";
import { GatewayAccess } from "@/modules/serve/components/gateway-access";
import { HostCapacityPanel } from "@/modules/serve/components/host-capacity";
import { VllmDeploy } from "@/modules/serve/components/vllm-deploy";
import { useHostCapacity } from "@/modules/serve/hooks/use-host-capacity";

/**
 * Deployments page. Shows live host capacity & guardrails (when `rantai-deployer`
 * is connected), inference engine status + Start/Stop controls, LoRA adapter
 * management, Decision models, and external Gateway API-key access.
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
    <div className="mx-auto w-full max-w-3xl space-y-5">
      <div className="flex items-center gap-1.5">
        <h1 className="text-xl font-semibold text-ink">Deployments</h1>
        <InfoTip label="About deployments">
          Manage inference engines, host capacity guardrails, and external client access (e.g. RantAI Agents).
          Everything exposed externally goes through the API-key gateway — the engines themselves stay closed to the
          network.
        </InfoTip>
      </div>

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
      {LORA_ENGINES.map((id) => (
        <AdapterManager key={id} engine={id} />
      ))}
      <DecisionDeploy />
      <GatewayAccess />
    </div>
  );
}
