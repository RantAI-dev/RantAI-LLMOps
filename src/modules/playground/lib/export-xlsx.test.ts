// @vitest-environment node
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";

import { buildTablesXlsx, cellValue, columnName, sheetNames, xmlEscape } from "@/modules/playground/lib/export-xlsx";
import type { MdTable } from "@/modules/playground/lib/markdown-ast";

const created = new Date(Date.UTC(2026, 11, 17, 7, 5, 0));
const table = (header: string[], rows: string[][]): MdTable => ({ header, rows, align: header.map(() => null) });
const unzip = (b: Uint8Array) => Object.fromEntries(Object.entries(unzipSync(b)).map(([k, v]) => [k, strFromU8(v)]));

describe("buildTablesXlsx", () => {
  it("writes the package parts, a bold frozen header, numbers as numbers and the rest as text", () => {
    const files = unzip(buildTablesXlsx([table(["Name", "Score"], [["Ana", "91"], ["007", "12%"], ["x", "1.234,5"]])], { title: "T", created }));
    expect(Object.keys(files).sort()).toEqual([
      "[Content_Types].xml",
      "_rels/.rels",
      "docProps/core.xml",
      "xl/_rels/workbook.xml.rels",
      "xl/styles.xml",
      "xl/workbook.xml",
      "xl/worksheets/sheet1.xml",
    ]);
    expect(files["xl/workbook.xml"]).toContain('name="Table 1"');
    const sheet = files["xl/worksheets/sheet1.xml"];
    expect(sheet).toContain('state="frozen"');
    expect(sheet).toContain('<c r="A1" t="inlineStr" s="1"><is><t xml:space="preserve">Name</t></is></c>');
    expect(sheet).toMatch(/<c r="B2"><v>91<\/v><\/c>/);
    expect(sheet).toContain('<c r="A3" t="inlineStr"><is><t xml:space="preserve">007</t></is></c>');
    expect(sheet).toContain(">12%</t>");
    expect(sheet).toContain(">1.234,5</t>");
    expect(files["xl/styles.xml"]).toContain('<cellXfs count="2">');
    expect(files["docProps/core.xml"]).toContain("<dc:title>T</dc:title>");
    expect(files["docProps/core.xml"]).toContain("2026-12-17T07:05:00Z");
    expect(files["docProps/core.xml"]).toContain("<dc:creator>RantAI LLMOps</dc:creator>");
  });

  it("gives one uniquely named sheet per table and lists them all in the content types", () => {
    const t = table(["a"], [["1"]]);
    const files = unzip(buildTablesXlsx([t, t, t], { title: "T", created }));
    expect(sheetNames(3)).toEqual(["Table 1", "Table 2", "Table 3"]);
    const wb = files["xl/workbook.xml"];
    for (const n of sheetNames(3)) expect(wb).toContain(`name="${n}"`);
    expect(files["[Content_Types].xml"].match(/worksheets\/sheet\d\.xml/g)).toHaveLength(3);
    expect(files["xl/_rels/workbook.xml.rels"]).toContain('Target="styles.xml"');
    expect(Object.keys(files).filter((k) => k.startsWith("xl/worksheets/"))).toHaveLength(3);
  });

  it("never writes a formula: =HYPERLINK stays inline text", () => {
    const files = unzip(buildTablesXlsx([table(["h"], [['=HYPERLINK("http://x","y")'], ["=1+1"], ["@SUM(A1)"]])], { title: "T", created }));
    const sheet = files["xl/worksheets/sheet1.xml"];
    expect(sheet).not.toMatch(/<f[ >]/);
    expect(sheet).toContain("=HYPERLINK(&quot;http://x&quot;,&quot;y&quot;)");
    expect(sheet).toContain(">=1+1</t>");
  });

  it("escapes markup and drops control characters", () => {
    const files = unzip(buildTablesXlsx([table(["h\u0001"], [["a\u0007<b>&"]])], { title: "T\u0000", created }));
    const sheet = files["xl/worksheets/sheet1.xml"];
    expect(sheet).toContain("a&lt;b&gt;&amp;");
    expect(sheet).not.toMatch(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/);
    expect(files["docProps/core.xml"]).not.toMatch(/[\u0000-\u0008]/);
    expect(xmlEscape("lone\ud800 and ok 😀")).toBe("lone and ok 😀");
  });

  it("pads a ragged row to the table width and caps the text of a cell", () => {
    const files = unzip(buildTablesXlsx([table(["a", "b", "c"], [["1"], ["x".repeat(40_000), "2", "3", "4"]])], { title: "T", created }));
    const sheet = files["xl/worksheets/sheet1.xml"];
    expect(sheet).toContain('<c r="A2"><v>1</v></c></row>'); // only the cells it has; the rest stay empty
    expect(sheet).toContain('<c r="D3"><v>4</v></c>'); // a longer row widens the sheet
    expect(sheet).toContain('<col min="2" max="2" width="8" customWidth="1"/>'); // minimum width
    expect(sheet.match(/<col /g)).toHaveLength(4); // a column per cell of the widest row
    expect((sheet.match(/x+/g) ?? []).sort((a, b) => b.length - a.length)[0]).toHaveLength(32_767);
    expect(sheet).toContain('width="60"'); // widest column is capped
  });
});

describe("columnName / cellValue", () => {
  it("names columns like a spreadsheet", () => {
    expect([0, 25, 26, 51, 52, 701, 702].map(columnName)).toEqual(["A", "Z", "AA", "AZ", "BA", "ZZ", "AAA"]);
  });
  it("makes numbers only of plain numbers", () => {
    expect(cellValue("91")).toEqual({ t: "n", v: "91" });
    expect(cellValue("-3.5")).toEqual({ t: "n", v: "-3.5" });
    expect(cellValue("0")).toEqual({ t: "n", v: "0" });
    expect(cellValue("0.25")).toEqual({ t: "n", v: "0.25" });
    expect(cellValue("1,234.5")).toEqual({ t: "n", v: "1234.5" });
    for (const s of ["007", "12%", "1.234,5", "2026-12-17", "1e5", "", " 5", "1234567890123456", "abc"]) {
      expect(cellValue(s).t).toBe("s");
    }
  });
});
