/**
 * Demo interceptor for every `tlFetch()` call (src/lib/tl-fetch.ts). In DEMO_MODE
 * there is no Transformer Lab backend, so this returns a canned `Response` in the
 * exact shape each caller's parser expects, matched by TL path. One coherent set
 * of experiments + jobs here drives Fine-tune, Evals and Jobs at once.
 */
import { demoJson, livingLoss, livingProgress, minutesAgo } from "@/lib/demo";
import { DEMO_ASR_JOB, DEMO_TTS_JOB, demoJobArtifacts } from "@/lib/demo/speech";

const iso = (ms: number) => new Date(ms).toISOString();

const DEMO_USER = { name: "Demo admin", email: "demo@example.com" };
const RUN_TRAINER = "local/unsloth-llm-train/train.py";
const RUN_EVAL = "eleutherai-lm-evaluation-harness/main.py";

/** The one RUNNING job, animated off the wall-clock so it visibly advances. */
function runningTrainJob() {
  const percent = livingProgress(30); // 4→96% over 30 min, loops
  return {
    id: "demo-t01",
    type: "TRAIN",
    status: "RUNNING",
    progress: percent,
    job_data: {
      task_name: "learn-4b-full",
      template_name: "learn-4b-full",
      subtype: "TRAIN",
      run: RUN_TRAINER,
      model_name: "aisingapore/Gemma-SEA-LION-v4-4B-VL",
      dataset: "s3://datasets/tutor-dialogues/v5/",
      start_time: iso(minutesAgo(42)),
      launch_progress: { percent },
      num_train_epochs: 1,
      batch_size: 2,
      learning_rate: 0.0002,
      max_steps: -1,
      lora_r: 16,
      lora_alpha: 32,
      user_info: DEMO_USER,
      parameters: {
        model_name: "aisingapore/Gemma-SEA-LION-v4-4B-VL",
        dataset: "s3://datasets/tutor-dialogues/v5/",
        num_train_epochs: 1,
        batch_size: 2,
        learning_rate: 0.0002,
        max_steps: -1,
        lora_r: 16,
        lora_alpha: 32,
      },
      // a little live telemetry the log/loss panels can show
      loss: livingLoss(percent),
    },
  };
}

function trainJob(
  id: string,
  name: string,
  model: string,
  dataset: string,
  startedMinAgo: number,
  score?: string,
) {
  return {
    id,
    type: "TRAIN",
    status: "COMPLETE",
    progress: 100,
    job_data: {
      task_name: name,
      template_name: name,
      subtype: "TRAIN",
      run: RUN_TRAINER,
      model_name: model,
      output_model_name: `rantai-${name}`,
      output_model_id: id,
      dataset,
      start_time: iso(minutesAgo(startedMinAgo)),
      end_time: iso(minutesAgo(startedMinAgo - 46)),
      num_train_epochs: 1,
      batch_size: 2,
      learning_rate: 0.0002,
      max_steps: -1,
      lora_r: 16,
      lora_alpha: 32,
      user_info: DEMO_USER,
      ...(score ? { score } : {}),
      parameters: { model_name: model, dataset, num_train_epochs: 1, lora_r: 16, lora_alpha: 32 },
    },
  };
}

function evalJob(id: string, name: string, model: string, startedMinAgo: number, score: string) {
  return {
    id,
    type: "EVAL",
    status: "COMPLETE",
    progress: 100,
    job_data: {
      task_name: name,
      template_name: name,
      subtype: "EVAL",
      run: RUN_EVAL,
      model_name: model,
      score,
      start_time: iso(minutesAgo(startedMinAgo)),
      end_time: iso(minutesAgo(startedMinAgo - 12)),
      user_info: DEMO_USER,
      parameters: { model_name: model, tasks: "arc_easy", limit: "0.1", dtype: "bfloat16" },
      config: { script_parameters: { tasks: "arc_easy" } },
    },
  };
}

function exportJob(id: string, name: string, model: string, startedMinAgo: number) {
  return {
    id,
    type: "EXPORT",
    status: "COMPLETE",
    progress: 100,
    job_data: {
      task_name: name,
      subtype: "EXPORT",
      run: "export/merge_and_gguf.py",
      model_name: model,
      output_model_name: `${name}-gguf`,
      start_time: iso(minutesAgo(startedMinAgo)),
      end_time: iso(minutesAgo(startedMinAgo - 8)),
      user_info: DEMO_USER,
      artifacts: [`${name}-Q8_0.gguf`],
    },
  };
}


