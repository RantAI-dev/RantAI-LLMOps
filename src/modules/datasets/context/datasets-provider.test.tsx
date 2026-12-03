import { act, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { saveDatasetsToStorage, loadDatasetsFromStorage } from "@/modules/datasets/lib/storage";
import { tlToDataset } from "@/modules/datasets/lib/from-tl";

const fetchDatasets = vi.fn();
vi.mock("@/modules/datasets/services/datasets-service", async (orig) => ({
  ...(await orig<typeof import("@/modules/datasets/services/datasets-service")>()),
  fetchDatasets: () => fetchDatasets(),
}));

import { DatasetsProvider, useDatasets } from "@/modules/datasets/context/datasets-provider";

const cached = tlToDataset({ id: "cached-ds", description: "", sizeMb: 1 }, "2026-12-01T00:00:00.000Z");

function Count() {
  const { datasets } = useDatasets();
  return <span data-testid="n">{datasets.map((d) => d.id).join(",") || "none"}</span>;
}

describe("DatasetsProvider", () => {
  beforeEach(() => {
    window.localStorage.clear();
    saveDatasetsToStorage([cached]);
  });
  afterEach(() => fetchDatasets.mockReset());

  it("renders the same first HTML as the server, even with a cached list", () => {
    fetchDatasets.mockReturnValue(new Promise(() => {}));
    const html = renderToString(
      <DatasetsProvider>
        <Count />
      </DatasetsProvider>
    );
    expect(html).toContain(">none<");
  });

  it("paints the cached list after hydration, and keeps the cache while the fetch is pending", async () => {
    fetchDatasets.mockReturnValue(new Promise(() => {}));
    render(
      <DatasetsProvider>
        <Count />
      </DatasetsProvider>
    );
    expect(await screen.findByText("cached-ds")).toBeInTheDocument();
    expect(loadDatasetsFromStorage([]).map((d) => d.id)).toEqual(["cached-ds"]);
  });

  it("lets the fetched list replace the cache", async () => {
    let resolve: (v: unknown) => void = () => {};
    fetchDatasets.mockReturnValue(new Promise((r) => (resolve = r)));
    render(
      <DatasetsProvider>
        <Count />
      </DatasetsProvider>
    );
    await screen.findByText("cached-ds");
    const fresh = tlToDataset({ id: "fresh-ds", description: "", sizeMb: 2 }, "2026-12-03T00:00:00.000Z");
    await act(async () => resolve([fresh]));
    expect(screen.getByTestId("n")).toHaveTextContent("fresh-ds");
    expect(loadDatasetsFromStorage([]).map((d) => d.id)).toEqual(["fresh-ds"]);
  });
});
