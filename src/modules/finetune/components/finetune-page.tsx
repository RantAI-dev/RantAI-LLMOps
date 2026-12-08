"use client";

import { LoadingState } from "@/components/ui/loading-state";
import { SegmentedTabs, useUrlTab } from "@/components/ui/segmented-tabs";
import { InfoTip } from "@/components/ui/tooltip";
import { CompareRuns } from "@/modules/finetune/components/compare-runs";
import { FinetuneForm } from "@/modules/finetune/components/finetune-form";
import { JobList } from "@/modules/finetune/components/job-list";
import { SweepPanel } from "@/modules/finetune/components/sweep-panel";
import { useFinetune } from "@/modules/finetune/hooks/use-finetune";
import { WorkflowsPage } from "@/modules/workflows";

const TABS = [
  { id: "single", label: "Single run" },
  { id: "sweep", label: "Sweep" },
  { id: "compare", label: "Compare" },
  { id: "pipeline", label: "Full pipeline" },
] as const;
type Tab = (typeof TABS)[number]["id"];

/** Fine-tune workspace: configure + start a LoRA run, then watch jobs live. */
export function FinetunePage() {
  const {
    options,
    jobs,
    loading,
    submitting,
    error,
    submit,
    refreshOptions,
    deleteDataset,
    deleteJob,
  } = useFinetune();
  const [tab, setTab] = useUrlTab<Tab>(
    TABS.map((t) => t.id),
    "single",
    { workflows: "pipeline" }
  );

  return (
    <div className="mx-auto w-full max-w-3xl space-y-5">
      <div className="flex items-center gap-1.5">
        <h1 className="text-lg font-semibold text-primary">Fine-tune</h1>
        <InfoTip label="About fine-tuning">
          Train a LoRA adapter from a base model and your dataset, directly in your workspace.
          The resulting adapter is available in the{" "}
          <span className="font-medium">Fine-tuned</span> tab of the model picker.
        </InfoTip>
      </div>

      {loading ? (
        <LoadingState label="Loading fine-tune workspace…" />
      ) : (
        <>
          <SegmentedTabs label="Fine-tune modes" tabs={TABS} value={tab} onChange={setTab} />

          {tab === "single" ? (
            <>
              <FinetuneForm
                options={options}
                loading={loading}
                submitting={submitting}
                error={error}
                onSubmit={submit}
                onDeleteDataset={deleteDataset}
                onDatasetAdded={refreshOptions}
              />
            </>
          ) : tab === "sweep" ? (
            <SweepPanel options={options} />
          ) : tab === "compare" ? (
            <CompareRuns />
          ) : (
            <WorkflowsPage embedded />
          )}

          <div>
            <h2 className="mb-2 text-sm font-semibold text-primary">Training jobs</h2>
            <JobList jobs={jobs} onDelete={deleteJob} />
          </div>
        </>
      )}
    </div>
  );
}
