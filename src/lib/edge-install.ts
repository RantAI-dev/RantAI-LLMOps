/**
 * One-line commands to put a model on another machine with Peregrine: the binary (Linux/macOS) or the Docker
 * image, for a Hugging Face GGUF or for a fine-tune export fetched through a signed link. Pure strings.
 *
 * The Docker shapes follow docs/docker.md in the Peregrine repo: the image's entrypoint is
 * `peregrine serve`, so everything after the image name is a `serve` flag; `-m` takes a file under the mounted
 * /models or an `hf:` reference. The image runs as uid 65532 with no home directory, so an `hf:` download needs a
 * writable cache (PEREGRINE_CACHE_DIR inside the mount) and the container runs as the caller's own uid so it can
 * write there.
 */
import { DEFAULT_PEREGRINE_IMAGE } from "@/lib/engine-deployer-types";

export type InstallModel =
  | { kind: "hf"; repo: string; file: string }
  | { kind: "export"; url: string; tag: string; quant: string };

export type InstallMethod = "binary" | "docker";

export type InstallCommands = {
  /** The whole sequence, ready to paste into a shell. */
  commands: string;
  /** Checks the server answers once it is up. */
  verify: string;
  /** Measures the same model on that machine; paste the JSON it prints back into LLMOps. */
  bench: string;
  warning: string;
  version: string;
};

const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const FILE_RE = /^[A-Za-z0-9_./-]+\.gguf$/i;
const IMAGE_REPO = DEFAULT_PEREGRINE_IMAGE.split(":")[0];

export const INSTALL_WARNING =
  "Peregrine has no authentication. Keep the port on a private network or behind a reverse proxy.";

const shQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** `0.4.2` or `v0.4.2` -> both spellings. */
function versionParts(version: string): { plain: string; tag: string } {
  const plain = version.trim().replace(/^v/, "");
  if (!/^\d+\.\d+\.\d+$/.test(plain)) throw new Error("version must look like 0.4.2");
  return { plain, tag: `v${plain}` };
}

export function buildInstallCommands(input: {
  model: InstallModel;
  method: InstallMethod;
  threads: number;
  port: number;
  version: string;
  /** Benchmark settings for the printed bench command. */
  promptTokens?: number;
  tokens?: number;
}): InstallCommands {
  const { model, method, threads, port } = input;
  if (!Number.isInteger(threads) || threads < 1 || threads > 256) throw new Error("threads must be a whole number from 1 to 256");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("port must be between 1 and 65535");
  const { plain, tag } = versionParts(input.version);
  const prompt = input.promptTokens ?? 512;
  const tokens = input.tokens ?? 128;

  let ref: string; // what `-m` gets on the target machine
  const prelude: string[] = [];
  if (model.kind === "hf") {
    if (!REPO_RE.test(model.repo) || !FILE_RE.test(model.file) || model.file.includes("..") || model.file.startsWith("/")) {
      throw new Error("model is not a valid Hugging Face GGUF");
    }
    ref = `hf:${model.repo}/${model.file}`;
  } else {
    if (!/^https?:\/\/[^\s']+$/.test(model.url)) throw new Error("export link is not a valid URL");
    // The binary reads ./model.gguf; Docker reads it from the mounted folder.
    prelude.push(
      method === "docker"
        ? `mkdir -p peregrine-models && curl -fL -o peregrine-models/model.gguf ${shQuote(model.url)}`
        : `curl -fL -o model.gguf ${shQuote(model.url)}`
    );
    ref = method === "docker" ? "/models/model.gguf" : "./model.gguf";
  }

  const dockerBase = [
    `--user "$(id -u):$(id -g)"`,
    `-v "$PWD/peregrine-models:/models"`,
    `-e PEREGRINE_CACHE_DIR=/models/.cache`,
  ];
  const image = `${IMAGE_REPO}:${plain}`;
  const lines: string[] = [];
  let bench: string;
  if (method === "binary") {
    lines.push(...prelude);
    lines.push(`curl -fsSL https://peregrine.rantai.dev/install.sh | sh -s -- --version ${tag}`);
    lines.push(`peregrine serve -m ${ref} --host 0.0.0.0 --port ${port} -t ${threads} --background`);
    bench = `peregrine bench -m ${ref} --json --threads ${threads} --prompt-tokens ${prompt} --tokens ${tokens}`;
  } else {
    if (model.kind === "hf") lines.push("mkdir -p peregrine-models");
    lines.push(...prelude);
    lines.push(
      [
        `docker run -d --name peregrine --restart unless-stopped -p ${port}:${port}`,
        ...dockerBase.map((l) => `  ${l}`),
        `  ${image}`,
        `  -m ${ref} --host 0.0.0.0 --port ${port} -t ${threads}`,
      ].join(" \\\n")
    );
    bench = [
      `docker run --rm`,
      ...dockerBase.map((l) => `  ${l}`),
      `  --entrypoint /usr/local/bin/peregrine ${image}`,
      `  bench -m ${ref} --json --threads ${threads} --prompt-tokens ${prompt} --tokens ${tokens}`,
    ].join(" \\\n");
  }
  return {
    commands: lines.join("\n"),
    verify: `curl http://<host>:${port}/health`,
    bench,
    warning: INSTALL_WARNING,
    version: plain,
  };
}
