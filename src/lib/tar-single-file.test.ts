// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { header, tarOf, pad, END } from "@/lib/tar-fixture";
import { TarFileExtractor } from "@/lib/tar-single-file";

function run(tar: Buffer, chunk: number): { out: Buffer; ex: TarFileExtractor } {
  const parts: Buffer[] = [];
  const ex = new TarFileExtractor((c) => parts.push(Buffer.from(c)));
  for (let i = 0; i < tar.length; i += chunk) ex.push(tar.subarray(i, i + chunk));
  return { out: Buffer.concat(parts), ex };
}

const content = Buffer.from(Array.from({ length: 1500 }, (_, i) => i % 251));

describe("TarFileExtractor", () => {
  it.each([1, 7, 100, 512, 513, 100000])("returns exactly the file content whatever the chunking (%i bytes)", (chunk) => {
    const { out, ex } = run(tarOf(content), chunk);
    expect(out.equals(content)).toBe(true);
    expect(ex.fileSize).toBe(1500);
    expect(ex.complete).toBe(true);
    expect(ex.done).toBe(true);
  });

  it("handles a file that is an exact multiple of the block size", () => {
    const c = Buffer.alloc(1024, 7);
    expect(run(tarOf(c), 300).out.equals(c)).toBe(true);
  });

  it("skips a directory entry and a GNU long-name entry before the file", () => {
    const longName = Buffer.from("some/long/name/".repeat(10) + "\0");
    const extra = [header("dir/", 0, "5"), header("././@LongLink", longName.length, "L"), longName, pad(longName.length)];
    const { out } = run(tarOf(content, extra), 200);
    expect(out.equals(content)).toBe(true);
  });

  it("uses the PAX size record when it overrides the header (files over 8 GiB)", () => {
    const rec = `${String(" size=1500\n".length + 2)} size=1500\n`;
    const record = Buffer.from(rec);
    const extra = [header("PaxHeader/model.gguf", record.length, "x"), record, pad(record.length)];
    // the real header carries a wrong (zero) size, as Go's writer does when the value only fits the PAX record
    const tar = Buffer.concat([...extra, header("model.gguf", 0), content, pad(content.length), END]);
    const { out, ex } = run(tar, 333);
    expect(out.equals(content)).toBe(true);
    expect(ex.fileSize).toBe(1500);
  });

  it("reads a GNU base-256 size", () => {
    const { out } = run(tarOf(content, [], header("model.gguf", content.length, "0", { base256: true })), 97);
    expect(out.equals(content)).toBe(true);
  });

  it("reports a stream that ends early as incomplete", () => {
    const tar = tarOf(content);
    const { out, ex } = run(tar.subarray(0, 512 + 700), 200);
    expect(out.length).toBe(700);
    expect(ex.complete).toBe(false);
    expect(ex.fileSize).toBe(1500);
  });

  it("stops at the end-of-archive marker with no file", () => {
    const ex = new TarFileExtractor(() => {});
    ex.push(END);
    expect(ex.done).toBe(true);
    expect(ex.complete).toBe(false);
  });

  it("ignores trailing bytes after the file", () => {
    const { out } = run(Buffer.concat([tarOf(content), Buffer.from("garbage")]), 400);
    expect(out.equals(content)).toBe(true);
  });

  it("throws on a corrupt size field", () => {
    const h = header("model.gguf", 5);
    h.write("zzzzzzzzzzz\0", 124, "latin1");
    expect(() => run(Buffer.concat([h, content]), 512)).toThrow(/Corrupt/);
  });
});

describe("TarFileExtractor against real tar output", () => {
  for (const format of ["ustar", "gnu", "pax"]) {
    it(`reads an archive made by tar --format=${format}`, () => {
      const dir = mkdtempSync(join(tmpdir(), "tarx-"));
      try {
        writeFileSync(join(dir, "model.gguf"), content);
        const tar = execFileSync("tar", [`--format=${format}`, "-C", dir, "-cf", "-", "model.gguf"], { maxBuffer: 1 << 20 });
        expect(run(tar, 4096).out.equals(content)).toBe(true);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }
});
