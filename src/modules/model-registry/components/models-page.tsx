"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Download } from "lucide-react";

import { Button } from "@/components/ui/button";
import { SegmentedTabs, useUrlTab } from "@/components/ui/segmented-tabs";
import { ErrorState } from "@/components/ui/error-state";
import { LoadingState } from "@/components/ui/loading-state";
import { DeleteModelDialog } from "@/modules/model-registry/components/delete-model-dialog";
import { ModelFiltersBar } from "@/modules/model-registry/components/model-filters";
import { ModelSummaryCards } from "@/modules/model-registry/components/model-summary-cards";
import { ModelTable } from "@/modules/model-registry/components/model-table";
import { HubModels } from "@/modules/hub/components/hub-models";
import { modelRegistryUi } from "@/modules/model-registry/constants/model-registry-ui";
import { baseSearchQuery, filterModels } from "@/modules/model-registry/lib/utils";
import { useModelRegistry } from "@/modules/model-registry/hooks/use-model-registry";
import type { ModelFilters, RegistryModel } from "@/modules/model-registry/types";
import { detailHref } from "@/lib/detail-href";
import { cn } from "@/lib/utils";

const defaultFilters: ModelFilters = {
  search: "",
  provider: "all",
  task: "all",
  status: "all",
  access: "all",
  compatibility: "all",
};

/** Returns `value` delayed by `delayMs`, resetting the timer on each change. */
function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(id);
  }, [value, delayMs]);
  return debounced;
}

const TABS = [
  { id: "downloaded", label: "Your models" },
  { id: "huggingface", label: "Get from Hugging Face" },
] as const;
type Tab = (typeof TABS)[number]["id"];

/** Models: the ones on this host (catalog, test, fine-tune, compare, delete) and a Hugging Face search to get more. */
export function ModelsPage() {
  const {
    models,
    summaryStats,
    deleteTargetId,
    setDeleteTargetId,
    deleteModel,
    modelsLoading,
    modelsError,
    reloadModels,
  } = useModelRegistry();
  const router = useRouter();
  const [tab, setTab] = useUrlTab<Tab>(
    TABS.map((t) => t.id),
    "downloaded"
  );
  const openModel = (id: string) => router.push(detailHref("/models", id));
  // Real destinations, each carrying the model so the target page preselects it
  // (no placeholder toasts). Test -> chat playground; Compare -> Generations
  // (the Side-by-side tab of Evaluate, base or fine-tuned slot); Fine-tune -> opens the HF base search prefilled
  // (a GGUF can't be a training base itself, so we jump-start the search).
  const testModel = (id: string) => router.push(`/playground?model=${encodeURIComponent(id)}`);
  const compareModel = (id: string) =>
    router.push(
      /^(rantai|nqr)-/.test(id)
        ? `/evals?tab=side-by-side&ft=${encodeURIComponent(id)}`
        : `/evals?tab=side-by-side&base=${encodeURIComponent(id)}`
    );
  const fineTuneModel = (id: string) =>
    router.push(`/finetune?base=${encodeURIComponent(baseSearchQuery(id))}`);
  // Downloading from Hugging Face (real `ollama pull hf.co/…` with quant + progress) is the second tab.
  const goToHub = () => setTab("huggingface");

  const deleteTarget = deleteTargetId
    ? models.find((m) => m.id === deleteTargetId) ?? null
    : null;

  const showEmpty = models.length === 0;

  return (
    <div className="min-w-0 w-full space-y-4">
      <div className="flex flex-col gap-4 border-b border-border pb-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className={cn("text-primary", modelRegistryUi.title)}>Models</h1>
          <p className={cn("mt-1 max-w-2xl", modelRegistryUi.subheading)}>
            The models on this host: open one to test it, fine-tune it or compare it. Get more from Hugging Face.
          </p>
        </div>
        {tab === "downloaded" ? (
          <div className="flex shrink-0 flex-wrap gap-2">
            <Button type="button" onClick={goToHub}>
              <Download className="size-4" />
              Get from Hugging Face
            </Button>
          </div>
        ) : null}
      </div>

      <SegmentedTabs label="Models sections" tabs={TABS} value={tab} onChange={setTab} className="sm:max-w-md" />

      {tab === "huggingface" ? (
        <HubModels />
      ) : (
        <>
      <ModelSummaryCards stats={summaryStats} />

      {modelsLoading ? (
        <LoadingState label="Loading models…" />
      ) : modelsError ? (
        <ErrorState onRetry={reloadModels} />
      ) : showEmpty ? (
        <EmptyState onImport={goToHub} />
      ) : (
        <ModelBrowser
          models={models}
          onView={openModel}
          onTest={testModel}
          onFineTune={fineTuneModel}
          onCompare={compareModel}
          onDelete={setDeleteTargetId}
        />
      )}

        </>
      )}

      <DeleteModelDialog
        model={deleteTarget}
        onClose={() => setDeleteTargetId(null)}
        onConfirm={() => deleteTargetId && deleteModel(deleteTargetId)}
      />
    </div>
  );
}

/**
 * Owns the filter/search state locally so typing in the filter bar re-renders
 * only this subtree (the bar + table) — not the summary cards or any other
 * consumer of the model-registry data context. The search term drives filtering
 * through a ~250ms debounce, so the (potentially large) table re-computes and
 * re-renders after the user pauses rather than on every keystroke.
 */
function ModelBrowser({
  models,
  onView,
  onTest,
  onFineTune,
  onCompare,
  onDelete,
}: {
  models: RegistryModel[];
  onView: (id: string) => void;
  onTest: (id: string) => void;
  onFineTune: (id: string) => void;
  onCompare: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const [filters, setFilters] = useState<ModelFilters>(defaultFilters);
  const resetFilters = useCallback(() => setFilters(defaultFilters), []);
  const debouncedSearch = useDebouncedValue(filters.search, 250);

  // Non-search filters (selects) apply immediately; only `search` is debounced.
  const filteredModels = useMemo(
    () => filterModels(models, { ...filters, search: debouncedSearch }),
    [models, filters, debouncedSearch]
  );

  return (
    <>
      <ModelFiltersBar
        filters={filters}
        onChange={(patch) => setFilters((f) => ({ ...f, ...patch }))}
        onReset={resetFilters}
      />
      {filteredModels.length === 0 ? (
        <FilteredEmptyState onReset={resetFilters} />
      ) : (
        <ModelTable
          models={filteredModels}
          onView={onView}
          onTest={onTest}
          onFineTune={onFineTune}
          onCompare={onCompare}
          onDelete={onDelete}
        />
      )}
    </>
  );
}

function EmptyState({ onImport }: { onImport: () => void }) {
  return (
    <div className="rounded-lg border border-dashed border-border p-10 text-center">
      <h3 className="text-base font-semibold text-primary">No models yet</h3>
      <p className="mx-auto mt-2 max-w-md text-sm text-ink-soft">
        Get a model from Hugging Face to start building your LLM workflow.
      </p>
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        <Button type="button" onClick={onImport}>
          <Download className="size-4" />
          Import from Hugging Face
        </Button>
      </div>
    </div>
  );
}

function FilteredEmptyState({ onReset }: { onReset: () => void }) {
  return (
    <div className="rounded-lg border border-dashed border-border p-10 text-center">
      <h3 className="text-base font-semibold text-primary">No matching models</h3>
      <p className="mx-auto mt-2 max-w-md text-sm text-ink-soft">
        Try adjusting your search or filter criteria.
      </p>
      <Button type="button" className="mt-4" variant="outline" onClick={onReset}>
        Reset Filters
      </Button>
    </div>
  );
}