const SCORE_ARC = JSON.stringify([{ type: "arc_easy", score: 0.604 }]);

/** A speech fine-tune job: its subtype and trainer are what the app classifies on (ASR / TTS), the base is a public model. */
function speechJob(id: string, kind: "ASR" | "TTS", name: string, model: string, dataset: string, startedMinAgo: number, minutes: number) {
  return {
    id,
    type: "TRAIN",
    status: "COMPLETE",
    progress: 100,
    job_data: {
      task_name: name,
      template_name: name,
      subtype: kind,
      run: kind === "ASR" ? "python whisper-asr-train/train.py" : "python vits-tts-train/train.py",
      model_name: model,
      output_model_name: name,
      output_model_id: id,
      dataset,
      start_time: iso(minutesAgo(startedMinAgo)),
      end_time: iso(minutesAgo(startedMinAgo - minutes)),
      user_info: DEMO_USER,
      parameters: { model_name: model, dataset },
    },
  };
}

/** A finished decision-model job (subtype DECISION): the model the demo serves as `support-triage-v1`. */
function decisionJob(id: string, name: string, startedMinAgo: number) {
  return {
    id,
    type: "TRAIN",
    status: "COMPLETE",
    progress: 100,
    job_data: {
      task_name: name,
      template_name: name,
      subtype: "DECISION",
      run: "python decision-train/train.py",
      model_name: "unsloth/Qwen2.5-0.5B-Instruct",
      output_model_name: name,
      output_model_id: id,
      dataset: "ticket-triage-sample",
      start_time: iso(minutesAgo(startedMinAgo)),
      end_time: iso(minutesAgo(startedMinAgo - 21)),
      user_info: DEMO_USER,
      models: [`/root/.transformerlab/orgs/demo/workspace/experiments/rantai-ft/jobs/${id}/models/${name}_unsloth_decision_model`],
      parameters: { model_name: "unsloth/Qwen2.5-0.5B-Instruct", dataset: "ticket-triage-sample" },
    },
  };
}

function allJobs() {
  return [
    runningTrainJob(),
    trainJob("demo-t02", "ask-4b", "aisingapore/Gemma-SEA-LION-v4-4B-VL", "s3://datasets/edu-qa/v2/", 190),
    trainJob("demo-t03", "practice-4b", "aisingapore/Gemma-SEA-LION-v4-4B-VL", "s3://datasets/quiz-gen/v1/", 260),
    trainJob("demo-t04", "ask-8b", "aisingapore/Llama-SEA-LION-v3.5-8B-R", "s3://datasets/edu-qa/v2/", 1400),
    trainJob("demo-t05", "ticket-intent-v1", "unsloth/Qwen2.5-3B-Instruct", "ticket-intent-v1", 2600),
    decisionJob("demo-d01", "support-triage", 600),
    speechJob(DEMO_ASR_JOB, "ASR", "whisper-asr-train", "openai/whisper-small", "fleurs-id-train", 3000, 38),
    speechJob(DEMO_TTS_JOB, "TTS", "vits-tts-train", "facebook/mms-tts-ind", "voice-demo-150", 2900, 24),
    // The one real evaluation: Qwen2.5-0.5B on ARC-Easy, 60.4% accuracy.
    evalJob("demo-e01", "eval-qwen2.5-0.5b", "Qwen/Qwen2.5-0.5B-Instruct", 120, SCORE_ARC),
    exportJob("demo-x01", "ask-4b-export", "aisingapore/Gemma-SEA-LION-v4-4B-VL", 150),
  ];
}

function localModels() {
  const m = (repo: string, arch: string, mb: number) => ({
    model_id: repo,
    name: repo.split("/").pop(),
    local_path: `/models/${repo}`,
    json_data: {
      uniqueID: repo,
      name: repo.split("/").pop(),
      architecture: arch,
      size_of_model_in_mb: mb,
      huggingface_repo: repo,
    },
  });
  return [
    m("aisingapore/Llama-SEA-LION-v3.5-8B-R", "LlamaForCausalLM", 16384),
    m("aisingapore/Gemma-SEA-LION-v4-4B-VL", "Gemma3ForConditionalGeneration", 8192),
    m("unsloth/Qwen2.5-3B-Instruct", "Qwen2ForCausalLM", 6144),
    m("aisingapore/Llama-SEA-LION-v3.5-8B-R-Q8_0-GGUF", "GGUF", 8700),
  ];
}

