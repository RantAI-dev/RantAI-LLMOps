/**
 * Pull the content of the first regular file out of a tar stream, chunk by chunk, without buffering it.
 * `docker cp` (the Docker archive API) answers with a tar holding the one requested file; this strips the tar
 * framing so the file can be streamed on as a download. Reads ustar, PAX (`size=` for files over 8 GiB, which a
 * large f16 export can be) and GNU base-256 sizes; long-name entries are skipped.
 */
const BLOCK = 512;

function parseSize(h: Buffer): number {
  if (h[124] & 0x80) {
    // GNU base-256: big-endian binary in the field, top bit of the first byte flags it.
    let n = h[124] & 0x7f;
    for (let i = 125; i < 136; i++) n = n * 256 + h[i];
    return n;
  }
  const text = h.subarray(124, 136).toString("latin1").replace(/\0.*$/, "").trim();
  if (!/^[0-7]*$/.test(text)) throw new Error("Corrupt tar header (size)");
  return text ? parseInt(text, 8) : 0;
}

function parsePaxSize(data: Buffer): number | null {
  // Records are "<len> <key>=<value>\n", len counting the whole record.
  const text = data.toString("utf8");
  const m = /(?:^|\n)\d+ size=(\d+)\n/.exec(text);
  return m ? Number(m[1]) : null;
}

type Mode = "header" | "collect" | "skip" | "file" | "done";

export class TarFileExtractor {
  private mode: Mode = "header";
  private hdr = Buffer.alloc(BLOCK);
  private hdrFill = 0;
  private remaining = 0; // bytes left in the current collect/skip/file section
  private padAfter = 0;
  private collected: Buffer[] = [];
  private collectKind: "pax" | null = null;
  private nextPaxSize: number | null = null;
  /** Declared size of the file being passed through (known once its header is read). */
  fileSize: number | null = null;
  /** Bytes of the file passed on so far. */
  delivered = 0;

  constructor(private readonly onData: (chunk: Buffer) => void) {}

  get done(): boolean {
    return this.mode === "done";
  }

  /** True when the whole file was delivered. */
  get complete(): boolean {
    return this.fileSize !== null && this.delivered === this.fileSize;
  }

  push(input: Buffer): void {
    let buf = input;
    while (buf.length > 0 && this.mode !== "done") {
      if (this.mode === "header") {
        const take = Math.min(BLOCK - this.hdrFill, buf.length);
        buf.copy(this.hdr, this.hdrFill, 0, take);
        this.hdrFill += take;
        buf = buf.subarray(take);
        if (this.hdrFill === BLOCK) {
          this.hdrFill = 0;
          this.readHeader();
        }
      } else if (this.mode === "collect" || this.mode === "skip") {
        const take = Math.min(this.remaining, buf.length);
        if (this.mode === "collect") this.collected.push(Buffer.from(buf.subarray(0, take)));
        this.remaining -= take;
        buf = buf.subarray(take);
        if (this.remaining === 0) this.endSection();
      } else if (this.mode === "file") {
        const take = Math.min(this.remaining, buf.length);
        if (take > 0) {
          this.onData(buf.subarray(0, take));
          this.delivered += take;
        }
        this.remaining -= take;
        buf = buf.subarray(take);
        if (this.remaining === 0) this.mode = "done";
      }
    }
  }

  private endSection(): void {
    if (this.mode === "collect" && this.collectKind === "pax") {
      this.nextPaxSize = parsePaxSize(Buffer.concat(this.collected));
      this.collected = [];
      this.collectKind = null;
    }
    if (this.padAfter > 0) {
      this.mode = "skip";
      this.remaining = this.padAfter;
      this.padAfter = 0;
    } else {
      this.mode = "header";
    }
  }

  private readHeader(): void {
    if (this.hdr.every((b) => b === 0)) {
      this.mode = "done"; // end-of-archive marker
      return;
    }
    const type = String.fromCharCode(this.hdr[156] || 0x30);
    const size = parseSize(this.hdr);
    const pad = (BLOCK - (size % BLOCK)) % BLOCK;
    if (type === "0" || type === "7") {
      const real = this.nextPaxSize ?? size;
      this.nextPaxSize = null;
      this.fileSize = real;
      this.remaining = real;
      this.mode = real === 0 ? "done" : "file";
      return;
    }
    this.remaining = size;
    this.padAfter = pad;
    if (type === "x") {
      this.collectKind = "pax";
      this.mode = size > 0 ? "collect" : "header";
    } else {
      this.mode = size > 0 ? "skip" : "header"; // 'g', 'L', 'K', directories, links: nothing we need
    }
    if (this.remaining === 0 && this.padAfter === 0) this.mode = "header";
  }
}
