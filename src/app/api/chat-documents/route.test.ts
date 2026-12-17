// @vitest-environment node
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST } from "@/app/api/chat-documents/route";
import { makePdf } from "@/lib/doc-test-helpers";

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "chat-doc-route-"));
  vi.stubEnv("RANTAI_DATA_DIR", dir);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(dir, { recursive: true, force: true });
});

const send = (file: File | null, headers: Record<string, string> = {}) => {
  const form = new FormData();
  if (file) form.set("file", file);
  return POST(new NextRequest("http://localhost/api/chat-documents", { method: "POST", body: form, headers }));
};
const pdfFile = (name = "sample.pdf") => new File([new Uint8Array(makePdf(["Hello from page one."]))], name, { type: "application/pdf" });

describe("POST /api/chat-documents", () => {
  it("extracts a PDF in memory and writes nothing to disk", async () => {
    const res = await send(pdfFile());
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const { document } = (await res.json()) as { document: Record<string, unknown> };
    expect(document).toMatchObject({ name: "sample.pdf", kind: "pdf", pages: 1, pagesRead: 1 });
    expect(String(document.text)).toContain("Hello from page one.");
    expect(document).not.toHaveProperty("sentChars");
    expect(await fs.readdir(dir)).toEqual([]);
  });

  it("answers the exact message for an unsupported file", async () => {
    const res = await send(new File([new Uint8Array([0x4d, 0x5a, 0, 1])], "evil.pdf"));
    expect(res.status).toBe(415);
    expect(((await res.json()) as { error: string }).error).toBe("This file type is not supported. Attach a PDF, Word (.docx), .txt or .md file.");
  });

  it("requires a multipart `file`", async () => {
    expect((await send(null)).status).toBe(400);
    const json = await POST(
      new NextRequest("http://localhost/api/chat-documents", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
    );
    expect(json.status).toBe(400);
    expect(((await json.json()) as { error: string }).error).toBe("multipart field `file` is required");
  });

  it("refuses a body whose content-length is over the limit, before reading it", async () => {
    const res = await send(pdfFile(), { "content-length": String(20 * 1024 * 1024) });
    expect(res.status).toBe(413);
    expect(((await res.json()) as { error: string }).error).toBe("This file is larger than 10 MB.");
  });

  it("refuses a file larger than the limit", async () => {
    vi.stubEnv("CHAT_MAX_DOC_BYTES", "100");
    const res = await send(new File([new Uint8Array(200).fill(97)], "big.txt"));
    expect(res.status).toBe(413);
  });
});

describe("POST /api/chat-documents in the demo build", () => {
  beforeEach(() => vi.stubEnv("NEXT_PUBLIC_DEMO_MODE", "true"));

  it("caps a file at 4 MB", async () => {
    const res = await send(new File([new Uint8Array(5 * 1024 * 1024).fill(97)], "big.txt"));
    expect(res.status).toBe(413);
    expect(((await res.json()) as { error: string }).error).toContain("larger than 4 MB");
  });

  it("still extracts a small file (it writes nothing, so the demo allows it)", async () => {
    const res = await send(pdfFile());
    expect(res.status).toBe(200);
    expect(await fs.readdir(dir)).toEqual([]);
  });
});
