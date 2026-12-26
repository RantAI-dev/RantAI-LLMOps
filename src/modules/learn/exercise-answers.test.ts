import { describe, expect, it } from "vitest";

import { LESSON_LOADERS } from "@/modules/learn/content/load";
import modelsJson from "@/modules/learn/figures/data/models.json";
import { encodeTrace, trainBpe, wordCounts } from "@/modules/learn/lib/bpe";
import { activeFraction, bitsPerWeight, effectiveB, expectedTokens, loopWalk, parseCatalog, slidingKeep } from "@/modules/learn/lib/catalog";
import { buildNgram, continuations } from "@/modules/learn/lib/ngram";
import { sigmoid, sigmoidSlope } from "@/modules/learn/lib/activations";
import { FORMATS, limits, maxFinite } from "@/modules/learn/lib/floatfmt";
import { ATTACKS, NO_DEFENCES, agentBudget, iclPredict, injectSteps, majorityAcc, passAt } from "@/modules/learn/lib/applied";
import { SCHEDULES, noise } from "@/modules/learn/lib/diffusion";
import { TAIL_2, paired } from "@/modules/learn/lib/gate";
import { judge } from "@/modules/learn/lib/judge";
import { candidateProbability } from "@/modules/learn/lib/minhash";
import { passAtK } from "@/modules/learn/lib/rlvr";
import { Net } from "@/modules/learn/lib/nn";
import { TRUE_LAW, bubbleFormula, optimum } from "@/modules/learn/lib/systems";
import { lrAt } from "@/modules/learn/lib/schedule";
import { crossEntropy, softmax } from "@/modules/learn/lib/softmax";
import { LMS, kvBytesPerToken, projectorParams, traceStack, vitCosts, vlmTokens } from "@/modules/learn/lib/vision";

const snapshot = parseCatalog(modelsJson);
const model = (id: string) => snapshot.models.find((m) => m.id === id)!;

const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i], 0);
const matmul = (A: number[][], B: number[][]) => A.map((row) => B[0].map((_, j) => dot(row, B.map((r) => r[j]))));

/**
 * Every exercise answer, recomputed from the numbers in its prompt. A wrong stored answer fails here, not in front of
 * a learner. Add a line per exercise when a lesson is added.
 */
