import { describe, expect, it } from "vitest";

import { navGroups, searchNav } from "@/components/layout/nav";

const labels = (duo: boolean) => navGroups({ duo }).flatMap((g) => g.items.map((i) => i.label));

describe("navGroups", () => {
  it("lists the work in order, with Duo only when enabled", () => {
    expect(labels(false)).toEqual([
      "Dashboard",
      "Models",
      "Datasets",
      "Fine-tune",
      "Evaluate",
      "Prompts",
      "Playground",
      "Deploy",
      "Jobs",
      "Monitoring",
    ]);
    expect(labels(true).at(-1)).toBe("Semantic Duo");
  });

  it("has no duplicate destinations", () => {
    const hrefs = navGroups({ duo: true }).flatMap((g) => g.items.map((i) => i.href));
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });
});

describe("searchNav", () => {
  const groups = navGroups({ duo: false });
  it("finds pages by name and by their old menu names", () => {
    expect(searchNav(groups, "dep")[0].href).toBe("/deploy");
    expect(searchNav(groups, "generations").map((r) => r.href)).toEqual(["/evals"]);
    expect(searchNav(groups, "hub").map((r) => r.href)).toEqual(["/models", "/datasets"]);
    expect(searchNav(groups, "interact")[0].href).toBe("/playground");
    expect(searchNav(groups, "notes")[0].href).toBe("/notes");
  });
  it("returns nothing for an empty query", () => {
    expect(searchNav(groups, "  ")).toEqual([]);
  });
});
