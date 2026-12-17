import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";

import { DOCM_MAIN_TYPE, DOCX_SAMPLE_BODY, makeDocx } from "@/lib/doc-test-helpers";
import { DocxError, docxEntries, isWordprocessingDocx, ooxmlToText, readDocumentXml } from "@/lib/docx-text";

const para = (inner: string) => `<w:p><w:r>${inner}</w:r></w:p>`;

describe("ooxmlToText", () => {
  it("turns headings, lists and tables into Markdown-ish text and skips deleted text and field codes", () => {
    const t = ooxmlToText(DOCX_SAMPLE_BODY);
    expect(t).toContain("# Quarterly report");
    expect(t).toContain("- First point");
    expect(t).toContain("- Second point");
    expect(t).toContain("| Name | Score |");
    expect(t).toContain("| --- | --- |");
    expect(t).toContain("| Ana | 91 |");
    expect(t).toContain("Done.");
    expect(t).not.toContain("REMOVED");
    expect(t).not.toContain("HYPERLINK");
  });

  it("decodes entities, tabs and line breaks", () => {
    const t = ooxmlToText(para(`<w:t>R&amp;D &lt;x&gt; &#65;&#x42;</w:t><w:tab/><w:t>b</w:t><w:br/><w:t>c</w:t>`));
    expect(t).toBe("R&D <x> AB\tb\nc");
  });

  it("does not treat paragraph tab stops as tabs and ignores a list with numId 0", () => {
    const xml = `<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs><w:numPr><w:numId w:val="0"/></w:numPr></w:pPr><w:r><w:t>plain</w:t></w:r></w:p>`;
    expect(ooxmlToText(xml)).toBe("plain");
  });

  it("flattens a nested table into its cell and escapes a pipe", () => {
    const inner = `<w:tbl><w:tr><w:tc><w:p><w:r><w:t>in</w:t></w:r></w:p></w:tc></w:tr></w:tbl>`;
    const xml = `<w:tbl><w:tr><w:tc><w:p><w:r><w:t>a|b</w:t></w:r></w:p>${inner}</w:tc></w:tr></w:tbl>`;
    const t = ooxmlToText(xml);
    expect(t).toContain("| a\\|b in |");
  });

  it("reads mc:Choice text once, not its Fallback copy", () => {
    const xml = `<w:p><mc:AlternateContent><mc:Choice><w:r><w:t>box</w:t></w:r></mc:Choice><mc:Fallback><w:r><w:t>box</w:t></w:r></mc:Fallback></mc:AlternateContent></w:p>`;
    expect(ooxmlToText(xml)).toBe("box");
  });
});

describe("isWordprocessingDocx", () => {
  it("tells a docx from a macro-enabled one and from other zips", () => {
    expect(isWordprocessingDocx(makeDocx(DOCX_SAMPLE_BODY))).toBe("docx");
    expect(isWordprocessingDocx(makeDocx(DOCX_SAMPLE_BODY, { contentType: DOCM_MAIN_TYPE }))).toBe("docm");
    const xlsxLike = zipSync({ "[Content_Types].xml": strToU8("<Types/>"), "xl/workbook.xml": strToU8("<x/>") });
    expect(isWordprocessingDocx(xlsxLike)).toBeNull();
    expect(isWordprocessingDocx(strToU8("not a zip at all"))).toBeNull();
  });

  it("lists entries without inflating them", () => {
    expect(docxEntries(makeDocx("")).sort()).toEqual(["[Content_Types].xml", "_rels/.rels", "word/document.xml"]);
  });
});

describe("readDocumentXml", () => {
  it("refuses a document.xml that inflates past the cap (zip bomb)", () => {
    const bomb = makeDocx("a".repeat(10 * 1024));
    expect(() => readDocumentXml(bomb, 1024)).toThrow(DocxError);
    try {
      readDocumentXml(bomb, 1024);
    } catch (e) {
      expect((e as DocxError).code).toBe("too-big");
    }
  });

  it("reads a normal document and reports a damaged zip", () => {
    expect(readDocumentXml(makeDocx("<w:p/>"))).toContain("<w:body><w:p/></w:body>");
    expect(() => readDocumentXml(strToU8("PK\u0003\u0004 truncated"))).toThrow(/damaged/);
  });
});