const FORMULAS: Record<string, () => number> = {
  // a1 e1: w . x
  "a1/e1": () => dot([0.4, -0.2, 0.7, 0.1], [1.5, 2, -1, 3]),
  // a1 e2: one multiplication per matrix entry
  "a1/e2": () => 2560 * 2560,
  // a1 e3: bottom-right entry of B A
  "a1/e3": () =>
    matmul(
      [
        [2, 0],
        [1, 1],
      ],
      [
        [1, 2],
        [0, 1],
      ],
    )[1][1],
  // a2 e1: sigmoid(w . x + b)
  "a2/e1": () => sigmoid(dot([2, -1], [1, 3]) + 0.5),
  // a2 e2: 2 x1 + 0.5 = 0
  "a2/e2": () => -0.5 / 2,
  // a2 e3: s (1 - s) at s = 0.99
  "a2/e3": () => 0.99 * (1 - 0.99),
  // a3 e1, e2: parameters of 2-4-4-1 and 5-4-4-1, counted by the network class itself
  "a3/e1": () => new Net([2, 4, 4, 1]).paramCount(),
  "a3/e2": () => new Net([5, 4, 4, 1]).paramCount(),
  // a4 e1: w - eta * 2 (w - 3) at w = 1
  "a4/e1": () => 1 - 0.1 * 2 * (1 - 3),
  // a4 e2: dL/dh * x with h = w x, L = (h - t)^2
  "a4/e2": () => 2 * (0.5 * 2 - 3) * 2,
  // a4 e3: one forward plus two backward passes
  "a4/e3": () => 3 * 8e9,
  // a5 e1: -ln p of token 2 for scores (2, 1, 0)
  "a5/e1": () => crossEntropy([2, 1, 0], 1),
  // a5 e2: p - 1 at the true token
  "a5/e2": () => softmax([2, 1, 0])[1] - 1,
  // a5 e3: ln of the vocabulary size
  "a5/e3": () => Math.log(151936),
  // a6 e1: Adam's first step is lr * mhat / (sqrt(vhat) + eps) with mhat = g, vhat = g^2
  "a6/e1": () => (0.001 * 0.05) / (Math.sqrt(0.05 * 0.05) + 1e-8),
  // a6 e2: 16 bytes per parameter, 7e9 parameters, in GB
  "a6/e2": () => (16 * 7e9) / 1e9,
  // a6 e3: the schedule of the figure at step 1300
  "a6/e3": () => lrAt(1300, { peak: 0.006, warmup: 40, steps: 2600 }),
  // a7 e1: epoch (1-based) of the smallest held-out loss
  "a7/e1": () => {
    const held = [2.31, 1.94, 1.72, 1.55, 1.49, 1.52, 1.64];
    return held.indexOf(Math.min(...held)) + 1;
  },
  // a7 e2: degree 9 polynomial has 10 coefficients
  "a7/e2": () => 9 + 1,
  // a7 e3: lambda * sum w^2
  "a7/e3": () => 0.01 * (3 ** 2 + (-4) ** 2),
  // a8 e1: sqrt(2 / n)
  "a8/e1": () => Math.sqrt(2 / 1024),
  // a8 e2: (sigma sqrt n)^20
  "a8/e2": () => (0.01 * Math.sqrt(64)) ** 20,
  // a8 e3: (1 - eta lambda)^steps
  "a8/e3": () => (1 - 3e-4 * 0.1) ** 10000,
  // a8 e4: ln of the vocabulary size
  "a8/e4": () => Math.log(151936),
  // b1 e1: weighted count of the commonest adjacent pair, by running the course's own trainer on the toy corpus
  "b1/e1": () => trainBpe("cat cat cat cat cats cats cats hat hat hat hat hat that that chat", 1).merges[0].count,
  // b1 e2: symbols after the first merge, again from the trainer
  "b1/e2": () => {
    const toy = "cat cat cat cat cats cats cats hat hat hat hat hat that that chat";
    const b = trainBpe(toy, 1);
    return [...wordCounts(toy)].reduce((s, [w, n]) => s + encodeTrace(b, w).tokens.length * n, 0);
  },
  // b1 e3: vocabulary minus the 256 bytes minus one special token
  "b1/e3": () => 50257 - 256 - 1,
  // b2 e1, e2: table and table plus untied head
  "b2/e1": () => 151936 * 2560,
  "b2/e2": () => 2 * 151936 * 2560,
  // b2 e3: cosine similarity
  "b2/e3": () => dot([1, 2, 2], [2, 0, 1]) / (Math.hypot(1, 2, 2) * Math.hypot(2, 0, 1)),
  // b3 e1: the bigram estimate, from the counts of a small text
  "b3/e1": () => {
    const words = [...Array(3).fill(["the", "cat"]), ...Array(4).fill(["the", "mat"]), ["the", "dog"]].flat();
    return continuations(buildNgram(words, 1), ["the"])!.rows.find((r) => r.word === "cat")!.p;
  },
  // b3 e2: exp of minus the mean log-probability
  "b3/e2": () => Math.exp(-([-0.5, -2.0, -1.2, -0.3].reduce((a, b) => a + b, 0) / 4)),
  // b3 e3: three positions of 50,000 words
  "b3/e3": () => 50000 ** 3,
  // b4 e1: T (T + 1) / 2 scores
  "b4/e1": () => (8192 * 8193) / 2,
  // b4 e2: attention's share n / (6 d + n)
  "b4/e2": () => 8192 / (6 * 2560 + 8192),
  // b4 e3: key and value bytes per token times the length, in GB
  "b4/e3": () => (2 * 36 * 8 * 128 * 2 * 8192) / 1e9,
  // b5 e1: the forget gate to the 20th
  "b5/e1": () => (1 / (1 + Math.exp(-2))) ** 20,
  // b5 e2: rho^k
  "b5/e2": () => 0.9 ** 50,
  // b5 e3: four gates of n (n + m) + n
  "b5/e3": () => 4 * (512 * (512 + 256) + 512),
  // c1 e1: updates at words 6 to 17
  "c1/e1": () => 17 - 5,
  // c1 e2: 1 + 2 + ... + 16 causal scores
  "c1/e2": () => Array.from({ length: 16 }, (_, i) => i + 1).reduce((a, b) => a + b, 0),
  // c1 e3: scores at 32 tokens over scores at 16 tokens, T (T + 1) / 2
  "c1/e3": () => (32 * 33) / 2 / ((16 * 17) / 2),
  // c2 e1: q . k / sqrt(4)
  "c2/e1": () => dot([3, -1, 2, 0], [1, 2, -1, 4]) / Math.sqrt(4),
  // c2 e2: softmax of the scores (1, 3), then the first component of the blend of (8, 2) and (4, 6)
  "c2/e2": () => {
    const e = [Math.exp(1), Math.exp(3)];
    const a = e.map((x) => x / (e[0] + e[1]));
    return a[0] * 8 + a[1] * 4;
  },
  // c2 e3: the spread of a sum of 64 independent unit-variance products
  "c2/e3": () => Math.sqrt(64),
  // c3 e1: cells strictly above the diagonal of a 12 x 12 matrix
  "c3/e1": () => Array.from({ length: 12 }, (_, i) => i).reduce((a, b) => a + b, 0),
  // c3 e2: masked softmax over the scores (0, 2, 4), weight of the last
  "c3/e2": () => Math.exp(4) / (Math.exp(0) + Math.exp(2) + Math.exp(4)),
  // c3 e3: softmax over (0, 2, 4, 6) first, then the weights of the first three added
  "c3/e3": () => (Math.exp(0) + Math.exp(2) + Math.exp(4)) / (Math.exp(0) + Math.exp(2) + Math.exp(4) + Math.exp(6)),
  // c4 e1: model width over head count
  "c4/e1": () => 640 / 10,
  // c4 e2: four 32 x 32 matrices
  "c4/e2": () => 4 * 32 * 32,
  // c4 e3: 1-based position after the earlier occurrence of the last word
  "c4/e3": () => {
    const s = ["ledger", ":", "zinc", "ruby", "jade", ";", "zinc", "ruby"];
    const t = s.length - 1;
    let j = t - 1;
    while (s[j] !== s[t]) j--;
    return j + 2;
  },
  // c5 e1: pair 3 of a head of width 16, rate theta^(-2p/d)
  "c5/e1": () => Math.pow(10000, (-2 * 3) / 16),
  // c5 e2: one full circle of pair 1 (rate theta^(-2/8) = 0.1) takes 2 pi / rate tokens
  "c5/e2": () => (2 * Math.PI) / Math.pow(10000, (-2 * 1) / 8),
  // c5 e3: rotate (2,0) by 15 * 0.1 and (3,0) by 7 * 0.1, then take the dot product
  "c5/e3": () => {
    const rot = (v: number[], a: number) => [v[0] * Math.cos(a) - v[1] * Math.sin(a), v[0] * Math.sin(a) + v[1] * Math.cos(a)];
    return dot(rot([2, 0], 15 * 0.1), rot([3, 0], 7 * 0.1));
  },
  // c6 e1: silu(2) * 3 with silu(g) = g / (1 + e^-g)
  "c6/e1": () => (2 / (1 + Math.exp(-2))) * 3,
  // c6 e2: three 512 x 1408 matrices in each of 24 layers
  "c6/e2": () => 24 * 3 * 512 * 1408,
  // c6 e3: MLP weights of 2 layers over the micro model's parameter count (embedding + layers * (norm + 4 attention + norm + 3 MLP) + final norm), in percent
  "c6/e3": () => (100 * (2 * 3 * 32 * 64)) / (44 * 32 + 2 * (32 + 4 * 32 * 32 + 32 + 3 * 32 * 64) + 32),
  // c7 e1: third entry of x / rms(x) for x = (-3, 1, 5, 1)
  "c7/e1": () => {
    const x = [-3, 1, 5, 1];
    return x[2] / Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
  },
  // c7 e2: (2 norms per block * 2 blocks + 1 final norm) * width 32
  "c7/e2": () => (2 * 2 + 1) * 32,
  // c7 e3: length of a 32-entry vector whose mean square is 1
  "c7/e3": () => Math.sqrt(32 * 1),
  // c8 e1: vocabulary x width entries in the output matrix
  "c8/e1": () => 32000 * 4096,
  // c8 e2: bandwidth over bytes of weights (7e9 weights at 1 byte)
  "c8/e2": () => 100e9 / (7e9 * 1),
  // c8 e3: per block 4 attention matrices (32x32) + 3 MLP matrices (32x64), two blocks, plus the 44x32 output matrix
  "c8/e3": () => 2 * (4 * 32 * 32 + 3 * 32 * 64) + 44 * 32,
  // c9 e1: softmax of (3, 1, 0) / 2, the top word
  "c9/e1": () => {
    const z = [3, 1, 0].map((v) => Math.exp(v / 2));
    return z[0] / z.reduce((a, b) => a + b, 0);
  },
  // c9 e2: words top-p 0.7 keeps, adding from the top until the running total reaches 0.7
  "c9/e2": () => {
    let total = 0;
    let kept = 0;
    for (const p of [0.4, 0.25, 0.15, 0.1, 0.06, 0.04]) {
      total += p;
      kept += 1;
      if (total >= 0.7 - 1e-12) break;
    }
    return kept;
  },
  // c9 e3: top-k 4 and renormalise, then top-p 0.7 on the renormalised numbers, renormalise: the leader's share
  "c9/e3": () => {
    const top4 = [0.4, 0.25, 0.15, 0.1];
    const s = top4.reduce((a, b) => a + b, 0);
    const q = top4.map((v) => v / s);
    let total = 0;
    let kept = 0;
    for (const v of q) {
      total += v;
      kept += 1;
      if (total >= 0.7 - 1e-12) break;
    }
    return q[0] / q.slice(0, kept).reduce((a, b) => a + b, 0);
  },
  // c10 e1: q = x_i W_Q, k = x_j W_K, score = q k (head width 1)
  "c10/e1": () => dot([2, 1], [1, 2]) * dot([1, 4], [3, -1]),
  // c10 e2: entries of the full 4096 x 4096 matrix over entries of two 4096 x 128 factors
  "c10/e2": () => (4096 * 4096) / (2 * 4096 * 128),
  // c10 e3: attention-weighted sum of the OV effects
  "c10/e3": () => dot([0.7, 0.2, 0.1], [4, -1, 0]),
  // c11 e1: Mistral 7B v0.1 from its shape: queries, keys, values, output, gated MLP, two gains per layer; embedding, untied head, final gain
  "c11/e1": () => {
    const V = 32000, d = 4096, L = 32, H = 32, K = 8, dh = 128, F = 14336;
    const layer = d * H * dh + 2 * d * K * dh + H * dh * d + 3 * d * F + 2 * d;
    return L * layer + 2 * V * d + d;
  },
  // c11 e2: 2 L K d_h x 2 bytes, times 4096 tokens, in GiB
  "c11/e2": () => (2 * 32 * 32 * 128 * 2 * 4096) / 1024 ** 3,
  // c11 e3: the untied head of Llama 3 8B is V x d
  "c11/e3": () => 128256 * 4096,
  // c12 e1: V d + L (4 D^2 + 3 D F + 2 D) + D at D 64, L 4, F 128, V 44
  "c12/e1": () => {
    const V = 44, D = 64, L = 4, F = 128;
    return V * D + L * (4 * D * D + 3 * D * F + 2 * D) + D;
  },
  // c12 e2: the tied count plus a separate D x V head matrix
  "c12/e2": () => {
    const V = 44, D = 32, L = 2, F = 64;
    return V * D + L * (4 * D * D + 3 * D * F + 2 * D) + D + D * V;
  },
  // c12 e3: lower triangle including the diagonal of a 10 x 10 grid, for 4 heads
  "c12/e3": () => {
    let n = 0;
    for (let t = 0; t < 10; t++) for (let s = 0; s <= t; s++) n += 1;
    return 4 * n;
  },
  // d1: C = 6ND; days at 1000 x 4e14 FLOP/s x 40 %; bytes per parameter of mixed-precision AdamW
  "d1/e1": () => 6 * 4e9 * 1e13,
  "d1/e2": () => (6 * 4e9 * 1e13) / (1000 * 4e14 * 0.4) / 86400,
  "d1/e3": () => (7e9 * (2 + 2 + 4 + 4 + 4)) / 1e9,
  // d2: D = 20 N; N = sqrt(C / 120); tokens per parameter over 20
  "d2/e1": () => 20 * 7e9,
  "d2/e2": () => Math.sqrt(1e23 / 120) / 1e9,
  "d2/e3": () => 15e12 / 1e9 / 20,
  // d3: r (d_in + d_out); times 4 matrices and 32 layers; 16 bytes each
  "d3/e1": () => 8 * (4096 + 4096),
  "d3/e2": () => 16 * (4096 + 4096) * 4 * 32,
  "d3/e3": () => (16 * (4096 + 4096) * 4 * 32 * 16) / 1e6,
  // d4: token-weighted mean loss; ChatML overhead of 20 messages and the generation prompt
  "d4/e1": () => (450 * 3.0 + 150 * 1.2) / 600,
  "d4/e2": () => 20 * 5 + 3,
  // d5: PPO clipped objective and the KL-penalised reward
  "d5/e1": () => Math.min(1.35 * 2, Math.min(Math.max(1.35, 0.8), 1.2) * 2),
  "d5/e2": () => Math.min(0.7 * -2, Math.min(Math.max(0.7, 0.8), 1.2) * -2),
  "d5/e3": () => 3.0 - 0.1 * 12,
  // d6: DPO loss; GRPO standardised advantage; TRPO step scale
  "d6/e1": () => Math.log(1 + Math.exp(-0.1 * (2.0 - -1.0))),
  "d6/e2": () => {
    const mean = 3 / 8;
    return (1 - mean) / Math.sqrt(mean * (1 - mean));
  },
  "d6/e3": () => Math.sqrt((2 * 0.01) / 0.5),
  // d7: pass@8 for p = 0.125; unbiased pass@4 from 16 samples with 2 correct; all eight fail at p = 0.05 (percent)
  "d7/e1": () => 100 * (1 - Math.pow(1 - 0.125, 8)),
  "d7/e2": () => passAtK(16, 2, 4),
  "d7/e3": () => 100 * Math.pow(0.95, 8),
  // d8: softmax at temperature 4; p - q at the first score; cross-entropy H(q, p)
  "d8/e1": () => softmax([4 / 4, 2 / 4, 1 / 4])[0],
  "d8/e2": () => 0.5 - 0.7,
  "d8/e3": () => -(0.7 * Math.log(0.5) + 0.2 * Math.log(0.3) + 0.1 * Math.log(0.2)),
  // d9: 95 % half-widths in points, and the item count for 2 points
  "d9/e1": () => 100 * 1.96 * Math.sqrt((0.5 * 0.5) / 100),
  "d9/e2": () => Math.pow((1.96 * 0.5) / 0.02, 2),
  "d9/e3": () => 100 * 1.96 * Math.sqrt((2 * 0.6 * 0.4) / 400),
  // e1: bits per weight with two 16-bit block numbers; Q4_K at 4.5 bits for 7 billion weights (GB); worst error = half a step
  "e1/e1": () => (32 * 4 + 16 + 16) / 32,
  "e1/e2": () => (7e9 * 4.5) / 8 / 1e9,
  "e1/e3": () => (0.09 - -0.06) / 15 / 2,
  // e2: 2 x layers x kv heads x head width x 2 bytes (KiB); times 32,768 tokens (GB); the same with 32 kv heads (GB)
  "e2/e1": () => (2 * 36 * 8 * 128 * 2) / 1024,
  "e2/e2": () => (2 * 36 * 8 * 128 * 2 * 32768) / 1e9,
  "e2/e3": () => (2 * 36 * 32 * 128 * 2 * 32768) / 1e9,
  // e3: three 2048 x 768 matrices per expert, 128 x 48 experts (billions); top 8 of 128 (billions); seconds to stream the misses at 4.5 bits and 2 GB/s
  "e3/e1": () => (3 * 2048 * 768 * 128 * 48) / 1e9,
  "e3/e2": () => (8 * 48 * 3 * 2048 * 768) / 1e9,
  "e3/e3": () => (8 * (1 - 32 / 128) * 48 * 3 * 2048 * 768 * (4.5 / 8)) / 2e9,
  // e4: (1 - a^(k+1)) / (1 - a); divided by the pass cost 1 + k c
  "e4/e1": () => (1 - 0.8 ** 5) / 0.2,
  "e4/e2": () => (1 - 0.8 ** 5) / 0.2 / (1 + 4 * 0.1),
  "e4/e3": () => (1 - 0.5 ** 5) / 0.5 / (1 + 4 * 0.25),
  // e5: tokens/s with the weights read once for 8 users; GB saved by storing a 2,000-token prefix once for 8 conversations
  "e5/e1": () => (8 * 40) / (2.5 + 8 * 0.3),
  "e5/e2": () => (7 * 2000 * 147456) / 1e9,
  // e6: bandwidth / bytes per token; peak / bandwidth with 4 cores x 3.6 GHz x 32 FLOP per cycle; batch at which 2B / bytes reaches the ridge
  "e6/e1": () => 38.4e9 / ((4e9 * 4.5) / 8),
  "e6/e2": () => (4 * 3.6 * 32) / 38.4,
  "e6/e3": () => ((4 * 3.6 * 32) / 38.4) / (2 / (4.5 / 8)),
  // e7: N^2 x 4 bytes (MB); rescaled running sum; 4 T^2 d FLOPs
  "e7/e1": () => (8000 ** 2 * 4) / 1e6,
  "e7/e2": () => 5 * Math.exp(3 - 5) + 2,
  "e7/e3": () => 4 * 8000 ** 2 * 128,
  // f1: blocks x 144 bytes; 6.5625 bits per weight (MB); parameters from file size and bits per weight (billions)
  "f1/e1": () => ((2560 * 9728) / 256) * 144,
  "f1/e2": () => (151936 * 2560 * 210) / 256 / 1e6,
  "f1/e3": () => (2.5e9 * 8) / 4.9 / 1e9,
  // f2: u . h; softmax of (2, 1, 0)
  "f2/e1": () => 1 * 0.6 + -2 * -0.3 + 0.5 * 2.0,
  "f2/e2": () => softmax([2, 1, 0])[0],
  // f3: alpha x u . (mean with - mean without); sigmoid of that shift
  "f3/e1": () => 1.5 * (1 * (1.0 - 0.2) + 1 * (3.0 - 1.0)),
  "f3/e2": () => sigmoid(4.2),
  // f4: expected calibration error; perplexity of a mean log-probability of -2.4; break-even probability p - 3 (1 - p) = 0
  "f4/e1": () => 0.2 * 0.05 + 0.3 * 0.05 + 0.5 * 0.12,
  "f4/e2": () => Math.exp(2.4),
  "f4/e3": () => 3 / 4,
  // g1: active share of Kimi K3 (from the snapshot); bits per weight of the Qwen3 Coder file; bytes read per token at that rate
  "g1/e1": () => (100 * (model("kimi-k3").active_b as number)) / model("kimi-k3").params_b,
  "g1/e2": () => bitsPerWeight(model("qwen3-coder-30b-a3b-instruct")),
  "g1/e3": () => (3.3e9 * bitsPerWeight(model("qwen3-coder-30b-a3b-instruct"))) / 8 / 1e9,
  // g2: Qwen3 4B attention projections (W_Q 2560 x 4096), all four across 36 layers, SwiGLU against squared-ReLU width
  "g2/e1": () => 2560 * (32 * 128),
  "g2/e2": () => 36 * (2 * 2560 * 4096 + 2 * 2560 * 1024),
  "g2/e3": () => (3 * 2560 * 9728) / (2 * 2560),
  // g3: top-k over routed (percent); C(64, 8); tokens per expert for a batch of 4,096 with 22 of 512
  "g3/e1": () => (100 * 8) / 128,
  "g3/e2": () => {
    let c = 1;
    for (let i = 1; i <= 8; i++) c = (c * (64 - 8 + i)) / i;
    return Math.round(c);
  },
  "g3/e3": () => (4096 * 22) / 512,
  // g4: KiB per token of Qwen3 4B; DeepSeek-V4.1-Flash's single 512-wide latent per layer; Kolibri-1's share of an all-full cache at 131,072 tokens
  "g4/e1": () => (2 * 36 * 8 * 128 * 2) / 1024,
  "g4/e2": () => (40 * 512 * 2) / 1024,
  "g4/e3": () => 100 * slidingKeep(50, 4, 512, 131072),
  // g5: attention layers kept by Ornith (8 of 32) and Nemotron-H 8B (4 of 52); break-even length of a 128 x 128 state against a 2 x 128 per-position cache
  "g5/e1": () => (100 * 8) / 32,
  "g5/e2": () => 52 / 4,
  "g5/e3": () => (128 * 128) / (2 * 128),
  // g6: layer passes with the middle twelve three times; the looped block's active parameters; effective size at five trips
  "g6/e1": () => loopWalk(3).length,
  "g6/e2": () => (5.4 - 3.4) / (3 - 1),
  "g6/e3": () => effectiveB(5),
  // g7: log2 3; MB of 2.4 B weights at that rate; bits per weight of BitNet's file
  "g7/e1": () => Math.log2(3),
  "g7/e2": () => (2.4e9 * Math.log2(3)) / 8 / 1e6,
  "g7/e3": () => bitsPerWeight(model("bitnet-b1.58-2b-4t")),
  // g8: whole 4,800-token turns in a 40,960 window; with only the current turn's 4,000 thinking tokens kept, turn k needs (k-1) x 800 + 4,800
  "g8/e1": () => Math.floor(40960 / 4800),
  "g8/e2": () => Math.floor((40960 - 4800) / 800) + 1,
  // g9: expected tokens per pass at a = 0.9, gamma = 7; passes for 1,000 tokens at 3.64 per pass; MTP head at a = 0.8, gamma = 1
  "g9/e1": () => expectedTokens(0.9, 7),
  "g9/e2": () => 1000 / 3.64,
  "g9/e3": () => expectedTokens(0.8, 1),
  // g10: active share of Nemotron-SEA-LION v4.8 30B-A3B; embedding share of Gemma-SEA-LION v4.5 E2B; tokens saved by a regional tokeniser
  "g10/e1": () => 100 * (activeFraction(model("nemotron-sea-lion-v4.8-30b-a3b")) as number),
  "g10/e2": () => 100 * (1 - (model("gemma-sea-lion-v4.5-e2b-it").active_b as number) / model("gemma-sea-lion-v4.5-e2b-it").params_b),
  "g10/e3": () => 100 * (1 - 58 / 92),
  // g11: share of the snapshot's models whose licence class is not open; the Llama monthly-active-user threshold
  "g11/e1": () => (100 * snapshot.models.filter((m) => m.licence_class !== "open").length) / snapshot.models.length,
  "g11/e2": () => 700e6,
  // r1 e1: gamma^3 times the +1 paid on the fourth move
  "r1/e1": () => 0.9 ** 3 * 1,
  // r1 e2: slip 0.2 -> 0.8 right (enters the goal, +1), 0.1 up (wall: stays, 0.5), 0.1 down (0.4)
  "r1/e2": () => 0.8 * 1 + 0.1 * 0.9 * 0.5 + 0.1 * 0.9 * 0.4,
  // r1 e3: smallest k with 0.9^k < 0.01
  "r1/e3": () => Math.ceil(Math.log(0.01) / Math.log(0.9)),
  // r2 e1-e4: TD(0), Q-learning, SARSA, Monte Carlo return
  "r2/e1": () => 0.5 + 0.1 * (-0.04 + 0.9 * 0.7 - 0.5),
  "r2/e2": () => 0.2 + 0.5 * (0 + 0.9 * Math.max(0.5, 0.1, 0.3, 0) - 0.2),
  "r2/e3": () => 0.2 + 0.5 * (0 + 0.9 * 0.1 - 0.2),
  "r2/e4": () => -0.04 - 0.04 * 0.9 - 0.04 * 0.81 + 0.729,
  // r3 e1: pi1 (mu1 - J) with J = 0.7
  "r3/e1": () => 0.7 * (1 - 0.7),
  // r3 e2: reward 5 times (1{a=1} - pi1) for action 2
  "r3/e2": () => 5 * (0 - 0.7),
  // r3 e3, e4: variance of the one-sample estimate, without and with the baseline 5.7
  "r3/e3": () => {
    const est = [6 * (1 - 0.7), 5 * (0 - 0.7)];
    const pr = [0.7, 0.3];
    const m = est[0] * pr[0] + est[1] * pr[1];
    return est[0] ** 2 * pr[0] + est[1] ** 2 * pr[1] - m * m;
  },
  "r3/e4": () => {
    const est = [(6 - 5.7) * (1 - 0.7), (5 - 5.7) * (0 - 0.7)];
    const pr = [0.7, 0.3];
    const m = est[0] * pr[0] + est[1] * pr[1];
    return est[0] ** 2 * pr[0] + est[1] ** 2 * pr[1] - m * m;
  },
  // r3 e5: delta0 + (gamma lambda) delta1 + (gamma lambda)^2 delta2
  "r3/e5": () => 0.5 + 0.72 * -0.2 + 0.72 ** 2 * 0.3,
  // r4 e1: sum of pulls times gap
  "r4/e1": () => 70 * 0 + 20 * 0.1 + 10 * 0.3,
  // r4 e2: mean + sqrt(2 ln t / n)
  "r4/e2": () => 0.5 + Math.sqrt((2 * Math.log(100)) / 10),
  // r4 e3: eps times the mean gap over the five arms times T
  "r4/e3": () => 0.1 * ((0 + 0.1 + 0.15 + 0.2 + 0.25) / 5) * 10000,
  // r4 e4: Beta(8, 4) mean
  "r4/e4": () => (1 + 7) / (1 + 7 + 1 + 3),
  // r5 e1, e2: Bradley-Terry
  "r5/e1": () => 1 / (1 + Math.exp(-1)),
  "r5/e2": () => Math.log(0.8 / 0.2),
  // r5 e3: pi* proportional to pi_ref exp(r / beta)
  "r5/e3": () => {
    const w = [0.5 * Math.exp(0), 0.3 * Math.exp(1), 0.2 * Math.exp(2)];
    return w[2] / (w[0] + w[1] + w[2]);
  },
  // r5 e4: product of three ratios 0.8 / 0.5
  "r5/e4": () => (0.8 / 0.5) ** 3,
  // r5 e5: eps T (T + 1) / 2
  "r5/e5": () => (0.002 * 50 * 51) / 2,
  // r6 e1: Q + c sqrt(ln parent / n)
  "r6/e1": () => 0.6 + 1.4 * Math.sqrt(Math.log(50) / 10),
  // r6 e2: leaves (A, A), (A, A), (B, B)
  "r6/e2": () => 2 / 3,
  // r6 e3: 1 - 0.7^8
  "r6/e3": () => 1 - 0.7 ** 8,
  // s1 e1: 6 N D
  "s1/e1": () => 6 * 7e9 * 2e12,
  // s1 e2: 16 bytes per parameter
  "s1/e2": () => (16 * 1.3e9) / 1e9,
  // s1 e3: 6ND over 1,024 GPUs at 40 % of 989 TFLOP/s, in days
  "s1/e3": () => (6 * 7e9 * 2e12) / (1024 * 989e12 * 0.4) / 86400,
  // s1 e4: 2 m n k
  "s1/e4": () => 2 * 2048 * 4096 * 4096,
  // s2 e1: peak FLOP/s over bandwidth
  "s2/e1": () => 989e12 / 3.35e12,
  // s2 e2: 2 n^3 FLOPs over three n x n bf16 matrices
  "s2/e2": () => (2 * 4096 ** 3) / (3 * 4096 ** 2 * 2),
  // s2 e3: 2 bytes read + 2 written per element, once
  "s2/e3": () => ((1e9 * 4) / 3.35e12) * 1000,
  // s2 e4: B / (1 + 2B/d)
  "s2/e4": () => 512 / (1 + (2 * 512) / 4096),
  // s2 e5: four passes over s x s, 2 bytes each
  "s2/e5": () => 4 * 8192 * 8192 * 2,
  // s3 e1, e2: read from the format table of the lib; e3: smallest k with 3e-8 * 2^k >= 2^-14
  "s3/e1": () => maxFinite(FORMATS.fp16),
  "s3/e2": () => limits(FORMATS.bf16).eps,
  "s3/e3": () => Math.ceil(Math.log2(2 ** -14 / 3e-8)),
  // s4 e1-e4
  "s4/e1": () => bubbleFormula(4, 16),
  "s4/e2": () => 2 + 2 + 12 / 8,
  "s4/e3": () => (16 * 7e9) / 64 / 1e9,
  "s4/e4": () => 2 * (7 / 8) * (1.3e9 * 2),
  // s5 e1: 80 / (120 + 100 - 80); e2: 1 - (1 - J^r)^b; e3: sqrt(J (1 - J) / k)
  "s5/e1": () => 80 / (120 + 100 - 80),
  "s5/e2": () => candidateProbability(0.7, 16, 8),
  "s5/e3": () => Math.sqrt((0.5 * 0.5) / 128),
  // s6 e1, e2: the closed-form optimum of the Chinchilla law; e3: C = 6 N (20 N); e4: 90 + 1 + 2 + 5 + 10
  "s6/e1": () => optimum(TRUE_LAW, 1e23).N,
  "s6/e2": () => optimum(TRUE_LAW, 1e23).D / optimum(TRUE_LAW, 1e23).N,
  "s6/e3": () => Math.sqrt(5.76e23 / 120),
  "s6/e4": () => 0.9 * 100 + 0.1 * (10 + 20 + 50 + 100),
  // m1 e1: floor((n + 2p - k) / s) + 1; e2: k^2 C_in C_out + C_out; e3: the receptive field r = 1, then r += (k - 1) j per layer, j *= stride
  "m1/e1": () => Math.floor((224 + 6 - 7) / 2) + 1,
  "m1/e2": () => 3 * 3 * 3 * 64 + 64,
  "m1/e3": () => {
    const rows = traceStack([["conv 3", 3, 1, 1], ["pool 2", 2, 2, 1], ["conv 3", 3, 1, 1]]).rows;
    return rows[rows.length - 1].rf;
  },
  // m2 e1: (R / P)^2 + 1; e2: 16 * 16 * 3 * 768 + 768; e3: N grows 4x, attention 4 N^2 d grows 16x; e4: 4 N^2 d = 24 N d^2 gives N = 6 d
  "m2/e1": () => vitCosts(336, 14).N,
  "m2/e2": () => vitCosts(224, 16).embedWeights,
  "m2/e3": () => ((448 / 16) ** 2 / (224 / 16) ** 2) ** 2,
  "m2/e4": () => 6 * 768,
  // m3 e1: ln N at chance; e2: exp((0.30 - 0.25) / 0.07); e3: softmax of cosines / 0.01
  "m3/e1": () => Math.log(32768),
  "m3/e2": () => Math.exp((0.3 - 0.25) / 0.07),
  "m3/e3": () => 1 / (1 + Math.exp(-4) + Math.exp(-9)),
  // m4 e1: (336 / 14)^2; e2: 576 tokens x 2 * 32 * 32 * 128 * 2 bytes, in MiB; e3: 2^2 + 1 tiles x 576; e4: 1024 * 4096 + 4096 + 4096^2 + 4096
  "m4/e1": () => vlmTokens(336, false, 1).tokens,
  "m4/e2": () => (576 * kvBytesPerToken(LMS.vic7, "f16")) / 2 ** 20,
  "m4/e3": () => vlmTokens(672, true, 1).tokens,
  "m4/e4": () => projectorParams(1024, 4096),
  // m5 e1: the product of (1 - beta_s) over 500 steps of the linear schedule; e2: sqrt(0.36) * 1 + sqrt(0.64) * (-0.5); e3: (1 + w) 0.8 - w 0.5
  "m5/e1": () => SCHEDULES.linear[499],
  "m5/e2": () => noise(1, -0.5, 0.36),
  "m5/e3": () => (1 + 2) * 0.8 - 2 * 0.5,
  // p1 e1: sigma(logit 0.8 - logit 0.7); e2: 8 x 7 x 6 x 5; e3: exact Bayes on three examples labelled "negative" for a review at p(x) 0.961
  "p1/e1": () => 1 / (1 + Math.exp(-(Math.log(0.8 / 0.2) - Math.log(0.7 / 0.3)))),
  "p1/e2": () => 8 * 7 * 6 * 5,
  "p1/e3": () => iclPredict(Array.from({ length: 3 }, () => ({ text: "delicious friendly", truth: 1 as const, w: 0 as const, ix: 0 })), 0.5).post[1],
  // p2 e1: plurality vote of 5 at p 0.6 with one wrong answer; e2: 1 - 0.8^8; e3: ceil(ln 0.1 / ln 0.8) samples x 400; e4: the same vote at p 0.4
  "p2/e1": () => majorityAcc(0.6, 5, 1),
  "p2/e2": () => passAt(0.2, 8),
  "p2/e3": () => Math.ceil(Math.log(0.1) / Math.log(0.8)) * 400,
  "p2/e4": () => majorityAcc(0.4, 5, 1),
  // p3 e1: ln(1 + 18.5 / 2.5) x 2.2 / (1 + 1.2 (0.25 + 0.75 x 10 / 8)); e2: 4 / sqrt(30); e3: 4 x 1000 characters / 4; e4: 4 / 6
  "p3/e1": () => Math.log(1 + 18.5 / 2.5) * (2.2 / (1 + 1.2 * (0.25 + (0.75 * 10) / 8))),
  "p3/e2": () => 4 / Math.sqrt(30),
  "p3/e3": () => (4 * 1000) / 4,
  "p3/e4": () => 4 / 6,
  // p4 e1: 600 + 50 + 5 (40 + 300); e2: the first round k with 650 + 340 k above the budget; e3: the six prompts 650 + 340 k for k = 0..5; e4: 0.06 / 0.30
  "p4/e1": () => 600 + 50 + 5 * (40 + 300),
  "p4/e2": () => Math.floor((agentBudget(4096) - 650) / 340) + 1,
  "p4/e3": () => Array.from({ length: 6 }, (_, k) => 650 + 340 * k).reduce((a, b) => a + b, 0),
  "p4/e4": () => 0.06 / 0.3,
  // p5 e1: 1.96 sqrt(0.78 x 0.22 / 200); e2: 1 / (1 + 10^(-100 / 400)); e3: (58 - 50) / sqrt(100 x 0.25); e4: sigma(1 x 200 / 100)
  "p5/e1": () => 1.96 * Math.sqrt((0.78 * 0.22) / 200),
  "p5/e2": () => 1 / (1 + 10 ** (-100 / 400)),
  "p5/e3": () => (58 - 50) / Math.sqrt(100 * 0.25),
  "p5/e4": () => 1 / (1 + Math.exp(-2)),
  // p6 e1: 1000 x 0.1 x 0.2 x 0.3; e2: ceil(ln 0.05 / ln 0.995); e3: attacks that leak with the delimiter and the allow-list on; e4: 95 / (95 + 0.02 x 10 000)
  "p6/e1": () => 1000 * 0.1 * 0.2 * 0.3,
  "p6/e2": () => Math.ceil(Math.log(0.05) / Math.log(0.995)),
  "p6/e3": () => ATTACKS.filter((a) => injectSteps(a, { ...NO_DEFENCES, delimit: true, allow: true }).leak).length,
  "p6/e4": () => 95 / (95 + 0.02 * 10000),
  // w1 e1: n_vocab x d_model; e2: 36 layers x 9728 neurons; e3: nearest rank ceil(0.95 n) of sixteen controls
  "w1/e1": () => 151936 * 2560,
  "w1/e2": () => 36 * 9728,
  "w1/e3": () => Math.ceil(0.95 * 16),
  // w2 e1: cos 72 degrees; e2: 1 - 0.9^5 - 5 x 0.1 x 0.9^4; e3: encoder plus decoder, 2560 x (16 x 2560) each
  "w2/e1": () => Math.cos((2 * Math.PI) / 5),
  "w2/e2": () => 1 - 0.9 ** 5 - 5 * 0.1 * 0.9 ** 4,
  "w2/e3": () => 2 * 2560 * (16 * 2560),
  // w3 e1: (4 - (-2)) / (6 - (-2)); e2: (0.40 - 0.05) / (0.62 - 0.05); e3: 3 x 24 x 10 + 2
  "w3/e1": () => (4 - -2) / (6 - -2),
  "w3/e2": () => (0.4 - 0.05) / (0.62 - 0.05),
  "w3/e3": () => 3 * 24 * 10 + 2,
  // w4 e1: 2 + 2 + 12 + 256 x 4 / 8; e2: (2 + 32) x 8 / 32; e3: half a step 0.004 / 2 over 0.020, in per cent; e4: one block per row of 960
  "w4/e1": () => 2 + 2 + 12 + (256 * 4) / 8,
  "w4/e2": () => ((2 + 32) * 8) / 32,
  "w4/e3": () => ((0.004 / 2) / 0.02) * 100,
  "w4/e4": () => 960,
  // w5 e1: 0.030 / 0.012; e2: paired z of the eight differences; e3: 1 - (1 - 0.02275)^10; e4: Holm, the second smallest of four: max(4 x 0.004, 3 x 0.02)
  "w5/e1": () => 0.03 / 0.012,
  "w5/e2": () => paired([0.12, -0.03, 0.08, 0.05, 0.1, -0.02, 0.07, 0.04]).z,
  "w5/e3": () => 1 - (1 - TAIL_2) ** 10,
  "w5/e4": () => Math.max(4 * 0.004, 3 * 0.02),
  // w6 e1: ln sigma(2) - ln sigma(1); e2: KL((0.7311, 0.2689) || (0.8808, 0.1192)); e3: layers 0 to 19 of 32 are skipped
  "w6/e1": () => Math.log(sigmoid(2)) - Math.log(sigmoid(1)),
  "w6/e2": () => {
    const p = [sigmoid(1), 1 - sigmoid(1)];
    const q = [sigmoid(2), 1 - sigmoid(2)];
    return p[0] * Math.log(p[0] / q[0]) + p[1] * Math.log(p[1] / q[1]);
  },
  "w6/e3": () => 20 / 32,
};

