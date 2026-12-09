/** Builds tar archives for tests (ustar headers, optionally base-256 sizes). Not used by the app. */
export function header(name: string, size: number | bigint, type = "0", opts: { base256?: boolean } = {}): Buffer {
  const h = Buffer.alloc(512);
  h.write(name, 0, "latin1");
  h.write("0000644\0", 100, "latin1");
  if (opts.base256) {
    let n = BigInt(size);
    h[124] = 0x80;
    for (let i = 135; i >= 125; i--) {
      h[i] = Number(n & BigInt(0xff));
      n >>= BigInt(8);
    }
  } else {
    h.write(BigInt(size).toString(8).padStart(11, "0") + "\0", 124, "latin1");
  }
  h.write("00000000000\0", 136, "latin1");
  h.write("        ", 148, "latin1");
  h.write(type, 156, "latin1");
  h.write("ustar\0" + "00", 257, "latin1");
  let sum = 0;
  for (const b of h) sum += b;
  h.write(sum.toString(8).padStart(6, "0") + "\0 ", 148, "latin1");
  return h;
}

export const pad = (n: number) => Buffer.alloc((512 - (n % 512)) % 512);
export const END = Buffer.alloc(1024);

export function tarOf(content: Buffer, extra: Buffer[] = [], hdr?: Buffer): Buffer {
  return Buffer.concat([...extra, hdr ?? header("model.gguf", content.length), content, pad(content.length), END]);
}

