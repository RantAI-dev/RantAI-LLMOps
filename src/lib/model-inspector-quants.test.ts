// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { decodeQuantValue, isDecoderSupported } from "./model-inspector";

/**
 * Reference values come from the official `gguf` Python package (llama.cpp gguf-py,
 * `gguf.quants.dequantize`, numpy float32) run over random block bytes with finite fp16
 * `d` / `dmin` in +-0.1. Fixture: src/lib/__fixtures__/gguf-quant-reference.json
 * (4 blocks per type, every position). A 300-block run per type matched with the same code.
 */
type Reference = Record<string, { blockBytes: number; elems: number; hex: string[]; expected: number[][] } | string>;
const fixture = JSON.parse(
  readFileSync(join(__dirname, "__fixtures__", "gguf-quant-reference.json"), "utf8")
) as Reference;

const TYPES = ["Q4_0", "Q4_1", "Q5_0", "Q5_1", "Q2_K", "Q3_K", "Q4_K", "Q5_K", "Q6_K"];

describe("GGUF quant decoders vs gguf-py reference", () => {
  for (const type of TYPES) {
    it(`${type} matches the reference at every position of every block`, () => {
      const ref = fixture[type];
      if (typeof ref === "string") throw new Error("fixture missing");
      expect(isDecoderSupported("GGUF v3", type)).toBe(true);
      expect(ref.hex).toHaveLength(4);
      ref.hex.forEach((hex, i) => {
        const block = Buffer.from(hex, "hex");
        expect(block.length).toBe(ref.blockBytes);
        const scale = Math.max(...ref.expected[i].map(Math.abs));
        for (let p = 0; p < ref.elems; p++) {
          // fp32 reference vs fp64 decode: allow 1e-6 of the block's largest magnitude
          const diff = Math.abs(decodeQuantValue(type, block, p) - ref.expected[i][p]);
          if (diff > 1e-6 * scale) throw new Error(`${type} block ${i} position ${p}: diff ${diff}`);
        }
      });
    });
  }

  it("keeps IQ* and intermediate Q8_1 / Q8_K unsupported", () => {
    for (const type of ["Q8_1", "Q8_K", "IQ4_XS", "IQ2_XXS"]) expect(isDecoderSupported("GGUF v3", type)).toBe(false);
  });
});