/**
 * `rows` and `format` are extra fields only the demo adds (see `listTlDatasets`): a real Transformer Lab list has
 * neither, so the Datasets page shows 0 rows for a real box exactly as before.
 */
function datasets() {
  const d = (id: string, size: number, desc: string, rows: number, format = "JSONL") => ({
    dataset_id: id,
    size,
    rows,
    format,
    json_data: { description: desc },
  });
  return [
    d("edu-qa/v2", 5_100_000, "Grounded question answering over course material", 4800),
    d("tutor-dialogues/v5", 9_800_000, "Guided learning turns (explain a little, then ask)", 9200),
    d("quiz-gen/v1", 1_200_000, "Multiple-choice question generation pairs", 1500),
    d("ticket-intent-v1", 3_400_000, "Support ticket intent classification (5 labels)", 3000),
    d("fleurs-id-train", 1_400_000_000, "Speech recognition, Indonesian read speech (16 kHz clips with transcripts)", 2600, "Speech · 16 kHz"),
    d("voice-demo-150", 52_000_000, "Text to speech, one voice (24 kHz clips with transcripts)", 150, "Speech · 24 kHz"),
  ];
}

function datasetPreview() {
  return {
    status: "OK",
    data: {
      columns: {
        instruction: [
          "Apa itu teks berita?",
          "Jelaskan Pancasila sebagai dasar negara.",
          "Sebutkan ciri-ciri teks berita.",
        ],
        output: [
          "Teks berita adalah teks yang berisi informasi tentang peristiwa aktual...",
          "Pancasila adalah dasar negara Indonesia yang terdiri dari lima sila...",
          "Ciri-ciri teks berita: faktual, aktual, objektif, dan menggunakan bahasa baku...",
        ],
      },
    },
  };
}

function providers() {
  return [
    {
      id: "provider-local",
      name: "local",
      type: "local",
      disabled: false,
      is_default: true,
      config: { supported_accelerators: ["NVIDIA GB10"] },
    },
  ];
}

/**
 * A training log in the SHAPE the real Unsloth/HF trainer emits, because the
 * loss curve in the monitor is parsed straight out of this text: parse-loss.ts
 * scans for `'loss': X` and `'eval_loss': X` dict lines, and renders nothing
 * until it has at least two points.
 *
 * The curve descends from ~1.9 to ~0.79 with the small non-monotonic wobble a
 * genuine run has — a perfectly smooth line reads as fabricated. An eval series
 * is logged every 50 steps so the train-vs-eval legend has something to draw.
 */
function trainerLog() {
  const lines: string[] = [
    "Training started with Unsloth FastLanguageModel",
    "Loading base model: aisingapore/Gemma-SEA-LION-v4-4B-VL",
    "LoRA adapters added successfully (r=16, alpha=32)",
    "All samples fit within max_seq_length=4096",
    "mask check: 43/1942 tokens trainable (2%)",
    "",
  ];
  // Deterministic: the demo must render the same curve on every request.
  const wobble = [0, 0.04, -0.03, 0.02, -0.05, 0.03, -0.02, 0.05, -0.04, 0.01];
  let step = 0;
  for (let i = 0; i < 26; i++) {
    step += 20;
    const decay = 1.9 * Math.exp(-i / 9) + 0.72;
    const loss = Math.max(0.61, decay + wobble[i % wobble.length]);
    const lr = (0.0002 * (1 - i / 30)).toFixed(6);
    const epoch = (step / 340).toFixed(2);
    lines.push(
      `{'loss': ${loss.toFixed(4)}, 'grad_norm': ${(1.45 - i * 0.03).toFixed(3)}, 'learning_rate': ${lr}, 'epoch': ${epoch}}`
    );
    if (i > 0 && i % 5 === 0) {
      const evalLoss = Math.max(0.68, decay + 0.09);
      lines.push(
        `{'eval_loss': ${evalLoss.toFixed(4)}, 'eval_runtime': 12.${40 + i}, 'eval_samples_per_second': 8.${i}, 'epoch': ${epoch}}`
      );
    }
    if (i === 12) lines.push("[trainer] saving checkpoint to outputs/checkpoint-260");
  }
  lines.push("");
  lines.push(`{'train_runtime': 5021.4, 'train_samples_per_second': 1.16, 'epoch': 3.0}`);
  return lines.join("\n");
}

