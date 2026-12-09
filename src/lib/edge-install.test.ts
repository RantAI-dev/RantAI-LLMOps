// @vitest-environment node
import { describe, expect, it } from "vitest";

import { DEFAULT_PEREGRINE_IMAGE, peregrineVersionFromImage } from "@/lib/engine-deployer-types";
import { buildInstallCommands, INSTALL_WARNING } from "@/lib/edge-install";

const HF = { kind: "hf" as const, repo: "Qwen/Qwen2.5-0.5B-Instruct-GGUF", file: "qwen2.5-0.5b-instruct-q4_k_m.gguf" };
const EXPORT = { kind: "export" as const, url: "https://llmops.example/api/edge/artifacts/download?tag=rantai-ask-ab12cd34&quant=q4_k_m&exp=1&sig=abc", tag: "rantai-ask-ab12cd34", quant: "q4_k_m" };
const base = { threads: 4, port: 8201, version: "0.4.2" };

describe("buildInstallCommands", () => {
  it("binary + Hugging Face: installer at the pinned version, then serve the hf: reference in the background", () => {
    const c = buildInstallCommands({ model: HF, method: "binary", ...base });
    expect(c.commands.split("\n")).toEqual([
      "curl -fsSL https://peregrine.rantai.dev/install.sh | sh -s -- --version v0.4.2",
      "peregrine serve -m hf:Qwen/Qwen2.5-0.5B-Instruct-GGUF/qwen2.5-0.5b-instruct-q4_k_m.gguf --host 0.0.0.0 --port 8201 -t 4 --background",
    ]);
    expect(c.verify).toBe("curl http://<host>:8201/health");
    expect(c.warning).toBe(INSTALL_WARNING);
    expect(c.warning).toMatch(/no authentication/);
    expect(c.bench).toBe(
      "peregrine bench -m hf:Qwen/Qwen2.5-0.5B-Instruct-GGUF/qwen2.5-0.5b-instruct-q4_k_m.gguf --json --threads 4 --prompt-tokens 512 --tokens 128"
    );
  });

  it("Docker + Hugging Face: image flags go before the image, serve flags after it, cache in the mount", () => {
    const c = buildInstallCommands({ model: HF, method: "docker", ...base, port: 9000 });
    expect(c.commands).toContain("mkdir -p peregrine-models");
    expect(c.commands).toContain("docker run -d --name peregrine --restart unless-stopped -p 9000:9000");
    expect(c.commands).toContain('--user "$(id -u):$(id -g)"');
    expect(c.commands).toContain('-v "$PWD/peregrine-models:/models"');
    expect(c.commands).toContain("-e PEREGRINE_CACHE_DIR=/models/.cache");
    const run = c.commands.split("\n").join(" ");
    expect(run.indexOf("ghcr.io/rantai-dev/peregrine:0.4.2")).toBeGreaterThan(run.indexOf("--user"));
    expect(run.indexOf("-m hf:")).toBeGreaterThan(run.indexOf("ghcr.io/rantai-dev/peregrine:0.4.2"));
    expect(c.commands).toContain("-m hf:Qwen/Qwen2.5-0.5B-Instruct-GGUF/qwen2.5-0.5b-instruct-q4_k_m.gguf --host 0.0.0.0 --port 9000 -t 4");
    expect(c.bench).toContain("--entrypoint /usr/local/bin/peregrine ghcr.io/rantai-dev/peregrine:0.4.2");
    expect(c.bench).toContain("bench -m hf:");
  });

  it("export + binary: downloads the signed link to model.gguf first", () => {
    const c = buildInstallCommands({ model: EXPORT, method: "binary", ...base });
    const lines = c.commands.split("\n");
    expect(lines[0]).toBe(`curl -fL -o model.gguf '${EXPORT.url}'`);
    expect(lines[2]).toBe("peregrine serve -m ./model.gguf --host 0.0.0.0 --port 8201 -t 4 --background");
  });

  it("export + Docker: downloads into the folder that is mounted at /models", () => {
    const c = buildInstallCommands({ model: EXPORT, method: "docker", ...base });
    expect(c.commands).toContain(`curl -fL -o peregrine-models/model.gguf '${EXPORT.url}'`);
    expect(c.commands).toContain("-m /models/model.gguf --host 0.0.0.0");
    expect(c.commands).not.toContain("hf:");
  });

  it("takes the version with or without a leading v", () => {
    expect(buildInstallCommands({ model: HF, method: "binary", ...base, version: "v0.5.0" }).commands).toContain("--version v0.5.0");
    expect(buildInstallCommands({ model: HF, method: "docker", ...base, version: "v0.5.0" }).commands).toContain("peregrine:0.5.0");
  });

  it("refuses anything that could break out of the command", () => {
    expect(() => buildInstallCommands({ model: { kind: "hf", repo: "a/b; rm -rf /", file: "x.gguf" }, method: "binary", ...base })).toThrow();
    expect(() => buildInstallCommands({ model: { ...HF, file: "../x.gguf" }, method: "binary", ...base })).toThrow();
    expect(() => buildInstallCommands({ model: { ...EXPORT, url: "https://x/y' ; id #" }, method: "binary", ...base })).toThrow();
    expect(() => buildInstallCommands({ model: HF, method: "binary", ...base, version: "latest; id" })).toThrow();
    expect(() => buildInstallCommands({ model: HF, method: "binary", ...base, threads: 0 })).toThrow();
    expect(() => buildInstallCommands({ model: HF, method: "binary", ...base, port: 70000 })).toThrow();
  });
});

describe("peregrineVersionFromImage", () => {
  it("names the released version, never a local build tag", () => {
    expect(peregrineVersionFromImage("ghcr.io/rantai-dev/peregrine:0.4.2")).toBe("0.4.2");
    expect(peregrineVersionFromImage("ghcr.io/rantai-dev/peregrine:v0.5.1")).toBe("0.5.1");
    expect(peregrineVersionFromImage("rantai-peregrine:fix1")).toBe("0.4.2");
    expect(peregrineVersionFromImage("rantai-peregrine")).toBe("0.4.2");
    expect(peregrineVersionFromImage(null)).toBe(DEFAULT_PEREGRINE_IMAGE.split(":")[1]);
  });
});
