/**
 * A minimal, write-only .xlsx (SpreadsheetML) for the tables of a reply, one sheet per table. Text and
 * number cells only: cells are inline strings or plain numbers and NO `<f>` formula is ever written, so
 * `=HYPERLINK(...)` or `=cmd|...` in a model reply stays text. Built on fflate (already a dependency).
 */
import { strToU8, zipSync } from "fflate";

import type { MdTable } from "@/modules/playground/lib/markdown-ast";

/** Excel's limit for the text of one cell. */
const MAX_CELL_CHARS = 32_767;

/** Characters XML 1.0 cannot hold (control characters, U+FFFE/U+FFFF, lone surrogates) are dropped. */
const INVALID_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

/** `s` without the characters XML 1.0 cannot hold (a Word or Excel file that has one is "unreadable"). */
export function stripInvalidXml(s: string): string {
  return s.replace(INVALID_XML, "");
}

export function xmlEscape(s: string): string {
  return stripInvalidXml(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** 0 -> A, 25 -> Z, 26 -> AA, 701 -> ZZ, 702 -> AAA. */
export function columnName(i: number): string {
  let n = i;
  let s = "";
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

export function sheetNames(count: number): string[] {
  return Array.from({ length: count }, (_, i) => `Table ${i + 1}`);
}

const PLAIN_NUMBER = /^-?(\d{1,15})(\.\d+)?$/;
const GROUPED_NUMBER = /^-?\d{1,3}(,\d{3})+(\.\d+)?$/;

/**
 * Plain numbers become numeric cells (`91`, `-3.5`, `1,234.5`); everything else stays text: `007`, `12%`,
 * `1.234,5`, dates, anything with letters.
 */
export function cellValue(s: string): { t: "n"; v: string } | { t: "s"; v: string } {
  const plain = PLAIN_NUMBER.exec(s);
  if (plain) {
    const int = plain[1];
    return int.length > 1 && int.startsWith("0") ? { t: "s", v: s } : { t: "n", v: s };
  }
  if (GROUPED_NUMBER.test(s)) return { t: "n", v: s.replace(/,/g, "") };
  return { t: "s", v: s };
}

const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const NS_R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS_PKG_REL = "http://schemas.openxmlformats.org/package/2006/relationships";
const XML_HEAD = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;

function sheetXml(t: MdTable, selected: boolean): string {
  const width = Math.max(t.header.length, ...t.rows.map((r) => r.length), 1);
  const grid = [t.header, ...t.rows].map((r) => Array.from({ length: width }, (_, c) => (r[c] ?? "").slice(0, MAX_CELL_CHARS)));
  const widths = Array.from({ length: width }, (_, c) => Math.min(60, Math.max(8, Math.max(...grid.map((r) => r[c].length)) + 2)));
  const rows = grid
    .map((cells, r) => {
      const out = cells.map((text, c) => {
        if (text === "") return "";
        const ref = `${columnName(c)}${r + 1}`;
        if (r > 0) {
          const v = cellValue(text);
          if (v.t === "n") return `<c r="${ref}"><v>${v.v}</v></c>`;
        }
        const style = r === 0 ? ` s="1"` : "";
        return `<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${xmlEscape(text)}</t></is></c>`;
      });
      return `<row r="${r + 1}">${out.join("")}</row>`;
    })
    .join("");
  const cols = widths.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`).join("");
  return (
    `${XML_HEAD}<worksheet xmlns="${NS}">` +
    `<sheetViews><sheetView workbookViewId="0"${selected ? ` tabSelected="1"` : ""}>` +
    `<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft"/></sheetView></sheetViews>` +
    `<sheetFormatPr defaultRowHeight="15"/><cols>${cols}</cols><sheetData>${rows}</sheetData></worksheet>`
  );
}

const STYLES_XML =
  `${XML_HEAD}<styleSheet xmlns="${NS}">` +
  `<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>` +
  `<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>` +
  `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
  `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
  `<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
  `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>` +
  `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

/** The workbook as bytes: one sheet (`Table 1`, `Table 2`, ...) per table, a bold frozen header row. */
export function buildTablesXlsx(tables: MdTable[], meta: { title: string; created: Date }): Uint8Array {
  const names = sheetNames(tables.length);
  const sheetTypes = names
    .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
    .join("");
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(
      `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
        `${sheetTypes}` +
        `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
        `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
    ),
    "_rels/.rels": strToU8(
      `${XML_HEAD}<Relationships xmlns="${NS_PKG_REL}">` +
        `<Relationship Id="rId1" Type="${NS_R}/officeDocument" Target="xl/workbook.xml"/>` +
        `<Relationship Id="rId2" Type="${NS_PKG_REL}/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
    ),
    "docProps/core.xml": strToU8(
      `${XML_HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
        `<dc:title>${xmlEscape(meta.title)}</dc:title><dc:creator>RantAI LLMOps</dc:creator>` +
        `<dcterms:created xsi:type="dcterms:W3CDTF">${meta.created.toISOString().replace(/\.\d{3}Z$/, "Z")}</dcterms:created></cp:coreProperties>`,
    ),
    "xl/workbook.xml": strToU8(
      `${XML_HEAD}<workbook xmlns="${NS}" xmlns:r="${NS_R}"><sheets>` +
        names.map((n, i) => `<sheet name="${xmlEscape(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("") +
        `</sheets></workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      `${XML_HEAD}<Relationships xmlns="${NS_PKG_REL}">` +
        names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${NS_R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("") +
        `<Relationship Id="rId${names.length + 1}" Type="${NS_R}/styles" Target="styles.xml"/></Relationships>`,
    ),
    "xl/styles.xml": strToU8(STYLES_XML),
  };
  tables.forEach((t, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(sheetXml(t, i === 0));
  });
  return zipSync(files, { level: 6 });
}
