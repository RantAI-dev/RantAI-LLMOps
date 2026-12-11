// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { TTS_SERVER_PY } from "@/lib/tts-server-script";

describe("embedded TTS server script", () => {
  it("the embedded TTS server script matches docker/speech/tts_server.py", () => {
    const file = readFileSync(join(process.cwd(), "docker/speech/tts_server.py"), "utf8");
    // If this fails, run: node scripts/gen-tts-server-script.mjs
    expect(TTS_SERVER_PY).toBe(file);
  });

  it("fits in one environment variable and one argument (128 KB each on Linux)", () => {
    expect(Buffer.byteLength(TTS_SERVER_PY)).toBeLessThan(100_000);
  });
});