describe("exercise answers", () => {
  it("has a formula for every exercise, and no formula for a missing one", async () => {
    const ids: string[] = [];
    for (const [id, load] of Object.entries(LESSON_LOADERS)) for (const e of (await load()).default.exercises) ids.push(`${id}/${e.id}`);
    expect(Object.keys(FORMULAS).sort()).toEqual(ids.sort());
  });
  it("matches the stored answer of each exercise", async () => {
    for (const [id, load] of Object.entries(LESSON_LOADERS)) {
      for (const e of (await load()).default.exercises) {
        const f = FORMULAS[`${id}/${e.id}`]();
        if (e.answer.type !== "number") continue;
        // the stored value is the formula's result to the digits the lesson prints (relative 0.05 %)
        expect(Math.abs(f - e.answer.value), `${id}/${e.id}`).toBeLessThanOrEqual(Math.max(5e-5, 5e-4 * Math.abs(e.answer.value)));
        expect(judge(e.answer, String(f)), `${id}/${e.id} accepts the exact value`).toBe("correct");
      }
    }
  });
  it("rejects a neighbour of every exact answer (tol 0)", async () => {
    for (const [id, load] of Object.entries(LESSON_LOADERS)) {
      for (const e of (await load()).default.exercises) {
        if (e.answer.type !== "number" || e.answer.tol !== 0) continue;
        const step = 2 * (e.answer.abs ?? 0);
        expect(judge(e.answer, String(e.answer.value + step)), `${id}/${e.id} +`).toBe("wrong");
        expect(judge(e.answer, String(e.answer.value - step)), `${id}/${e.id} -`).toBe("wrong");
      }
    }
  });
  it("a8/e2 accepts 1.15e-22 and 1.2e-22 but not 1.1e-22", async () => {
    const e = (await LESSON_LOADERS.a8()).default.exercises.find((x) => x.id === "e2")!;
    expect(judge(e.answer, "1.15e-22")).toBe("correct");
    expect(judge(e.answer, "1.2e-22")).toBe("correct");
    expect(judge(e.answer, "1.1e-22")).toBe("wrong");
  });
  it("agrees that the sigmoid slope is s(1-s)", () => {
    expect(sigmoidSlope(Math.log(99))).toBeCloseTo(0.0099, 6); // sigmoid(ln 99) = 0.99
  });
});
