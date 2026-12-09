/**
 * Stream a fine-tune's GGUF export out of the Transformer Lab volume (runs inside `rantai-deployer`).
 *
 * The frontend has no Docker socket, so the file is read here: a helper container is CREATED (never started)
 * with the TL volume mounted read-only, and the Docker archive API (`docker cp`) streams the one file as a tar.
 * The tar framing is stripped on the fly (TarFileExtractor) and the file bytes go to the HTTP response with a
 * Content-Length, so a multi-GiB model is never held in memory. One download at a time: it is a long read of a
 * big file, and a second one would only compete with it. The lock is separate from the engine-operation mutex,
 * so a download never blocks a deploy.
 */
import type http from "node:http";

import { dockerArchiveStream, dockerAvailable, dockerCreate, dockerPull, dockerRemove } from "@/lib/docker-client";
import { DeployerError } from "@/lib/engine-deployer";
import { exportFileName, isExportQuant, isFineTuneTag } from "@/lib/export-names";
import { DEFAULT_TL_VOLUME, FETCH_IMAGE } from "@/lib/serve-peregrine-deployer";
import { TarFileExtractor } from "@/lib/tar-single-file";

let downloading = false;

export function _resetArtifactLockForTest() {
  downloading = false;
}

export async function streamFineTuneExport(
  tag: string,
  quant: string,
  req: http.IncomingMessage,
  res: http.ServerResponse
): Promise<void> {
  if (!dockerAvailable()) throw new DeployerError("Docker socket is not mounted in the deployer container.", 503);
  if (!isFineTuneTag(tag)) throw new DeployerError("tag must be an export tag like rantai-<name>-<job>", 400);
  if (!isExportQuant(quant)) throw new DeployerError("quant must be one of q8_0, f16, bf16, q4_k_m, q5_k_m", 400);
  if (downloading) throw new DeployerError("Another export download is in progress. Try again in a moment.", 409);
  downloading = true;
  const name = `rantai-export-dl-${Date.now().toString(36)}`;
  const file = exportFileName(tag, quant);
  try {
    const cfg = {
      Image: FETCH_IMAGE,
      Cmd: ["true"],
      HostConfig: { Binds: [`${DEFAULT_TL_VOLUME}:/tl:ro`], RestartPolicy: { Name: "no" } },
    };
    let created = await dockerCreate(name, cfg);
    if (created.status === 404) {
      await dockerPull(FETCH_IMAGE);
      created = await dockerCreate(name, cfg);
    }
    if (created.status >= 400) throw new DeployerError(`Could not prepare the export download (Docker ${created.status})`, 502);

    const upstream = await dockerArchiveStream(name, `/tl/rantai_merged/${tag}/${file}`);
    if (upstream.status === 404) {
      upstream.stream.resume();
      throw new DeployerError(`${tag} has no ${quant} export. Export it to that GGUF type first.`, 404);
    }
    if (upstream.status !== 200) {
      upstream.stream.resume();
      throw new DeployerError(`Could not read the export (Docker ${upstream.status})`, 502);
    }

    await new Promise<void>((resolve, reject) => {
      let headSent = false;
      const finish = (err?: Error) => {
        upstream.destroy();
        if (err) reject(err);
        else resolve();
      };
      const extractor = new TarFileExtractor((chunk) => {
        if (!headSent) {
          headSent = true;
          res.writeHead(200, {
            "Content-Type": "application/octet-stream",
            "Content-Length": String(extractor.fileSize),
            "Content-Disposition": `attachment; filename="${file}"`,
            "Cache-Control": "no-store",
          });
        }
        if (!res.write(chunk)) {
          upstream.stream.pause();
          res.once("drain", () => upstream.stream.resume());
        }
      });
      // The client went away: stop reading the volume.
      req.on("close", () => {
        if (!res.writableEnded) finish();
      });
      upstream.stream.on("data", (b: Buffer) => {
        try {
          extractor.push(b);
        } catch (err) {
          finish(err as Error);
          return;
        }
        if (extractor.done) {
          if (extractor.complete) {
            res.end();
            finish();
          } else {
            finish(new Error("The export file was empty or cut short"));
          }
        }
      });
      upstream.stream.on("end", () => {
        if (!extractor.complete) finish(new Error("The export stream ended before the whole file arrived"));
      });
      upstream.stream.on("error", (err) => finish(err));
    }).catch((err) => {
      if (!res.headersSent) throw err instanceof DeployerError ? err : new DeployerError(err instanceof Error ? err.message : "Export download failed", 502);
      res.destroy(); // mid-stream failure: cut the connection so the client sees a truncated download, not a short file
    });
  } finally {
    downloading = false;
    await dockerRemove(name).catch(() => {});
  }
}
