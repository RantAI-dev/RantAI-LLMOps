import { describe, expect, it } from "vitest";

import { hasMarkdownTable, markdownTables } from "@/modules/playground/lib/markdown-ast";

describe("markdownTables", () => {
  it("finds every table in order, also one inside a list item, with alignment", () => {
    const md = [
      "Intro",
      "",
      "| Name | Score |",
      "|:--|--:|",
      "| Ana | 91 |",
      "| Budi | 87 |",
      "",
      "- item",
      "",
      "  | A | B |",
      "  |:-:|---|",
      "  | 1 | 2 |",
    ].join("\n");
    const tables = markdownTables(md);
    expect(tables).toHaveLength(2);
    expect(tables[0]).toEqual({
      header: ["Name", "Score"],
      rows: [
        ["Ana", "91"],
        ["Budi", "87"],
      ],
      align: ["left", "right"],
    });
    expect(tables[1].header).toEqual(["A", "B"]);
    expect(tables[1].align).toEqual(["center", null]);
  });

  it("does not take a pipe in prose or a table inside a code fence for a table", () => {
    expect(hasMarkdownTable("a | b")).toBe(false);
    expect(hasMarkdownTable("| a | b |\n|---|---|\n| 1 | 2 |")).toBe(true);
    expect(hasMarkdownTable("```\n| a | b |\n|---|---|\n| 1 | 2 |\n```")).toBe(false);
    expect(hasMarkdownTable("plain text")).toBe(false);
  });

  it("flattens inline formatting in cells to text", () => {
    const [t] = markdownTables("| **Name** | `code` |\n|---|---|\n| **91** | _x_ and [link](https://a.b) |");
    expect(t.header).toEqual(["Name", "code"]);
    expect(t.rows[0]).toEqual(["91", "x and link"]);
  });
});
