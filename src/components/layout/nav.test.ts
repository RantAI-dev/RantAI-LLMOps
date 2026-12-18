import { describe, expect, it } from "vitest";

import { LEARN_NAV, navGroups, searchNav, SETTINGS_NAV } from "@/components/layout/nav";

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
    const hrefs = [...navGroups({ duo: true }).flatMap((g) => g.items.map((i) => i.href)), LEARN_NAV.href, SETTINGS_NAV.href];
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });

  it("pins Learn outside the workflow groups", () => {
    expect(labels(true)).not.toContain("Learn");
    expect(LEARN_NAV).toMatchObject({ label: "Learn", href: "/learn" });
  });
});

describe("searchNav", () => {
  const groups = navGroups({ duo: false });
  it("finds pages by name and by their old menu names", () => {
    expect(searchNav(groups, "dep")[0].href).toBe("/deploy");
    expect(searchNav(groups, "generations").map((r) => r.href)).toEqual(["/evals"]);
    expect(searchNav(groups, "hub").map((r) => r.href)).toEqual(["/models", "/datasets"]);
    expect(searchNav(groups, "interact")[0].href).toBe("/playground");
    expect(searchNav(groups, "notes")).toEqual([]);
  });
  it("finds the course by what it teaches", () => {
    expect(searchNav(groups, "course")[0].href).toBe("/learn");
    expect(searchNav(groups, "learn")[0].href).toBe("/learn");
    expect(searchNav(groups, "transformer").map((r) => r.href)).toEqual(["/learn"]);
  });
  it("returns nothing for an empty query", () => {
    expect(searchNav(groups, "  ")).toEqual([]);
  });
});
