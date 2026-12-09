"use client";

import type { HostCapacity } from "@/lib/engine-deployer-types";
import { CpuBenchSection } from "@/modules/serve/components/cpu-bench-section";
import { EdgeMachinesSection } from "@/modules/serve/components/edge-machines-section";
import { useBenchmarks, useBenchRun, useEdgeMachines, usePeregrineCurrent } from "@/modules/serve/hooks/use-edge";

/**
 * Deploy → CPU / Edge: benchmarks of GGUF models on the CPU (history grouped by model, accuracy link, results
 * pasted from other machines) and the registry of edge machines that run Peregrine elsewhere.
 */
export function EdgeTab({ capacity }: { capacity: HostCapacity | null }) {
  const bench = useBenchmarks();
  const run = useBenchRun(() => void bench.reload());
  const edge = useEdgeMachines();
  const current = usePeregrineCurrent();

  return (
    <div className="space-y-5">
      <CpuBenchSection
        benchmarks={bench.benchmarks}
        loading={bench.loading}
        error={bench.error ?? run.error}
        machines={edge.machines}
        capacity={capacity}
        current={current}
        run={run}
        onChanged={() => void bench.reload()}
      />
      <EdgeMachinesSection
        machines={edge.machines}
        loading={edge.loading}
        error={edge.error}
        probing={edge.probing}
        peregrineImage={current?.image ?? null}
        onProbe={(id) => void edge.probeOne(id)}
        onChanged={(probe) => void edge.reload(probe)}
      />
    </div>
  );
}
