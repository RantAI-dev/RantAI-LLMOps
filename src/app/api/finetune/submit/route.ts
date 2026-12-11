import type { NextRequest } from "next/server";

import { decisionParamProblems } from "@/lib/decision-schema";
import { DatasetInputError, fetchLocalDatasets, submitFinetune, type SubmitFinetuneParams } from "@/lib/finetune";
import { ensureHfDecisionDataset, isHfDatasetId } from "@/lib/decision-hf";
import { getGpuStatus } from "@/lib/gpu-metrics";
import { getHfToken } from "@/lib/settings-store";
import { asrBaseProblem, asrParamProblems } from "@/lib/asr-base";
import { isVitsTtsBase, vitsParamProblems } from "@/lib/tts-base";
import { visionBaseProblem, visionDatasetRefProblem, visionParamProblems } from "@/lib/vision-base";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Dataset download (if needed) + task setup can take a little while.
export const maxDuration = 300; // Vercel Hobby caps serverless functions at 300s

/**
 * Kicks off a LoRA fine-tune: creates and queues a TRAIN task on Transformer
 * Lab. Returns the job id; the UI then polls `/api/finetune/jobs`.
 */
export async function POST(req: NextRequest) {
  let body: Partial<SubmitFinetuneParams>;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!body.baseModel || !body.dataset || !body.adaptorName) {
    return Response.json(
      { error: "`baseModel`, `dataset` and `adaptorName` are required" },
      { status: 400 }
    );
  }
  // Coerce the numeric knobs. A client that sends `"2e-4"` for learningRate used
  // to sail through here and only blow up minutes later, deep inside SFTConfig,
  // with a message that never mentioned the real cause — a whole GPU run wasted.
  // An unknown method used to fall through to SFT silently, so a typo trained the wrong thing.
  const METHODS = ["sft", "grpo", "tts", "decision", "vision", "asr"] as const;
  if (body.method !== undefined && !(METHODS as readonly string[]).includes(body.method)) {
    return Response.json(
      { error: `\`method\` must be one of ${METHODS.join(", ")}, got ${JSON.stringify(body.method)}` },
      { status: 400 }
    );
  }
  const NUMERIC = [
    "learningRate",
    "epochs",
    "batchSize",
    "maxSeqLength",
    "maxSteps",
    "loraR",
    "loraAlpha",
    "loraDropout",
    "evalSteps",
    // decision method
    "headLearningRate",
    "headWarmupSteps",
    "holdoutFraction",
    "gradientAccumulationSteps",
    // vision method
    "maxPixels",
    "maxImagesPerSample",
    "maxTrainRows",
    "maxEvalRows",
    // asr method
    "evalWerRows",
  ] as const;
  for (const key of NUMERIC) {
    const raw = (body as Record<string, unknown>)[key];
    if (raw === undefined || raw === null) continue;
    const n = typeof raw === "number" ? raw : Number(raw);
    if (!Number.isFinite(n)) {
      return Response.json(
        { error: `\`${key}\` must be a number, got ${JSON.stringify(raw)}` },
        { status: 400 }
      );
    }
    (body as Record<string, unknown>)[key] = n;
  }

  // Refuse early when the GPU is unreachable. Launching anyway costs several
  // minutes of venv build before the job dies with "No CUDA GPUs are available"
  // — and leaves ~6 GB behind. Only "blocked" is refused: a host with no GPU at
  // all may still be a deliberate CPU run.
  const gpu = await getGpuStatus();
  if (gpu.health === "blocked") {
    return Response.json(
      {
        error:
          `${gpu.detail ?? "The GPU is unreachable."} Recreate the backend container, ` +
          `then submit again.`,
      },
      { status: 503 }
    );
  }

  // Gated base models (Llama, etc.) need an HF token at download time. Inject the
  // saved one server-side so the secret never has to ride in the request body.
  if (!body.hfToken) {
    const stored = await getHfToken();
    if (stored) body.hfToken = stored;
  }
  try {
    // A Hugging Face dataset id on a decision run is downloaded and converted first; the job starts
    // only once that has worked (a failure here is reported and no job is created).
    if (body.method === "decision") {
      const problems = decisionParamProblems({
        lr: body.learningRate,
        head_lr: body.headLearningRate,
        num_train_epochs: body.epochs,
        max_steps: body.maxSteps,
        batch_size: body.batchSize,
        gradient_accumulation_steps: body.gradientAccumulationSteps,
        max_seq_length: body.maxSeqLength,
        lora_r: body.loraR,
        lora_alpha: body.loraAlpha,
        lora_dropout: body.loraDropout,
        head_warmup_steps: body.headWarmupSteps,
        holdout_fraction: body.holdoutFraction,
      });
      if (problems.length > 0) {
        return Response.json({ error: `Invalid settings: ${problems.join("; ")}` }, { status: 400 });
      }
      const config = typeof body.datasetConfig === "string" ? body.datasetConfig : undefined;
      const ref = String(body.dataset).trim();
      if (isHfDatasetId(ref)) {
        body.dataset = await ensureHfDecisionDataset(ref, config);
      } else if (!/^(s3|https?):\/\//.test(ref) && !ref.startsWith("/")) {
        // A local dataset name: make sure it exists, or the job fails minutes later after its setup.
        const local = await fetchLocalDatasets();
        if (!local.some((d) => d.dataset_id === ref)) {
          return Response.json(
            { error: `Dataset "${ref}" was not found on this server. Upload or import it first.` },
            { status: 400 }
          );
        }
      }
    }
    if (body.method === "vision") {
      const problems = visionParamProblems(body);
      if (problems.length > 0) {
        return Response.json({ error: `Invalid settings: ${problems.join("; ")}` }, { status: 400 });
      }
      // The base must be able to see: a text-only model would fail minutes into the job's setup.
      const baseProblem = await visionBaseProblem(String(body.baseModel), { token: body.hfToken });
      if (baseProblem) return Response.json({ error: baseProblem }, { status: 400 });
      const ref = String(body.dataset).trim();
      const refProblem = visionDatasetRefProblem(ref);
      if (refProblem) return Response.json({ error: refProblem }, { status: 400 });
      // A Hugging Face id (loaded by the trainer), an s3:// prefix or an absolute path need no check here;
      // a bare dataset name must exist on this server, or the job would fail after its setup.
      if (!/^(s3):\/\//.test(ref) && !ref.startsWith("/") && !isHfDatasetId(ref)) {
        const local = await fetchLocalDatasets();
        if (!local.some((d) => d.dataset_id === ref)) {
          return Response.json(
            { error: `Dataset "${ref}" was not found on this server. Upload it in Datasets first.` },
            { status: 400 }
          );
        }
      }
    }
    if (body.method === "asr") {
      const problems = asrParamProblems(body);
      if (problems.length > 0) {
        return Response.json({ error: `Invalid settings: ${problems.join("; ")}` }, { status: 400 });
      }
      // The base must be Whisper: anything else would fail minutes into the job's setup.
      const baseProblem = await asrBaseProblem(String(body.baseModel), { token: body.hfToken });
      if (baseProblem) return Response.json({ error: baseProblem }, { status: 400 });
      const ref = String(body.dataset).trim();
      if (/^https?:\/\//i.test(ref)) {
        return Response.json(
          { error: "A speech dataset cannot be an http(s) URL (its audio would not come with it). Use a dataset uploaded in Datasets, an s3:// prefix or a Hugging Face dataset id." },
          { status: 400 }
        );
      }
      // A Hugging Face id (loaded by the trainer), an s3:// prefix or an absolute path need no check here;
      // a bare dataset name must exist on this server, or the job would fail after its setup.
      if (!/^(s3):\/\//.test(ref) && !ref.startsWith("/") && !isHfDatasetId(ref)) {
        const local = await fetchLocalDatasets();
        if (!local.some((d) => d.dataset_id === ref)) {
          return Response.json({ error: `Dataset "${ref}" was not found on this server. Upload it in Datasets first.` }, { status: 400 });
        }
      }
    }
    if (body.method === "tts" && isVitsTtsBase(String(body.baseModel), body.baseModelArchitecture)) {
      // MMS-TTS (VITS) voice fine-tune: same dataset rules as speech recognition (clips travel with the dataset).
      const problems = vitsParamProblems(body);
      if (problems.length > 0) {
        return Response.json({ error: `Invalid settings: ${problems.join("; ")}` }, { status: 400 });
      }
      const ref = String(body.dataset).trim();
      if (/^https?:\/\//i.test(ref)) {
        return Response.json(
          { error: "A speech dataset cannot be an http(s) URL (its audio would not come with it). Use a dataset uploaded in Datasets, an s3:// prefix or a Hugging Face dataset id." },
          { status: 400 }
        );
      }
      if (!/^(s3):\/\//.test(ref) && !ref.startsWith("/") && !isHfDatasetId(ref)) {
        const local = await fetchLocalDatasets();
        if (!local.some((d) => d.dataset_id === ref)) {
          return Response.json({ error: `Dataset "${ref}" was not found on this server. Upload it in Datasets first.` }, { status: 400 });
        }
      }
    }
    const jobId = await submitFinetune(body as SubmitFinetuneParams);
    return Response.json({ jobId });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to start fine-tune";
    return Response.json({ error: message }, { status: err instanceof DatasetInputError ? 400 : 502 });
  }
}
