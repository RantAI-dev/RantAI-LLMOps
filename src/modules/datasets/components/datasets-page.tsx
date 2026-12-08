"use client";

import { Database, Download, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { SegmentedTabs, useUrlTab } from "@/components/ui/segmented-tabs";
import { ErrorState } from "@/components/ui/error-state";
import { LoadingState } from "@/components/ui/loading-state";
import { DatasetCard } from "@/modules/datasets/components/dataset-card";
import { DatasetFiltersBar } from "@/modules/datasets/components/dataset-filters";
import { DatasetSummaryCards } from "@/modules/datasets/components/dataset-summary-cards";
import { AddDatasetDialog } from "@/modules/datasets/components/add-dataset-dialog";
import { datasetUi } from "@/modules/datasets/constants/dataset-ui";
import { datasetHref } from "@/modules/datasets/lib/routes";
import { useDatasets } from "@/modules/datasets/hooks/use-datasets";
import { HubDatasets } from "@/modules/hub/components/hub-datasets";
import type { DatasetFilters } from "@/modules/datasets/types";
import { cn } from "@/lib/utils";

const defaultFilters: DatasetFilters = {
  search: "",
  datasetType: "all",
  source: "all",
  validationStatus: "all",
  sort: "updated",
};

const TABS = [
  { id: "library", label: "Your datasets" },
  { id: "huggingface", label: "Get from Hugging Face" },
] as const;
type Tab = (typeof TABS)[number]["id"];

/** Datasets: the ones in the workspace (add, preview) and a Hugging Face search to get more. */
export function DatasetsPage() {
  const { datasets, datasetsLoading, datasetsError, reloadDatasets } = useDatasets();
  const [tab, setTab] = useUrlTab<Tab>(
    TABS.map((t) => t.id),
    "library"
  );

  const router = useRouter();
  const [uploadOpen, setUploadOpen] = useState(false);

  // Filter/search state lives here (not in the shared DatasetsProvider) so typing
  // only re-renders this page — not every consumer of the datasets data context.
  const [filters, setFilters] = useState<DatasetFilters>(defaultFilters);
  const resetFilters = () => setFilters(defaultFilters);

  // Debounce the search term (~250ms) so the input stays responsive but filtering
  // (and the card re-render it drives) doesn't run on every keystroke.
  const [debouncedSearch, setDebouncedSearch] = useState(filters.search);
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(filters.search), 250);
    return () => clearTimeout(t);
  }, [filters.search]);

  const { datasetType, source, validationStatus, sort } = filters;
  const filteredDatasets = useMemo(() => {
    let result = datasets;
    const q = debouncedSearch.trim().toLowerCase();

    if (q) {
      result = result.filter(
        (d) =>
          d.name.toLowerCase().includes(q) ||
          d.description.toLowerCase().includes(q) ||
          d.owner.toLowerCase().includes(q) ||
          d.tags.some((t) => t.toLowerCase().includes(q))
      );
    }
    if (datasetType !== "all") {
      result = result.filter((d) => d.datasetType === datasetType);
    }
    if (source !== "all") {
      result = result.filter((d) => d.source === source);
    }
    if (validationStatus !== "all") {
      result = result.filter((d) => d.validationStatus === validationStatus);
    }

    // Copy before sorting so we never mutate the provider's datasets array in place.
    return [...result].sort((a, b) => {
      switch (sort) {
        case "newest":
          return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        case "oldest":
          return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        case "name":
          return a.name.localeCompare(b.name);
        case "updated":
        default:
          return new Date(b.lastUpdated).getTime() - new Date(a.lastUpdated).getTime();
      }
    });
  }, [datasets, debouncedSearch, datasetType, source, validationStatus, sort]);

  // Datasets reach Transformer Lab three ways: pulled from Hugging Face at training
  // time (the trainer does `load_dataset(id)`), browsed via the real Hub, or
  // uploaded here as a real .jsonl/.csv file (registered in TL, then usable in
  // Fine-tune). No mock create wizard.
  const goToHub = () => setTab("huggingface");

  const showEmpty = datasets.length === 0;
  const showFilteredEmpty = !showEmpty && filteredDatasets.length === 0;

  return (
    <div className="min-w-0 w-full space-y-4">
      <div className="flex flex-col gap-4 border-b border-hairline pb-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className={cn("text-primary", datasetUi.title)}>Datasets</h1>
          <p className={cn("mt-1 max-w-2xl", datasetUi.subheading)}>
            The training and test data in your workspace. Add your own file, get one from Hugging Face, or type a
            Hugging Face dataset id straight into Fine-tune: the trainer downloads it when the run starts.
          </p>
        </div>
        {tab === "library" ? (
          <div className="flex shrink-0 flex-col gap-2 sm:flex-row">
            <Button type="button" variant="outline" onClick={() => setUploadOpen(true)}>
              <Upload className="size-4" />
              Add dataset
            </Button>
            <Button type="button" onClick={goToHub}>
              <Download className="size-4" />
              Get from Hugging Face
            </Button>
          </div>
        ) : null}
      </div>

      <SegmentedTabs label="Datasets sections" tabs={TABS} value={tab} onChange={setTab} className="sm:max-w-md" />

      <AddDatasetDialog
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        onAdded={() => reloadDatasets()}
      />

      {tab === "huggingface" ? (
        <HubDatasets />
      ) : (
        <>
      <DatasetSummaryCards datasets={datasets} />

      {!datasetsLoading && !datasetsError ? (
        <DatasetFiltersBar
          filters={filters}
          onChange={(patch) => setFilters((f) => ({ ...f, ...patch }))}
          onReset={resetFilters}
        />
      ) : null}

      {datasetsLoading ? (
        <LoadingState label="Loading datasets…" />
      ) : datasetsError ? (
        <ErrorState onRetry={reloadDatasets} />
      ) : showEmpty ? (
        <EmptyState onBrowseHub={goToHub} />
      ) : showFilteredEmpty ? (
        <div className="rounded-lg border border-dashed border-border p-8 text-center">
          <p className="text-sm text-ink-soft">No datasets match your filters.</p>
          <Button type="button" variant="outline" className="mt-3" onClick={resetFilters}>
            Reset filters
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
          {filteredDatasets.map((dataset) => (
            <DatasetCard
              key={dataset.id}
              dataset={dataset}
              onView={() => router.push(datasetHref(dataset.id))}
            />
          ))}
        </div>
      )}
        </>
      )}
    </div>
  );
}

function EmptyState({ onBrowseHub }: { onBrowseHub: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border bg-muted/20 px-6 py-16 text-center">
      <div className="mb-4 grid size-14 place-items-center rounded-full bg-primary-soft">
        <Database className="size-7 text-primary" />
      </div>
      <h2 className="text-lg font-semibold text-primary">No datasets yet</h2>
      <p className="mt-2 max-w-md text-sm text-ink-soft">
        Datasets appear here once they’re on the workspace disk — e.g. after a fine-tune pulls
        one from Hugging Face. Search the Get from Hugging Face tab, or use a dataset id directly in Fine-tune.
      </p>
      <div className="mt-6">
        <Button type="button" onClick={onBrowseHub}>
          <Download className="size-4" />
          Browse Hugging Face
        </Button>
      </div>
    </div>
  );
}
