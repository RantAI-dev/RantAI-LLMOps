/**
 * DEMO fixtures for the file-store- and engine-backed features (Prompts, Compute GPU, Serve/Deployments, Evals history, Conversations, Models).
 * Shapes mirror the exported types of each source module, so the real routes/UI
 * render them unchanged. All type imports are type-only (no runtime cycle).
 */
import { daysAgo, hoursAgo, minutesAgo } from "@/lib/demo";
import type { Prompt, PromptSummary } from "@/modules/prompts/types";
import type { GpuMetric } from "@/lib/gpu-metrics";
import type { ClassEvalRunSummary } from "@/lib/classification-eval-store";
import type { EvalRunSummary } from "@/lib/eval-run-store";
import type { GatewayStore } from "@/lib/gateway-store";
import type { EngineInfo } from "@/lib/inference-engines";
import type { OllamaModel } from "@/lib/ollama";

// ---------------- Prompts (registry) ----------------
const PV = (version: number, text: string, min: number, note?: string) => ({
  version,
  text,
  createdAt: minutesAgo(min),
  ...(note ? { note } : {}),
});
export const DEMO_PROMPTS: Prompt[] = [
  {
    id: "ask-system",
    name: "ask-system",
    description: "Grounded QA — answer only from context, cite, refuse otherwise.",
    createdAt: daysAgo(21),
    updatedAt: daysAgo(2),
    tags: ["produksi", "grounded"],
    aliases: { production: 3, staging: 3 },
    versions: [
      PV(1, "Kamu tutor. Jawab dari materi.", 30240),
      PV(2, "Kamu tutor. Jawab HANYA dari materi, sertakan [Sumber].", 10080, "tambah sitasi"),
      PV(3, "Kamu tutor SEA-LION. Jawab HANYA dari konteks; jika tidak ada, tolak dengan sopan; selalu sertakan [Sumber].", 2880, "refusal tegas"),
    ],
  },
  {
    id: "learn-system",
    name: "learn-system",
    description: "Guided (Socratic) learning — explain a little, then ask.",
    createdAt: daysAgo(18),
    updatedAt: daysAgo(4),
    tags: ["produksi", "socratic"],
    aliases: { production: 2 },
    versions: [
      PV(1, "Ajari topik langkah demi langkah.", 25920),
      PV(2, "Ajari secara sokratik: jelaskan sedikit, lalu ajukan pertanyaan pengecekan, ulangi.", 5760, "loop sokratik"),
    ],
  },
  {
    id: "stem-system",
    name: "stem-system",
    description: "Step-by-step math/STEM solver ending with a clean answer line.",
    createdAt: daysAgo(9),
    updatedAt: hoursAgo(20),
    tags: ["stem", "hitungan"],
    aliases: { production: 1 },
    versions: [PV(1, "Selesaikan LANGKAH DEMI LANGKAH, periksa, akhiri 'Jawaban: ...'.", 1200)],
  },
];
export function demoPromptSummaries(): PromptSummary[] {
  return DEMO_PROMPTS.map(({ versions, ...rest }) => ({
    ...rest,
    latestVersion: versions[versions.length - 1].version,
    versionCount: versions.length,
  }));
}
export function demoPromptById(id: string): Prompt | null {
  return DEMO_PROMPTS.find((p) => p.id === id) ?? null;
}
export function demoPromptByName(name: string): Prompt | null {
  return DEMO_PROMPTS.find((p) => p.name === name) ?? null;
}

// ---------------- Compute (GPU) ----------------
export function demoGpus(): GpuMetric[] {
  return [
    { index: 0, name: "NVIDIA GB10", utilGpu: 96, memUsedMb: 68000, memTotalMb: 124518, tempC: 72, powerW: 25 },
  ];
}

// ---------------- Evals history (classification + grounding) ----------------
export function demoClassRunSummaries(): ClassEvalRunSummary[] {
  return [
    {
      id: "cls-ticket-intent",
      model: "support-intent-classifier:latest",
      systemPrompt: "Classify the support ticket into one intent.",
      maxTokens: 32,
      status: "done",
      createdAt: minutesAgo(2600),
      updatedAt: minutesAgo(2585),
      total: 200,
      completed: 200,
      labels: ["Billing", "Technical", "Account", "Sales", "Other"],
      errorCount: 0,
    } as ClassEvalRunSummary,
  ];
}
export function demoEvalRunSummaries(): EvalRunSummary[] {
  return [
    {
      id: "grd-ask-4b",
      model: "rantai-ask-4b:latest",
      systemPrompt: "Jawab hanya dari konteks; tolak jika tidak ada.",
      maxTokens: 256,
      status: "done",
      createdAt: minutesAgo(140),
      updatedAt: minutesAgo(128),
      total: 60,
      completed: 60,
      errorCount: 0,
    } as EvalRunSummary,
  ];
}

