"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { useResourceFetch } from "@/lib/use-resource-fetch";
import { fetchDatasets, seedDatasets } from "@/modules/datasets/services/datasets-service";
import { saveDatasetsToStorage } from "@/modules/datasets/lib/storage";
import type { Dataset } from "@/modules/datasets/types";

type DatasetsContextValue = {
  datasets: Dataset[];
  getDatasetById: (id: string) => Dataset | undefined;
  datasetsLoading: boolean;
  datasetsError: boolean;
  reloadDatasets: () => void;
};

const DatasetsContext = createContext<DatasetsContextValue | null>(null);

export function DatasetsProvider({ children }: { children: ReactNode }) {
  // Starts empty on the server AND in the browser: reading the localStorage cache during the first
  // render made the browser's HTML differ from the server's (React hydration error #418).
  const [datasets, setDatasets] = useState<Dataset[]>([]);

  // After hydration, paint the cached list until the real one lands. Declared before the fetch so a
  // fetched list always wins.
  useEffect(() => {
    const cached = seedDatasets();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage is only readable after hydration
    if (cached.length) setDatasets((prev) => (prev.length ? prev : cached));
  }, []);

  const {
    isLoading: datasetsLoading,
    isError: datasetsError,
    reload: reloadDatasets,
  } = useResourceFetch(setDatasets, fetchDatasets, { always: true });

  // Cache the real list to localStorage for an instant next-visit paint. Skip the first run, whose
  // empty list is only the placeholder, not data, so it would wipe the cache.
  const cacheReady = useRef(false);
  useEffect(() => {
    if (!cacheReady.current) {
      cacheReady.current = true;
      return;
    }
    saveDatasetsToStorage(datasets);
  }, [datasets]);

  const getDatasetById = useCallback(
    (id: string) => datasets.find((d) => d.id === id),
    [datasets]
  );

  const value = useMemo<DatasetsContextValue>(
    () => ({
      datasets,
      getDatasetById,
      datasetsLoading,
      datasetsError,
      reloadDatasets,
    }),
    [datasets, getDatasetById, datasetsLoading, datasetsError, reloadDatasets]
  );

  return (
    <DatasetsContext.Provider value={value}>{children}</DatasetsContext.Provider>
  );
}

export function useDatasets() {
  const ctx = useContext(DatasetsContext);
  if (!ctx) {
    throw new Error("useDatasets must be used within DatasetsProvider");
  }
  return ctx;
}