/** A short, neutral log for a finished speech job: no loss lines and no quality numbers (those are in Evaluate). */
function speechLog(jobId: string) {
  const asr = jobId === DEMO_ASR_JOB;
  return [
    asr ? "Speech recognition fine-tune: openai/whisper-small on fleurs-id-train" : "Text-to-speech fine-tune: facebook/mms-tts-ind on voice-demo-150",
    "Training finished. The model was saved to the job's models folder.",
    "Open Evaluate -> Advanced to measure it against its base on held-out data.",
  ].join("\n");
}

function evalResultsScores() {
  return {
    results: {
      arc_easy: { "acc,none": 0.604 },
    },
  };
}

function evalSamplesCsv() {
  return {
    header: ["test_case_id", "score", "input", "output", "expected_output"],
    body: [
      ["q1", "1.0", "Which gas do plants take in for photosynthesis?", "Carbon dioxide", "Carbon dioxide"],
      ["q2", "1.0", "What is 2 + 2?", "4", "4"],
      ["q3", "0.0", "Which planet is closest to the Sun?", "Venus", "Mercury"],
      ["q4", "1.0", "What do we call water as a gas?", "Water vapor", "Water vapor"],
    ],
  };
}

export function demoTlResponse(pathAndQuery: string, init?: { method?: string }): Response {
  const method = (init?.method ?? "GET").toUpperCase();
  const [path, qs = ""] = pathAndQuery.split("?");
  const query = new URLSearchParams(qs);

  // Launches → a plausible queued job the UI can navigate to.
  if (path.includes("/launch")) {
    return demoJson({
      status: "WAITING",
      job_id: `demo-${Date.now().toString(36)}`,
      cluster_name: "demo-cluster",
      message: "Demo launch accepted",
    });
  }
  // Experiment create/delete + any non-GET mutation → OK.
  if (method !== "GET" || /\/(create|delete|stop|download|load|export)\b/.test(path)) {
    return demoJson({ ok: true, status: "ok", id: "rantai-ft", demo: true });
  }

  // Eval results (scores OR per-sample CSV, by file_index).
  if (path.includes("/get_eval_results")) {
    return demoJson(query.has("file_index") ? evalSamplesCsv() : evalResultsScores());
  }
  // The files a speech job saved (sample clips); only the TTS job has any.
  const art = path.match(/^\/experiment\/[^/]+\/jobs\/([^/]+)\/artifacts$/);
  if (art) return demoJson({ artifacts: demoJobArtifacts(art[1]) });
  // Job logs. The loss curve is parsed out of THIS text by parse-loss.ts, which
  // looks for the HF Trainer's own `'loss': X` dict lines. An earlier demo log
  // used `loss=0.83`, which never matched — so the monitor showed a progress bar
  // and GPU meters but no curve. Keep this in the trainer's real format.
  const logJob = path.match(/\/jobs\/([^/]+)\/(?:provider_logs|output)$/)?.[1] ?? "";
  if (path.endsWith("/provider_logs") || path.endsWith("/output")) {
    const text = logJob === DEMO_ASR_JOB || logJob === DEMO_TTS_JOB ? speechLog(logJob) : trainerLog();
    return demoJson(path.endsWith("/provider_logs") ? { logs: text } : { output: text });
  }
  // Single job: /experiment/{exp}/jobs/{id}
  const single = path.match(/^\/experiment\/[^/]+\/jobs\/([^/]+)$/);
  if (single && !path.endsWith("/list")) {
    const job = allJobs().find((j) => String(j.id) === single[1]) ?? allJobs()[0];
    return demoJson(job);
  }
  // Jobs list (per experiment). Only rantai-ft has jobs.
  if (/^\/experiment\/[^/]+\/jobs\/list/.test(path)) {
    return demoJson(path.startsWith("/experiment/rantai-ft/") ? allJobs() : []);
  }
  // Experiments list — drives Fine-tune/Evals/Jobs.
  if (path === "/experiment/" || path === "/experiment") {
    return demoJson([
      { id: "rantai-ft", name: "rantai-ft" },
    ]);
  }
  if (path === "/model/list") return demoJson(localModels());
  if (path === "/data/list") return demoJson(datasets());
  if (path.startsWith("/data/preview")) return demoJson(datasetPreview());
  if (path.startsWith("/compute_provider/providers")) return demoJson(providers());

  // Unknown GET → empty list so no parser throws.
  return demoJson({ data: [] });
}
