import type { Track, TrackId } from "@/modules/learn/types";

/**
 * The syllabus: 12 tracks, 85 lessons, in reading order. A lesson is `available` once its content file exists
 * (`content/en/lessons/<id>.ts`) and is listed in `load.ts`; planned lessons only appear on the overview.
 */
export const TRACKS: Track[] = [
  {
    id: "a",
    code: "A",
    name: "Foundations",
    subtitle: "What a neural network is, and how it learns",
    blurb:
      "Vectors, neurons, a small network you train in the browser, gradients, the loss, optimisers, and what keeps a run healthy. Before any language models, this is the arithmetic that every later lesson builds on.",
    tone: "blue",
    lessons: [
      { id: "a1", title: "Numbers in, numbers out", status: "available" },
      { id: "a2", title: "The neuron, and the bend", status: "available" },
      { id: "a3", title: "The playground", status: "available" },
      { id: "a4", title: "How it learns: gradients and backpropagation", status: "available" },
      { id: "a5", title: "Probability, likelihood and the loss", status: "available" },
      { id: "a6", title: "Optimisers and schedules", status: "available" },
      { id: "a7", title: "Generalisation, and the gap", status: "available" },
      { id: "a8", title: "Keeping a run healthy: initialisation, normalisation, regularisation", status: "available" },
    ],
  },
  {
    id: "b",
    code: "B",
    name: "Language into numbers",
    subtitle: "Tokens, embeddings, recurrence, and predicting what comes next",
    blurb:
      "How text becomes numbers a network can multiply, what the transformer replaced and why that approach stalled, and what \"predicting the next token\" really means.",
    tone: "teal",
    lessons: [
      { id: "b1", title: "Tokens: cutting text into pieces", status: "available" },
      { id: "b2", title: "Embeddings: a direction with a meaning", status: "available" },
      { id: "b3", title: "Predicting the next token", status: "available" },
      { id: "b4", title: "The window, and what falls out of it", status: "available" },
      { id: "b5", title: "Before transformers: recurrence and the vanishing gradient", status: "available" },
    ],
  },
  {
    id: "c",
    code: "C",
    name: "Attention and the transformer",
    subtitle: "The architecture, taken apart and rebuilt",
    blurb:
      "The heart of the course. A small transformer opened one component at a time, then written out from scratch.",
    tone: "purple",
    lessons: [
      { id: "c1", title: "Why attention", status: "available" },
      { id: "c2", title: "Queries, keys and values", status: "available" },
      { id: "c3", title: "The attention matrix, and the causal mask", status: "available" },
      { id: "c4", title: "Many heads, different jobs", status: "available" },
      { id: "c5", title: "Where position comes from", status: "available" },
      { id: "c6", title: "The residual stream and the neurons", status: "available" },
      { id: "c7", title: "Normalisation, and the block assembled", status: "available" },
      { id: "c8", title: "The model, end to end", status: "available" },
      { id: "c9", title: "Choosing a word: temperature, top-k, top-p", status: "available" },
      { id: "c10", title: "The two circuits: where to look, what to move", status: "available" },
      { id: "c11", title: "The shape of a real model", status: "available" },
      { id: "c12", title: "A transformer from scratch, in code", status: "available" },
    ],
  },
  {
    id: "r",
    code: "R",
    name: "Reinforcement learning",
    subtitle: "Decisions, rewards, and learning from what happened",
    blurb:
      "The theory that alignment stands on: decision processes, value, Q-learning, policy gradients, exploration, learning from people, and search.",
    tone: "red",
    lessons: [
      { id: "r1", title: "Decisions, rewards and the Bellman equation", status: "available" },
      { id: "r2", title: "Learning from experience: TD and Q-learning", status: "available" },
      { id: "r3", title: "Policy gradients: REINFORCE, baselines and the advantage", status: "available" },
      { id: "r4", title: "Exploration: bandits, regret, UCB and Thompson sampling", status: "available" },
      { id: "r5", title: "Learning from people and from logs: imitation, offline RL and RLHF", status: "available" },
      { id: "r6", title: "Search: Monte Carlo tree search and test-time compute", status: "available" },
    ],
  },
  {
    id: "d",
    code: "D",
    name: "Training and alignment",
    subtitle: "Pretraining, fine-tuning, and teaching a model what to prefer",
    blurb:
      "Where the weights come from: pretraining, scaling, LoRA, instruction tuning, the preference-learning family, reasoning with checkable rewards, distillation, and honest evaluation.",
    tone: "amber",
    lessons: [
      { id: "d1", title: "Pretraining", status: "available" },
      { id: "d2", title: "Scale, and the compute budget", status: "available" },
      { id: "d3", title: "Fine-tuning: full, LoRA, adapters", status: "available" },
      { id: "d4", title: "Instruction tuning and the chat template", status: "available" },
      { id: "d5", title: "Alignment I: reward models and PPO", status: "available" },
      { id: "d6", title: "Alignment II: DPO, GRPO, TRPO and the family", status: "available" },
      { id: "d7", title: "Reasoning, and rewards you can check", status: "available" },
      { id: "d8", title: "Distillation", status: "available" },
      { id: "d9", title: "Measuring a model, and how a benchmark breaks", status: "available" },
    ],
  },
  {
    id: "s",
    code: "S",
    name: "Systems, compute and data",
    subtitle: "What it costs to build one, and where the bytes go",
    blurb:
      "The accounting a model builder does before spending anything: FLOPs and memory, the GPU, number formats, parallelism, the data pipeline, and fitting a scaling law.",
    tone: "slate",
    lessons: [
      { id: "s1", title: "Resource accounting: FLOPs, bytes and GPU-days", status: "available" },
      { id: "s2", title: "The GPU: memory, kernels and fusion", status: "available" },
      { id: "s3", title: "Number formats and mixed precision", status: "available" },
      { id: "s4", title: "Parallelism: splitting one model over many GPUs", status: "available" },
      { id: "s5", title: "Data: from a web crawl to a training corpus", status: "available" },
      { id: "s6", title: "Fitting a scaling law yourself", status: "available" },
    ],
  },
  {
    id: "e",
    code: "E",
    name: "Making it fit, making it fast",
    subtitle: "Quantisation, cache, experts, speculation, serving",
    blurb:
      "Everything between a model that exists and a model that answers quickly on modest hardware.",
    tone: "slate",
    lessons: [
      { id: "e1", title: "Quantisation", status: "available" },
      { id: "e2", title: "The KV cache and the cost of context", status: "available" },
      { id: "e3", title: "Mixture of experts", status: "available" },
      { id: "e4", title: "Speculative decoding", status: "available" },
      { id: "e5", title: "Serving several people at once", status: "available" },
      { id: "e6", title: "The roofline: why this is a memory problem", status: "available" },
      { id: "e7", title: "Attention at scale", status: "available" },
    ],
  },
  {
    id: "m",
    code: "M",
    name: "Seeing: vision and multimodality",
    subtitle: "Images into tokens, and models that read both",
    blurb:
      "Convolutions, vision transformers, contrastive pairs, vision-language models and diffusion: the parts of computer vision a language-model builder needs.",
    tone: "teal",
    lessons: [
      { id: "m1", title: "Convolution: a small window, shared everywhere", status: "available" },
      { id: "m2", title: "Vision transformers: an image as a sentence of patches", status: "available" },
      { id: "m3", title: "Contrastive pre-training: CLIP and InfoNCE", status: "available" },
      { id: "m4", title: "Vision-language models: images as tokens", status: "available" },
      { id: "m5", title: "Diffusion: learning to remove noise", status: "available" },
    ],
  },
  {
    id: "p",
    code: "P",
    name: "Building with language models",
    subtitle: "Prompts, retrieval, agents, evaluation and safety",
    blurb:
      "What happens after the weights are fixed: in-context learning, reasoning at test time, retrieval, agents, evaluating an application, and defending it.",
    tone: "green",
    lessons: [
      { id: "p1", title: "Prompting and in-context learning", status: "available" },
      { id: "p2", title: "Reasoning at test time", status: "available" },
      { id: "p3", title: "Retrieval-augmented generation", status: "available" },
      { id: "p4", title: "Agents and tool loops", status: "available" },
      { id: "p5", title: "Evaluating an application", status: "available" },
      { id: "p6", title: "Safety in deployment", status: "available" },
    ],
  },
  {
    id: "g",
    code: "G",
    name: "The models you can actually run",
    subtitle: "Modern open weights and what sets them apart",
    blurb:
      "The mechanisms inside current open models: sparse experts, hybrids, ternary weights, looped stacks, drafters, and the licences that decide what you may do with them.",
    tone: "green",
    lessons: [
      { id: "g1", title: "Reading a model card", status: "available" },
      { id: "g2", title: "The recipe almost everything shares", status: "available" },
      { id: "g3", title: "Mixtures of experts, as actually built", status: "available" },
      { id: "g4", title: "Four ways to make the cache small", status: "available" },
      { id: "g5", title: "Stacks that are not all attention", status: "available" },
      { id: "g6", title: "Depth without more parameters", status: "available" },
      { id: "g7", title: "Ternary weights, and the limit of quantisation", status: "available" },
      { id: "g8", title: "Thinking, tools and templates", status: "available" },
      { id: "g9", title: "Drafting, and predicting more than one token", status: "available" },
      { id: "g10", title: "Adapting a model to a language", status: "available" },
      { id: "g11", title: "Reading the licence", status: "available" },
    ],
  },
  {
    id: "f",
    code: "F",
    name: "Opening a real model",
    subtitle: "From the course to your own file",
    blurb:
      "What is inside a model file, how to read one you did not train, how to change one without a gradient, and whether its confidence means anything.",
    tone: "slate",
    lessons: [
      { id: "f1", title: "What is inside the file", status: "available" },
      { id: "f2", title: "Reading a model you did not train", status: "available" },
      { id: "f3", title: "Changing a model without a gradient", status: "available" },
      { id: "f4", title: "What a model does not know", status: "available" },
    ],
  },
  {
    id: "w",
    code: "W",
    name: "Capstone: weight-space programming",
    subtitle: "Methods for looking at, and editing, the weights",
    blurb:
      "Reading the weights as a map, features and superposition, causal tracing, editing on a quantised grid, the gate that judges an edit, and agents that search weight space.",
    tone: "amber",
    lessons: [
      { id: "w1", title: "The neuron map: what a file says before it runs", status: "available" },
      { id: "w2", title: "Features and superposition: why a neuron is not the answer", status: "available" },
      { id: "w3", title: "Causal tracing and activation patching", status: "available" },
      { id: "w4", title: "Editing on a quantised grid", status: "available" },
      { id: "w5", title: "The gate: deciding whether an edit earned its place", status: "available" },
      { id: "w6", title: "Agents in weight space", status: "available" },
    ],
  },
];

export const TRACK_BY_ID = new Map<TrackId, Track>(TRACKS.map((t) => [t.id, t]));

export const ALL_STUBS = TRACKS.flatMap((t) => t.lessons);

export const STUB_BY_ID = new Map(ALL_STUBS.map((s) => [s.id as string, s]));

/** Ids of lessons that can be opened, in reading order. */
export const AVAILABLE_IDS = ALL_STUBS.filter((s) => s.status === "available").map((s) => s.id);

export function trackOf(id: string): Track | undefined {
  return TRACKS.find((t) => t.lessons.some((l) => l.id === id));
}

/** The lesson before and after `id` among the available ones (the next one may sit in the next track). */
export function neighbours(id: string): { prev?: string; next?: string } {
  const i = AVAILABLE_IDS.findIndex((x) => x === id);
  if (i < 0) return {};
  return { prev: AVAILABLE_IDS[i - 1], next: AVAILABLE_IDS[i + 1] };
}