// ---------------- Serve / Deployments (gateway) ----------------
/** What a client sees as the gateway address in the demo: a placeholder, nothing listens there. */
export const DEMO_GATEWAY_BASE_URL = "https://llm.example.com/v1";

export function demoGateway(): GatewayStore {
  return {
    deployedModels: ["base", "ask", "learn", "practice"],
    apiKeys: [
      { id: "key-prod", name: "production", key: "rk-demo-9f2c4a1b8e6d", createdAt: daysAgo(12) },
      { id: "key-stg", name: "staging", key: "rk-demo-3a7f0c92d541", createdAt: daysAgo(5) },
    ],
  };
}

// ---------------- Serve info / Models (engines) ----------------
export function demoEngines(): EngineInfo[] {
  const served = [
    { id: "base", name: "base", isGguf: false, contextLength: 8192 },
    { id: "ask", name: "ask", isGguf: false, contextLength: 8192 },
    { id: "learn", name: "learn", isGguf: false, contextLength: 8192 },
    { id: "practice", name: "practice", isGguf: false, contextLength: 8192 },
  ];
  return [
    {
      id: "vllm",
      label: "vLLM",
      v1BaseUrl: "http://vllm:8000/v1",
      configured: true,
      available: true,
      loaded: "base",
      baseModel: "aisingapore/Gemma-SEA-LION-v4-4B-VL",
      models: served,
    },
    {
      id: "ollama",
      label: "Ollama",
      v1BaseUrl: "http://localhost:11434/v1",
      configured: true,
      available: true,
      loaded: "rantai-sealion-v3-ask:latest",
      baseModel: "rantai-sealion-v3-ask:latest",
      models: [
        { id: "rantai-sealion-v3-ask:latest", name: "rantai-sealion-v3-ask:latest", isGguf: true, contextLength: 4096 },
        { id: "qwen2.5:3b-instruct", name: "qwen2.5:3b-instruct", isGguf: true },
      ],
    },
  ];
}
export function demoOllamaModels(): OllamaModel[] {
  return [
    {
      id: "rantai-sealion-v3-ask:latest",
      name: "rantai-sealion-v3-ask:latest",
      sizeMb: 8700,
      capabilities: ["completion"],
    },
    { id: "qwen2.5:3b-instruct", name: "qwen2.5:3b-instruct", sizeMb: 6144, capabilities: ["completion"] },
    {
      id: "support-intent-classifier:latest",
      name: "support-intent-classifier:latest",
      sizeMb: 6100,
      capabilities: ["completion"],
    },
  ];
}

// ---------------- Conversations (Interact history) ----------------
export function demoConversations(): unknown[] {
  return [
    {
      id: "conv-1",
      name: "Contoh: teks berita",
      title: "Contoh: teks berita",
      created_at: minutesAgo(30),
      updated_at: minutesAgo(28),
      messages: [
        { role: "user", content: "Apa ciri-ciri teks berita? Jawab singkat." },
        {
          role: "assistant",
          content:
            "Teks berita punya beberapa ciri utama:\n\n- **Faktual**: berisi peristiwa yang benar terjadi.\n- **Aktual**: peristiwanya baru atau sedang hangat.\n- **Lengkap 5W+1H**: apa, siapa, kapan, di mana, mengapa, dan bagaimana.\n- **Piramida terbalik**: informasi terpenting ada di paragraf pertama.\n- **Bahasa baku dan objektif**: tanpa opini penulis.",
        },
      ],
    },
    {
      id: "conv-2",
      name: "Contoh: soal SPLDV",
      title: "Contoh: soal SPLDV",
      created_at: hoursAgo(3),
      updated_at: hoursAgo(3),
      messages: [
        { role: "user", content: "Selesaikan: x + y = 10 dan x - y = 4." },
        {
          role: "assistant",
          content:
            "Pakai metode eliminasi.\n\n1. Jumlahkan kedua persamaan: (x + y) + (x - y) = 10 + 4, jadi 2x = 14 dan **x = 7**.\n2. Substitusi ke persamaan pertama: 7 + y = 10, jadi **y = 3**.\n\n| Variabel | Nilai |\n| --- | --- |\n| x | 7 |\n| y | 3 |\n\nCek: 7 - 3 = 4, sesuai.",
        },
      ],
    },
  ];
}
