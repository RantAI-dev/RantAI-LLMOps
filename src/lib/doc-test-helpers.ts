/**
 * Test-only builders for document attachments: a minimal valid PDF, a minimal .docx, and a sample Word
 * body. Used by the unit tests and by the Playwright demo spec, so no binary fixtures are committed.
 */
import { strToU8, zipSync } from "fflate";

const escPdf = (s: string) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");

/**
 * A minimal valid PDF with one page per entry (Helvetica, one line of text each, correct xref offsets).
 * With `noText` the pages have no content stream at all, like a scanned PDF without a text layer.
 */
export function makePdf(pages: string[], opts: { noText?: boolean } = {}): Uint8Array {
  const objects: string[] = [];
  const fontNo = 3 + pages.length * 2;
  const kids = pages.map((_, i) => `${3 + i * 2} 0 R`).join(" ");
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`;
  pages.forEach((text, i) => {
    const pageNo = 3 + i * 2;
    const contentNo = pageNo + 1;
    if (opts.noText) {
      objects[pageNo] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << >> >>`;
      objects[contentNo] = "<< >>";
    } else {
      const stream = `BT /F1 12 Tf 72 720 Td (${escPdf(text)}) Tj ET`;
      objects[pageNo] =
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentNo} 0 R /Resources << /Font << /F1 ${fontNo} 0 R >> >> >>`;
      objects[contentNo] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
    }
  });
  objects[fontNo] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";

  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (let n = 1; n < objects.length; n++) {
    offsets[n] = out.length;
    out += `${n} 0 obj\n${objects[n]}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let n = 1; n < objects.length; n++) out += `${String(offsets[n]).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return strToU8(out);
}

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
export const DOCX_MAIN_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml";
export const DOCM_MAIN_TYPE = "application/vnd.ms-word.document.macroEnabled.main+xml";

/** A minimal .docx around `bodyXml` (the content of `<w:body>`). */
export function makeDocx(bodyXml: string, opts: { contentType?: string } = {}): Uint8Array {
  const type = opts.contentType ?? DOCX_MAIN_TYPE;
  return zipSync({
    "[Content_Types].xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${type}"/></Types>`,
    ),
    "_rels/.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    ),
    "word/document.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${W}"><w:body>${bodyXml}</w:body></w:document>`,
    ),
  });
}

const p = (text: string, pPr = "") => `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ""}<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
const cell = (text: string) => `<w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/></w:tcPr>${p(text)}</w:tc>`;
const row = (...cells: string[]) => `<w:tr>${cells.map(cell).join("")}</w:tr>`;

/** Heading1 "Quarterly report", a paragraph, two list items, a 3x2 table, a deleted run and a field instruction. */
export const DOCX_SAMPLE_BODY = [
  p("Quarterly report", `<w:pStyle w:val="Heading1"/>`),
  p("Sales grew in the third quarter."),
  p("First point", `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>`),
  p("Second point", `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>`),
  `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/></w:tblPr>${row("Name", "Score")}${row("Ana", "91")}${row("Budi", "87")}</w:tbl>`,
  `<w:p><w:del w:id="1" w:author="x"><w:r><w:delText>REMOVED</w:delText></w:r></w:del><w:r><w:instrText xml:space="preserve"> HYPERLINK "http://x" </w:instrText></w:r><w:r><w:t>Done.</w:t></w:r></w:p>`,
].join("");
