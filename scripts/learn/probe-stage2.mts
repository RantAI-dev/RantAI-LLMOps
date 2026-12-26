/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Measures, on OUR trained micro model (src/modules/learn/figures/micro/weights.json), the numbers that the lessons of
 * tracks D to W quote from their figures (docs/RENCANA-LEARN-2.md section 2.2 and 3: "re-measured on our model"). It prints
 * one Markdown table per stage so the numbers can be pasted into the lesson edits and the AI log; the vitest checks that pin
 * the key ones live next to the figures.
 *
 *   node --experimental-strip-types scripts/learn/probe-stage2.mts [--stage=S0|S1|...|all]
 *
 * Skeleton (stage S0): the facts about the model that every later probe starts from. Each later stage adds its own
 * `probes.S<n>` entry below (for example S1: d1 parameter and token counts, d7 pass@k on the grammar checker, d9 ledger share)
 * and runs it before the lesson text is adapted.
 */
import { readFileSync } from "node:fs";
import { register } from "node:module";

// the course's libraries import each other through the app's `@/` alias; teach node that alias (scripts/learn/alias-hooks.mjs)
register("./alias-hooks.mjs", import.meta.url);

const here = new URL(".", import.meta.url);
const lib = (name: string) => new URL(`../../src/modules/learn/lib/${name}`, here).href;
const micro = await import(lib("micro.ts"));
const corpus = await import(lib("corpus.ts"));
const { MICRO_CONFIG, deserializeParams, microParamCount, loss } = micro;
const { makeMicroStream, MICRO_CORPORA, MICRO_VOCAB, microWindows, microEncode } = corpus;

type Row = (string | number)[];
type Table = { title: string; head: string[]; rows: Row[] };

const weights = JSON.parse(readFileSync(new URL("../../src/modules/learn/figures/micro/weights.json", here), "utf8"));
const cfg = MICRO_CONFIG;
const params = deserializeParams(weights.params);

function heldOutLoss(): number {
  const held = makeMicroStream(MICRO_CORPORA.held.seed, MICRO_CORPORA.held.sentences);
  const windows: Int32Array[] = microWindows(held.tokens, cfg.ctx + 1);
  let s = 0;
  for (const w of windows) s += loss(cfg, params, w.slice(0, cfg.ctx), w.slice(1, cfg.ctx + 1));
  return s / windows.length;
}

/** Facts every stage's text is checked against. */
function model(): Table {
  const train = makeMicroStream(MICRO_CORPORA.train.seed, MICRO_CORPORA.train.sentences);
  return {
    title: "The micro model (what lessons may say about 'our' model)",
    head: ["quantity", "value"],
    rows: [
      ["parameters", microParamCount(cfg)],
      ["layers x heads x dim", `${cfg.layers} x ${cfg.heads} x ${cfg.dim}`],
      ["vocabulary", MICRO_VOCAB.length],
      ["context", cfg.ctx],
      ["training corpus (tokens)", train.tokens.length],
      ["training steps x batch", `${weights.meta.steps} x ${weights.meta.batch}`],
      ["held-out loss (nats), measured now", heldOutLoss().toFixed(4)],
      ["held-out loss recorded by the trainer", weights.meta.heldOutLoss],
      ["ledger copy accuracy (trainer)", weights.meta.ledgerCopyAccuracy],
    ],
  };
}

/** S1 (track D): the numbers lessons d1 to d9 quote from their figures, measured on our model with the figures' own libraries. */
async function s1(): Promise<Table[]> {
  const L = (n: string) => import(lib(n));
  const { PretrainRun, PRETRAIN } = await L("pretrain.ts");
  const { bestForBudget } = await L("scaling.ts");
  const { lowRank } = await L("lowrank.ts");
  const { runRule } = await L("alignment.ts");
  const { drawAll, summarise, evalRuns, passAtK, RLVR } = await L("rlvr.ts");
  const { DistillRun, DISTILL } = await L("distill.ts");
  const tables: Table[] = [];

  const run = new PretrainRun(0.003);
  const marks = [10, 150, 300, 600, 1000, 1500];
  const rows1: Row[] = [["parameters", microParamCount(cfg)], ["steps x batch x window", `${PRETRAIN.steps} x ${PRETRAIN.batch} x ${cfg.ctx} = ${PRETRAIN.steps * PRETRAIN.batch * cfg.ctx} tokens`]];
  const samples: Row[] = [["step 0", run.sample("ana reads the", 7, 0.7, 11)]];
  while (!run.done) {
    run.one();
    if (marks.includes(run.step)) rows1.push([`loss at step ${run.step}`, `${run.loss.toFixed(3)} (perplexity ${Math.exp(run.loss).toFixed(2)})`]);
    if (run.step % 300 === 0) samples.push([`step ${run.step}`, run.sample("ana reads the", 7, 0.7, 11)]);
  }
  tables.push({ title: "d1: pretraining from scratch (peak lr 0.003, the figure's default)", head: ["quantity", "value"], rows: [...rows1, ...samples] });

  tables.push({
    title: "d2: Chinchilla fit, best split per budget",
    head: ["budget C", "best N", "tokens D", "tokens per parameter", "predicted loss"],
    rows: [1e18, 1e20, 1e21, 1e23].map((C) => {
      const b = bestForBudget(C);
      return [C.toExponential(0), b.N.toExponential(3), b.D.toExponential(3), (b.D / b.N).toFixed(1), b.loss.toFixed(3)];
    }),
  });

  const lay = params.layers[0];
  tables.push({
    title: "d3: share of the squared size kept by a rank-r approximation (layer 1 of our model)",
    head: ["matrix", "shape", "r=1", "r=4", "r=8", "r=16", "r=32"],
    rows: ([["query (wq)", lay.wq, 32, 32], ["output (wo)", lay.wo, 32, 32], ["MLP gate (wGate)", lay.wGate, 32, 64]] as [string, Float32Array, number, number][]).map(([name, m, r, c]) => [
      name, `${r}x${c}`, ...[1, 4, 8, 16, 32].map((k) => (100 * lowRank(m, r, c, k).kept).toFixed(1) + " %"),
    ]),
  });

  const rules = ["pg", "ppo", "trpo", "dpo", "grpo"];
  tables.push({
    title: "d6: five rules, 24 steps from the uniform policy (d6 defaults lr 0.6, beta 0.06, eps 0.2, group 8, delta 0.01)",
    head: ["rule", "P(A) at the end", "largest step (KL)", "PPO clip count"],
    rows: rules.map((r) => {
      const o = { lr: 0.6, beta: 0.06, clip: 0.2, group: 8, delta: 0.01, seed: 3 };
      const res = runRule(r, 24, o);
      return [r, (100 * res.path[24][0]).toFixed(1) + " %", Math.max(...res.steps.map((x: { moved: number }) => x.moved)).toFixed(3), res.clipped];
    }),
  });
  const d5 = (hack: number, beta: number) => runRule("ppo", 30, { lr: 0.8, clip: 0.2, beta, hack }, 4);
  tables.push({
    title: "d5: PPO over 30 steps (lr 0.8, clip 0.2, refresh 4)",
    head: ["setting", "P(A) at the end", "P(B) at the end", "clip count"],
    rows: ([["beta 0.02, no flaw", 0.02, 0], ["beta 0.02, flaw +1.2 on B", 0.02, 1.2], ["beta 0.4, no flaw", 0.4, 0]] as [string, number, number][]).map(([n, b, h]) => {
      const r = d5(h, b);
      return [n, (100 * r.path[30][0]).toFixed(1) + " %", (100 * r.path[30][1]).toFixed(1) + " %", r.clipped];
    }),
  });

  const rl: Row[] = [];
  for (const temp of [0.2, 0.9, 1.6]) {
    const all = drawAll(params, temp);
    const s8 = summarise(all, 8);
    rl.push([temp, `${(100 * s8.rate).toFixed(1)} %`, ...[1, 2, 4, 8, 16].map((k) => (100 * s8.curve[k - 1][1]).toFixed(1) + " %")]);
  }
  tables.push({ title: `d7: ${RLVR.prompts} prompts x ${RLVR.draws} draws checked by the grammar (share = all 16 draws of all prompts; pass@k = unbiased estimator averaged over prompts, so pass@1 equals the share)`, head: ["temperature", "share of draws passing", "pass@1", "pass@2", "pass@4", "pass@8", "pass@16"], rows: rl });
  tables.push({ title: "d7: unbiased pass@k, n = 16, c = 2 (exercise 2)", head: ["k", "pass@k"], rows: [[4, passAtK(16, 2, 4).toFixed(4)]] });

  const ev: Row[] = [];
  for (const [n, temp] of [[20, 0.9], [60, 0.9], [20, 0.1], [5, 0.9]]) {
    const e = evalRuns(params, n, temp);
    ev.push([n, temp, (100 * e.mean).toFixed(1) + " %", "+/- " + (100 * e.sd).toFixed(1), "+/- " + (100 * 1.96 * e.se).toFixed(1), (100 * Math.max(...e.runs)).toFixed(0) + " %", (100 * Math.min(...e.runs)).toFixed(0) + " %"]);
  }
  tables.push({ title: "d9: twenty runs of 'write a well-formed sentence'", head: ["items per run", "temperature", "mean", "spread (sd)", "one run +/- (95 %)", "best", "worst"], rows: ev });
  const share = (() => {
    const t = makeMicroStream(MICRO_CORPORA.train.seed, MICRO_CORPORA.train.sentences);
    return t.kinds.filter((k: string) => k === "ledger").length / t.kinds.length;
  })();
  tables.push({ title: "d9: how many documents of the corpus are ledgers", head: ["quantity", "value"], rows: [["ledger share of training sentences", (100 * share).toFixed(1) + " %"]] });

  const dr = new DistillRun(params);
  const dist: Row[] = [];
  while (!dr.done) {
    dr.one(2.5);
    if ([100, 200, 400, 700].includes(dr.step)) {
      const h = dr.hard.hist[dr.hard.hist.length - 1], s = dr.soft.hist[dr.soft.hist.length - 1];
      dist.push([dr.step, h[1].toFixed(3), s[1].toFixed(3), (h[1] - s[1]).toFixed(3)]);
    }
  }
  tables.push({ title: `d8: held-out loss of the two students (temperature 2.5, ${DISTILL.steps} steps)`, head: ["step", "right answer only", "teacher's distribution", "difference"], rows: dist });
  return tables;
}

/** S2 (tracks E and F): the numbers lessons e1 to f4 quote from their figures, measured with the figures' own libraries. */
async function s2(): Promise<Table[]> {
  const L = (n: string) => import(lib(n));
  const { quantSweep, quantBlock } = await L("quant.ts");
  const { KV_MODELS, kvPerToken, serveGain, serveTotal, ridgePoint, roofOps, attainable, scoreMatrixMB, tiledMB, weightBytesQ4 } = await L("serving.ts");
  const { simulateMoe, loadSpread, MOE } = await L("moe.ts");
  const { specRuns, speculateGreedy, greedyContinue, SPEC_PROMPTS } = await L("speculative.ts");
  const { logitLens, contrastDirection, steerProbs, STEER_PROMPT, STEER_SETS, heldOutPredictions, calibrationBins } = await L("interp.ts");
  const tables: Table[] = [];
  const word = (id: number) => MICRO_VOCAB[id];
  const pct = (v: number, d = 1) => (100 * v).toFixed(d) + " %";

  // e1: four consecutive rows of layer 1's gate matrix (the figure's 256 weights), quantised at every width
  const gate = params.layers[0].wGate;
  const seg = (row: number) => Float32Array.from({ length: 256 }, (_, i) => gate[((row * 64 + i) % 2048)]);
  tables.push({
    title: "e1: relative error and bits per weight, row 7 (256 real weights of layer 1's gate matrix), block 32",
    head: ["bits", "relative error", "bits per weight"],
    rows: quantSweep(seg(7), 32).map((r: { bits: number; relative: number; bpw: number }) => [r.bits, pct(r.relative, 2), r.bpw.toFixed(2)]),
  });
  tables.push({
    title: "e1: 4 bits at other block sizes (row 7)",
    head: ["block", "relative error", "bits per weight"],
    rows: [8, 16, 32, 64, 128].map((b) => { const q = quantBlock(seg(7), 4, b); return [b, pct(q.relative, 2), q.bpw.toFixed(2)]; }),
  });
  // e2
  tables.push({
    title: "e2: KV cache per token and at 8k context (16-bit), against weights at 4.5 bits",
    head: ["model", "per token (KiB)", "8,192 tokens (GB)", "weights Q4 (GB)"],
    rows: KV_MODELS.map((m: { label: string; layers: number; kvHeads: number; headDim: number; params: number }) => {
      const per = kvPerToken(m, 2);
      return [m.label, (per / 1024).toFixed(2), ((per * 8192) / 1e9).toFixed(4), (weightBytesQ4(m.params) / 1e9).toFixed(4)];
    }),
  });
  // e3
  const moe: Row[] = [];
  for (const [k, b, bal] of [[2, 3, true], [2, 3, false], [2, 8, true], [2, 1, true], [1, 3, true], [4, 3, true]] as [number, number, boolean][]) {
    const st = simulateMoe(k, b, bal);
    const last = st[MOE.tokens - 1];
    moe.push([k, b, bal ? "on" : "off", last.hits, last.loads, last.evictions, pct(last.hits / (last.hits + last.loads), 0), loadSpread(last.load).toFixed(1) + "x"]);
  }
  tables.push({ title: "e3: 22 tokens, 8 experts", head: ["top-k", "resident", "balancing", "hits", "loads", "evictions", "hit rate", "busiest / quietest"], rows: moe });
  // e4
  const e4: Row[] = [];
  for (const mode of ["greedy", "sampled"]) for (const k of [1, 2, 4, 8]) e4.push([mode, k, specRuns(params, k, mode, 5).perPass.toFixed(2)]);
  tables.push({ title: "e4: tokens committed per target pass (14 runs, run #5)", head: ["acceptance", "tokens drafted", "tokens per pass"], rows: e4 });
  const same: Row[] = SPEC_PROMPTS.map((pr: string) => {
    const ids = MICRO_VOCAB ? pr.split(" ").map((w) => MICRO_VOCAB.indexOf(w)) : [];
    const a = speculateGreedy(params, ids, 24, 4, 9);
    const b = greedyContinue(params, ids, 24);
    return [pr, a.words.join(" ") === b.join(" ") ? "identical" : "DIFFERENT", `${a.passes} passes for 24 words`];
  });
  tables.push({ title: "e4: greedy speculative output against plain greedy decoding (k = 4, 24 words)", head: ["prompt", "result", "target passes"], rows: same });
  // e5
  tables.push({
    title: "e5: work done in the same time against one at a time (default: batched + shared prompt)",
    head: ["conversations", "gain, batched and shared", "gain, batched only", "total time batched+shared"],
    rows: [1, 2, 5, 8].map((u) => [u, serveGain(u, true, true).toFixed(2) + "x", serveGain(u, true, false).toFixed(2) + "x", serveTotal(u, true, true).toFixed(2)]),
  });
  // e6
  const roof: Row[] = [];
  for (const [peak, bw, batch, bits] of [[460.8, 38.4, 1, 4], [460.8, 38.4, 4, 4], [460.8, 38.4, 1, 16]] as number[][]) {
    const ops = roofOps(batch, bits);
    roof.push([`${peak} GFLOP/s, ${bw} GB/s, batch ${batch}, ${bits}-bit`, "ridge " + ridgePoint(peak, bw).toFixed(2), ...ops.map((o: { intensity: number }) => `${o.intensity.toFixed(2)} -> ${attainable(peak, bw, o.intensity).toFixed(1)}`)]);
  }
  tables.push({ title: "e6: roofline (intensity -> attainable GFLOP/s of decode, prefill, attention, matmul)", head: ["machine", "ridge", "decode", "prefill", "attention", "matmul"], rows: roof });
  tables.push({ title: "e7: MB held for one head", head: ["context", "tile", "full matrix (MB)", "tiled (MB)"], rows: [[8192, 128, scoreMatrixMB(8192).toFixed(1), tiledMB(8192, 128).toFixed(3)], [65536, 128, scoreMatrixMB(65536).toFixed(0), tiledMB(65536, 128).toFixed(3)], [8000, 128, scoreMatrixMB(8000).toFixed(1), tiledMB(8000, 128).toFixed(3)]] });
  // f2
  const sentence = "ledger : iron tin gold ; iron tin gold";
  const ids = sentence.split(" ").map((w) => MICRO_VOCAB.indexOf(w));
  const lens = logitLens(params, ids, 3);
  tables.push({
    title: `f2: logit lens on "${sentence}" (top word and p, bottom stage = embeddings)`,
    head: ["position word", "embedding", "after block 1", "final"],
    rows: ids.map((id: number, t: number) => [word(id), ...[0, 1, 2].map((s) => `${word(lens[s][t][0].id)} ${pct(lens[s][t][0].p, 0)}`)]),
  });
  // f3
  const f3: Row[] = [];
  for (const dirName of ["map", "verb"] as const) for (const stage of [0, 1, 2]) {
    const dir = contrastDirection(params, STEER_SETS[dirName].plus, STEER_SETS[dirName].minus, stage);
    const base = steerProbs(params, microEncode(STEER_PROMPT), dir, stage, 0);
    const topId = (p: ArrayLike<number>) => Array.from(p).map((v, i) => [v, i]).sort((a, b) => b[0] - a[0])[0][1];
    const row: Row = [dirName, stage, `${word(topId(base))} ${pct(base[topId(base)], 0)}`];
    for (const a of [0.25, 0.5, 1, 2, -1]) { const p = steerProbs(params, microEncode(STEER_PROMPT), dir, stage, a); row.push(`${word(topId(p))} ${pct(p[topId(p)], 0)} (map ${pct(p[MICRO_VOCAB.indexOf("map")], 0)})`); }
    f3.push(row);
  }
  tables.push({ title: `f3: steering "${STEER_PROMPT}"`, head: ["direction", "stage", "untouched top", "alpha 0.25", "alpha 0.5", "alpha 1", "alpha 2", "alpha -1"], rows: f3 });
  // f4
  const preds = heldOutPredictions(params);
  const f4: Row[] = [];
  for (const b of [5, 10, 20]) { const c = calibrationBins(preds, b); const top = c.rows.filter((r: { n: number }) => r.n).slice(-1)[0]; f4.push([b, c.total, pct(c.ece, 2), `${pct(top.confidence, 0)} said, ${pct(top.accuracy, 0)} right (n ${top.n})`]); }
  tables.push({ title: "f4: reliability of the model's top choice on held-out text", head: ["bins", "predictions", "ECE", "highest bin"], rows: f4 });
  const c10 = calibrationBins(preds, 10);
  tables.push({ title: "f4: ten bins", head: ["bin", "n", "mean confidence", "accuracy"], rows: c10.rows.map((r: { lo: number; n: number; confidence: number; accuracy: number }) => [r.lo.toFixed(1), r.n, pct(r.confidence, 0), pct(r.accuracy, 0)]) });
  return tables;
}

/** S3 (track G): the numbers lessons g1 to g11 quote from the catalogue snapshot and their figures. */
async function s3(): Promise<Table[]> {
  const cat = await import(lib("catalog.ts"));
  const tern = await import(lib("ternary.ts"));
  const data = cat.parseCatalog(JSON.parse(readFileSync(new URL("../../src/modules/learn/figures/data/models.json", here), "utf8")));
  const by = (id: string) => data.models.find((m: { id: string }) => m.id === id);
  const tables: Table[] = [];
  const f2 = (x: number, d = 2) => x.toFixed(d);
  const non = data.models.filter((m: { licence_class: string }) => m.licence_class !== "open").length;
  const sparse = cat.sparseRows(data.models);
  tables.push({ title: "snapshot counts", head: ["what", "value"], rows: [
    ["models", data.models.length], ["architectures", new Set(data.models.map((m: { arch: string }) => m.arch)).size],
    ["sparse rows (g3)", sparse.length], ["licence_class not open (g11)", `${non} of ${data.models.length} = ${f2((100 * non) / data.models.length)} %`],
    ["unplaced in g1 (no active count)", cat.placeModels(data.models, false).unplaced.length],
    ["dense models off the diagonal", data.models.filter((m: { family: string; active_b: number; params_b: number }) => m.family === "dense" && m.active_b !== m.params_b).map((m: { id: string }) => m.id).join(", ") || "none"],
  ] });
  const k3 = by("kimi-k3"), q3c = by("qwen3-coder-30b-a3b-instruct"), bit = by("bitnet-b1.58-2b-4t"), gem = by("gemma-sea-lion-v4.5-e2b-it"), nsl = by("nemotron-sea-lion-v4.8-30b-a3b");
  tables.push({ title: "exercise inputs read from the data (g1, g3, g7, g10)", head: ["quantity", "value"], rows: [
    ["g1 e1 Kimi K3 active share %", f2(100 * cat.activeFraction(k3), 3)], ["g1 e2 Qwen3 Coder bits per weight", f2(cat.bitsPerWeight(q3c), 3)],
    ["g1 e3 GB read per token", f2((3.3e9 * cat.bitsPerWeight(q3c)) / 8 / 1e9, 3)], ["g3 e1 top-k / routed %", f2((100 * 8) / 128, 2)],
    ["g3 e1 active share %", f2(100 * cat.activeFraction(q3c), 1)], ["g7 e3 BitNet file bits per weight", f2(cat.bitsPerWeight(bit), 3)],
    ["g10 e1 Nemotron-SEA-LION active %", f2(100 * cat.activeFraction(nsl), 2)], ["g10 e2 Gemma E2B embedding share %", f2(100 * (1 - gem.active_b / gem.params_b), 1)],
  ] });
  const kv = data.models.map((m: unknown) => ({ m: m as { id: string; name: string }, k: cat.kvKiBPerToken(m) })).filter((x: { k: unknown }) => x.k).sort((a: { k: { kb: number } }, b: { k: { kb: number } }) => a.k.kb - b.k.kb);
  tables.push({ title: "g4: cache per token, and GiB at 16k and 128k", head: ["model", "KiB/token", "how", "GiB at 16,384", "GiB at 131,072"], rows: kv.map((x: { m: { name: string }; k: { kb: number; how: string } }) => [x.m.name, f2(x.k.kb, 1), x.k.how, f2(cat.cacheGiB(x.k.kb, 16384), 2), f2(cat.cacheGiB(x.k.kb, 131072), 2)]) });
  tables.push({ title: "g4 e3: Kolibri-1 sliding keep at 131,072", head: ["share kept %"], rows: [[f2(100 * cat.slidingKeep(50, 4, 512, 131072), 4)]] });
  tables.push({ title: "g5: hybrids, attention layers and cache at 65,536", head: ["stack", "attention layers", "GiB at 65,536", "GiB at 262,144"], rows: cat.STACKS.map((st: { name: string; layers: number; pattern: (i: number) => string }) => [st.name, cat.attentionLayers(st), f2(cat.stackCacheGiB(st, 65536), 2), f2(cat.stackCacheGiB(st, 262144), 2)]) });
  tables.push({ title: "g6: looped layers", head: ["times", "layers a token runs", "effective B"], rows: [1, 2, 3, 4, 5].map((t) => [t, cat.loopWalk(t).length, f2(cat.effectiveB(t), 1)]) });
  tables.push({ title: "g3-routing: share of the chosen total, default spread 1, top-k 2", head: ["router", "e1", "e2", "sum of all eight"], rows: cat.ROUTERS.map((r: { label: string; fn: (z: number[]) => number[] }) => { const w = r.fn(cat.ROUTER_BASE); const t = cat.routeTopK(w, 2); return [r.label, f2(t.pct[0], 0) + " %", f2(t.pct[1], 0) + " %", f2(w.reduce((a, b) => a + b, 0), 2)]; }) });
  tables.push({ title: "g9: expected tokens per pass (a = 0.9, gamma 7), and the figure's seeded draw", head: ["k", "acc", "accepted", "committed"], rows: [[7, 0.9, cat.acceptedPrefix(7, 0.9), cat.acceptedPrefix(7, 0.9) + 1], [7, 0.5, cat.acceptedPrefix(7, 0.5), cat.acceptedPrefix(7, 0.5) + 1], [4, 1, cat.acceptedPrefix(4, 1), cat.acceptedPrefix(4, 1) + 1], [2, 0.3, cat.acceptedPrefix(2, 0.3), cat.acceptedPrefix(2, 0.3) + 1]] });
  tables.push({ title: "g9 e1/e3", head: ["quantity", "value"], rows: [["(1-0.9^8)/(1-0.9)", f2(cat.expectedTokens(0.9, 7), 3)], ["MTP a=0.8 gamma=1", f2(cat.expectedTokens(0.8, 1), 2)], ["1000 / 3.64", f2(1000 / 3.64, 1)]] });
  const trows: Row[] = [];
  for (const d of ["circle", "xor", "gauss", "spiral"] as const) {
    const t = new tern.TernarySession(d);
    for (const target of [20, 100, 300]) { while (t.epoch < target) t.train(10); const h = t.hist; const last = (a: number[][]) => f2(100 * a[a.length - 1][1], 1); trows.push([d, t.epoch, last(h.full), last(h.rounded), last(h.tern)]); }
    const sh = tern.ternaryShare(t.tern.shadow[1]);
    trows.push([d, "weights -1/0/+1 %", f2(100 * sh.minus, 0), f2(100 * sh.zero, 0), f2(100 * sh.plus, 0)]);
  }
  tables.push({ title: "g7: accuracy % (full / rounded after / trained ternary) after n epochs, and the middle layer's ternary shares", head: ["data", "epoch", "full", "rounded after", "trained ternary"], rows: trows });
  return tables;
}

/** S4 (tracks R and S): the numbers lessons r1 to s6 quote from their figures, and the four answers the converter could not compute. */
async function s4(): Promise<Table[]> {
  const rl = await import(lib("rl.ts"));
  const ff = await import(lib("floatfmt.ts"));
  const mh = await import(lib("minhash.ts"));
  const sy = await import(lib("systems.ts"));
  const tables: Table[] = [];
  const f = (x: number, d = 3) => x.toFixed(d);
  // r1: value iteration at the defaults (gamma 0.9, slip 0.2, step -0.04)
  const vi = rl.valueIteration(0.9, 0.2, -0.04, 60);
  const q = (k: number) => [0, 1, 2, 3].map((a) => rl.qOf(vi.Vs[k], rl.START, a, 0.9, 0.2, -0.04));
  tables.push({ title: "r1: Q(S,a) after k sweeps at the defaults, and V(S)", head: ["k", "up", "right", "down", "left", "V_k+1(S)=max", "largest change", "bound g^(k-1)*d1"], rows: [0, 1, 5, 6, 60].map((k) => { const qs = q(k); return [k, ...qs.map((v: number) => f(v)), f(Math.max(...qs)), k ? f(vi.deltas[k], 5) : "-", k ? f(vi.deltas[1] * 0.9 ** (k - 1), 5) : "-"]; }) });
  tables.push({ title: "r1: V after 1 and 5 sweeps, the cells next to the goal and the start", head: ["k", "goal-side cell (0,3)", "(2,4)", "(1,0)", "start (3,0)"], rows: [1, 5, 6].map((k) => [k, f(vi.Vs[k][3]), f(vi.Vs[k][14]), f(vi.Vs[k][5]), f(vi.Vs[k][15])]) });
  // r2: Q-learning, defaults
  const Vs = rl.valueIteration(0.9, 0.2, -0.04, 200).Vs[200];
  const piStar = rl.greedyPolicy(Vs, 0.9, 0.2, -0.04);
  const opt = rl.policyReturn(piStar, 0.2, -0.04, 4000, 11);
  const r2rows: Row[] = [];
  for (const [algo, eps, alpha, eps_n] of [["q", 0.1, 0.3, 50], ["q", 0.1, 0.3, 500], ["sarsa", 0.1, 0.3, 500], ["q", 0, 0.3, 50], ["q", 0.1, 1, 500]] as const) {
    const res = rl.tdControl({ algo, eps, alpha, episodes: eps_n, seed: 7 });
    const last = res.returns.slice(-50);
    const free = rl.gridStates().filter((s: number) => !rl.isTerminal(s));
    let agree = 0;
    for (const s of free) { const qq = res.Q[s]; if (Math.max(...qq) - Math.min(...qq) > 1e-12 && qq.indexOf(Math.max(...qq)) === piStar[s]) agree++; }
    r2rows.push([algo, eps, alpha, eps_n, f(last.reduce((a: number, b: number) => a + b, 0) / last.length), f(opt), `${agree} of ${free.length}`, free.filter((s: number) => Math.max(...res.Q[s]) === 0).length]);
  }
  tables.push({ title: "r2: Q-learning/SARSA (seed 7), mean return of the last 50, optimal policy's mean, greedy = optimal, cells never updated", head: ["rule", "eps", "alpha", "episodes", "mean last 50", "optimal", "greedy=opt", "zero cells"], rows: r2rows });
  // r3
  const r3rows: Row[] = [];
  for (const [N, offset] of [[8, 0], [8, 2], [8, 5], [32, 2], [64, 2]] as const) {
    const est = rl.pgEstimates({ theta: rl.PG.theta, mu: rl.PG.mu, sigma: 0.3, offset, N, reps: 200, seed: 3 });
    const a = rl.moments(est.none), b = rl.moments(est.base), tg = rl.trueGrad(rl.PG.theta, rl.PG.mu);
    r3rows.push([N, offset, f(a.total), f(b.total), f(a.total / b.total, 1), tg.g.map((v: number) => f(v, 3)).join(" "), a.mean.map((v: number) => f(v, 3)).join(" "), b.mean.map((v: number) => f(v, 3)).join(" ")]);
  }
  tables.push({ title: "r3: variance summed over theta without / with the leave-one-out baseline (sigma 0.3, seed 3), true gradient and means", head: ["N", "offset", "no baseline", "baseline", "ratio", "true grad", "mean none", "mean base"], rows: r3rows });
  // r4
  const r4rows: Row[] = [];
  for (const [T, gap, eps, runs] of [[10000, 0.2, 0.1, 12], [1000, 0.2, 0.1, 12], [10000, 0.05, 0.1, 12], [20000, 0.2, 0.1, 12], [10000, 0.3, 0.01, 12], [10000, 0.2, 0.3, 12]] as const) {
    const means = rl.raceMeans(gap);
    const out = (["eps", "ucb", "ts"] as const).map((alg) => rl.race(alg, means, T, runs, 1, eps));
    const em = out[0].mean, half = em[Math.floor(em.length / 2)];
    const gapMean = means.reduce((p: number, qv: number) => p + (means[0] - qv), 0) / means.length;
    r4rows.push([T, gap, eps, runs, ...out.map((o) => f(o.final, 1)), ...out.map((o) => f(100 * o.best, 1)), f(eps * gapMean, 4), f((em[em.length - 1][1] - half[1]) / (em[em.length - 1][0] - half[0]), 4)]);
  }
  tables.push({ title: "r4: final regret (eps-greedy, UCB1, Thompson), best-arm share %, slope predicted and measured (seed 1)", head: ["T", "gap", "eps", "runs", "eps-greedy", "UCB1", "Thompson", "best% eps", "best% UCB", "best% TS", "slope predicted", "slope measured"], rows: r4rows });
  // r5
  const r5rows: Row[] = [];
  for (const [sigmaE, demos, rounds, seed] of [[0, 1, 2, 5], [0, 1, 0, 5], [0, 1, 1, 5], [0, 1, 5, 5], [0.2, 1, 2, 5], [0.4, 1, 2, 5], [0, 8, 2, 5], [0, 1, 2, 6], [0, 1, 2, 7]] as const) {
    const r = rl.imitation({ sigmaE, rounds, seed, demos });
    r5rows.push([sigmaE, demos, rounds, seed, `${Math.round(100 * r.BC.crash)} %`, `${Math.round(100 * r.DAG.crash)} %`, `${Math.round(100 * r.EX.crash)} %`, r.nData, r.nAgg]);
  }
  tables.push({ title: "r5-dagger: crashed share in 40 test drives (behaviour cloning, DAgger, expert)", head: ["expert noise", "demos", "rounds", "seed", "BC", "DAgger", "expert", "labels BC", "labels DAgger"], rows: r5rows });
  const btrows: Row[] = [];
  for (const [M, flip, seed] of [[120, 0.1, 4], [10, 0.1, 4], [2000, 0.1, 4], [2000, 0, 4], [2000, 0.4, 4]] as const) {
    const pairs = rl.btData(rl.BT_TRUE, M, flip, seed), fit = rl.btFit(6, pairs);
    let ok = 0, all = 0;
    for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) { all++; if (Math.sign(fit.r[j] - fit.r[i]) === Math.sign(rl.BT_TRUE[j] - rl.BT_TRUE[i])) ok++; }
    const mT = rl.BT_TRUE.reduce((a: number, b: number) => a + b, 0) / 6;
    btrows.push([M, flip, seed, `${ok} of ${all}`, f(fit.ll / M), fit.r.map((v: number) => f(v, 2)).join(" "), rl.BT_TRUE.map((v: number) => f(v - mT, 2)).join(" "), f((Math.max(...fit.r) - Math.min(...fit.r)) / (Math.max(...rl.BT_TRUE) - Math.min(...rl.BT_TRUE)), 2)]);
  }
  tables.push({ title: "r5-bt: pairs in the right order, log-likelihood per comparison, fitted vs true (centred), spread ratio", head: ["comparisons", "label noise", "seed", "pairs ok", "ll/comp", "fitted", "true (centred)", "spread/true"], rows: btrows });
  // r6
  const tree = rl.gameTree();
  const r6rows: Row[] = [];
  for (const seed of [1, 2, 3]) for (const [iters, c] of [[12, 1.4], [20, 1.4], [40, 1.4], [300, 1.4], [40, 0], [40, 2.5]] as const) {
    const res = rl.mcts(tree, iters, c, seed);
    const kids = tree[0].kids;
    const most = kids.reduce((b: number, k: number) => (res.after.N[k] > res.after.N[b] ? k : b), kids[0]);
    r6rows.push([seed, iters, c, tree[most].name, kids.map((k: number) => `${tree[k].name} N=${res.after.N[k]} Q=${res.after.N[k] ? f(res.after.W[k] / res.after.N[k], 2) : "-"}`).join("; ")]);
  }
  tables.push({ title: "r6: root moves after n iterations (most visited first column) and random play's rating of b and c", head: ["seed", "iterations", "c", "most visited", "root children"], rows: r6rows });
  tables.push({ title: "r6: random play and minimax", head: ["move", "random play", "minimax (1 = A wins)"], rows: tree[0].kids.map((k: number) => [tree[k].name, f(rl.randomValue(tree, k), 3), rl.minimax(tree, k)]) });
  // s1
  const c7 = sy.trainingCost({ N: 7e9, D: 2e12, prec: "mixed", opt: "adamw", gpu: "H100", mfu: 0.4, gpus: 1000, ckpt: false });
  tables.push({ title: "s1: 7B model, 2T tokens, H100 at 40 % MFU, 1,000 GPUs", head: ["quantity", "value"], rows: [["6ND FLOPs", c7.flops.toExponential(3)], ["GPU-days", f(c7.gpuDays, 0)], ["wall clock on 1,000 GPUs (days)", f(c7.wallSeconds / 86400, 2)], ["tokens/s per GPU", f(c7.tokensPerGpuPerSecond, 0)], ["bytes per parameter", c7.bytesPerParam], ["model state GB", f(c7.stateTotal / 1e9, 1)], ["activations GB (1 sequence)", f(c7.activations / 1e9, 1)], ["layers x width", `${c7.layers} x ${c7.width} (${c7.shapeName})`], ["attention share at 4k", f(100 * c7.attnShare, 1) + " %"], ["GPUs' worth of memory (90 % usable)", c7.gpusNeeded]] });
  const alt = (prec: string, opt: string) => sy.stateBytes(prec, opt).reduce((a: number, b: { b: number }) => a + b.b, 0);
  tables.push({ title: "s1: bytes per parameter", head: ["mixed AdamW", "mixed SGD+momentum", "mixed plain SGD", "fp32 AdamW"], rows: [[alt("mixed", "adamw"), alt("mixed", "sgdm"), alt("mixed", "sgd"), alt("fp32", "adamw")]] });
  // s2
  const fu = sy.fusion(4, 2 ** 27, sy.GPUS.H100);
  tables.push({ title: "s2: four ops on 2^27 elements, H100", head: ["quantity", "value"], rows: [["bytes unfused", sy.bytesH(fu.unfusedBytes)], ["bytes fused", sy.bytesH(fu.fusedBytes)], ["time unfused", sy.dur(fu.unfusedTime)], ["time fused", sy.dur(fu.fusedTime)], ["speed-up", f(fu.unfusedTime / fu.fusedTime, 2) + "x"], ["fused FLOP/B", f(fu.fusedIntensity, 2)], ["ridge FLOP/B", f(sy.GPUS.H100.bf16 / sy.GPUS.H100.bw, 0)]] });
  // s3
  const bf = ff.encode(0.1, ff.FORMATS.bf16), f16 = ff.encode(0.1, ff.FORMATS.fp16), e4 = ff.encode(0.1, ff.FORMATS.e4m3);
  const bits = (e: { field: number; mant: number }, F: { E: number; M: number }) => `0 ${e.field.toString(2).padStart(F.E, "0")} ${e.mant.toString(2).padStart(F.M, "0")}`;
  tables.push({ title: "s3: 0.1 in three formats", head: ["format", "bits (sign exponent mantissa)", "stored value", "relative error"], rows: [["bf16", bits(bf, ff.FORMATS.bf16), String(bf.value), (Math.abs(bf.value - 0.1) / 0.1).toExponential(2)], ["fp16", bits(f16, ff.FORMATS.fp16), String(f16.value), (Math.abs(f16.value - 0.1) / 0.1).toExponential(2)], ["fp8 e4m3", bits(e4, ff.FORMATS.e4m3), String(e4.value), (Math.abs(e4.value - 0.1) / 0.1).toExponential(2)]] });
  const g16 = ff.gradientShares(ff.FORMATS.fp16, 0), g16s = ff.gradientShares(ff.FORMATS.fp16, 12), gb = ff.gradientShares(ff.FORMATS.bf16, 0);
  tables.push({ title: "s3: gradient shares (zero or overflow / subnormal / normal) and answers", head: ["what", "value"], rows: [["fp16, loss scale 1", `${f(100 * g16.zeroOrOverflow, 1)} / ${f(100 * g16.subnormal, 1)} / ${f(100 * g16.normal, 1)} %`], ["fp16, loss scale 2^12", `${f(100 * g16s.zeroOrOverflow, 1)} / ${f(100 * g16s.subnormal, 1)} / ${f(100 * g16s.normal, 1)} %`], ["bf16, loss scale 1", `${f(100 * gb.zeroOrOverflow, 1)} / ${f(100 * gb.subnormal, 1)} / ${f(100 * gb.normal, 1)} %`], ["e1: largest finite fp16", ff.maxFinite(ff.FORMATS.fp16)], ["e2: bf16 spacing at 1 (2^-M)", ff.limits(ff.FORMATS.bf16).eps], ["e4m3 max", ff.maxFinite(ff.FORMATS.e4m3)], ["e5m2 max", ff.maxFinite(ff.FORMATS.e5m2)], ["fp16 smallest subnormal", ff.limits(ff.FORMATS.fp16).minSub]] });
  // s4
  const bub: Row[] = [];
  for (const [p, m] of [[4, 8], [4, 4], [8, 8], [8, 32], [2, 1], [16, 8]] as const) for (const k of ["gpipe", "1f1b"] as const) { const r = sy.pipeline(p, m, k); bub.push([p, m, k, f(100 * r.bubble, 2) + " %", f(100 * sy.bubbleFormula(p, m), 2) + " %", r.T]); }
  tables.push({ title: "s4: simulated bubble against (p-1)/(m+p-1)", head: ["p", "m", "schedule", "simulated", "formula", "makespan"], rows: bub });
  const plan = sy.parallelPlan({ N: 70e9, dp: 8, tp: 4, pp: 4, m: 8, zero: 1, sched: "1f1b" });
  tables.push({ title: "s4: the default plan (70B, DP 8, TP 4, PP 4, 8 micro-batches, ZeRO 1, 1F1B)", head: ["quantity", "value"], rows: [["GPUs", plan.gpus], ["weights", sy.bytesH(plan.weights)], ["gradients", sy.bytesH(plan.gradients)], ["optimiser", sy.bytesH(plan.optimiser)], ["activations", sy.bytesH(plan.activations)], ["total", sy.bytesH(plan.total)], ["DP bytes", sy.bytesH(plan.dpBytes)], ["TP bytes", sy.bytesH(plan.tpBytes)], ["PP bytes", sy.bytesH(plan.ppBytes)]] });
  // s5
  const crawl = mh.makeCrawl();
  const np = mh.nearPairsWithAndWithoutExtraction(crawl);
  const pr = mh.runPipeline(crawl, mh.DEFAULT_SETTINGS);
  tables.push({ title: "s5: the crawl with all stages on, and near pairs with and without text extraction (threshold 0.70, 128 hashes)", head: ["stage", "documents", "words"], rows: pr.counts.map((c: { name: string; docs: number; words: number }) => [c.name, c.docs, c.words]) });
  tables.push({ title: "s5: near-duplicate pairs", head: ["extraction", "pairs truly >= 0.70", "flagged"], rows: [["on", np.withExtraction.truePairs, np.withExtraction.flagged], ["off", np.withoutExtraction.truePairs, np.withoutExtraction.flagged], ["bands x rows at 128 hashes, thr 0.7", `${pr.near.bands.b} x ${pr.near.bands.r} (midpoint ${f(pr.near.bands.at, 2)})`, ""], ["masked emails/phones", pr.masked, ""]] });
  const hrows: Row[] = [];
  for (const k of [16, 64, 128, 256]) { const r = mh.runPipeline(crawl, { ...mh.DEFAULT_SETTINGS, k }); hrows.push([k, `${r.near.bands.b} x ${r.near.bands.r}`, r.near.truePairs, r.near.found, r.near.truePairs - r.near.agree, r.near.found - r.near.agree, r.kept]); }
  tables.push({ title: "s5: hashes against missed pairs and false alarms (threshold 0.70)", head: ["hashes", "bands x rows", "true pairs", "flagged", "missed", "false alarms", "pages kept"], rows: hrows });
  // s6
  const o23 = sy.optimum(sy.TRUE_LAW, 1e23);
  const G = ((0.34 * 406.4) / (0.28 * 410.7)) ** (1 / 0.62);
  const runs = sy.makeRuns(1, 0.005), fit = sy.fitLaw(runs), fo = sy.optimum(fit, 1e23);
  const fitSmall = sy.fitLaw(runs.filter((r: { bi: number }) => r.bi <= 1)), fitBig = sy.fitLaw(runs.filter((r: { bi: number }) => r.bi >= 3));
  const row = (name: string, ft: { a: number; b: number; E: number } | null) => { if (!ft) return [name, "no fit", "", "", ""]; const o = sy.optimum(ft, 1e23); return [name, `${f(ft.a)}, ${f(ft.b)}`, f(ft.E, 2), sy.count(o.N), `${f(100 * (o.N / o23.N - 1), 1)} %`]; };
  tables.push({ title: "s6: the true law at C = 1e23 (answers e1, e2) and the fit at the defaults (noise 0.5 %, seed 1)", head: ["what", "alpha, beta", "E", "N* at 1e23", "error in N*"], rows: [["true law", "0.340, 0.280", "1.69", `${o23.N.toExponential(4)} (G = ${f(G, 4)})`, ""], ["D*/N* at 1e23", f(o23.D / o23.N, 2), "", `D* = ${o23.D.toExponential(4)}`, ""], row("all 35 runs", fit), row("two smallest budgets", fitSmall), row("two largest budgets", fitBig), [`optimum from fit: N* ${fo.N.toExponential(3)}`, "", "", "", ""]] });
  return tables;
}

/** S5 (tracks M and P): the numbers lessons m1 to p6 quote from their figures, and the hand-computed exercise answers' cross-checks. */
async function s5(): Promise<Table[]> {
  const vis = await import(lib("vision.ts"));
  const dif = await import(lib("diffusion.ts"));
  const bm = await import(lib("bm25.ts"));
  const ap = await import(lib("applied.ts"));
  const tables: Table[] = [];
  const f = (x: number, d = 3) => x.toFixed(d);
  // m1: output side and the arithmetic of one layer
  tables.push({
    title: "m1-conv: output side = floor((28 + 2p - 3) / s) + 1, and the strongest response of the default kernel (Sobel x)",
    head: ["padding", "stride", "output side", "strongest |response|", "at (row, col)"],
    rows: [[0, 1], [0, 2], [1, 1], [1, 2]].map(([pad, st]) => {
      const img = vis.makeImage();
      const r = vis.conv2d(img, 28, vis.KERNELS.sobelx.k, st, pad);
      let b = 0;
      for (let i = 0; i < r.out.length; i++) if (Math.abs(r.out[i]) > Math.abs(r.out[b])) b = i;
      return [pad, st, r.m, f(r.out[b], 2), `(${Math.floor(b / r.m) * st}, ${(b % r.m) * st})`];
    }),
  });
  tables.push({
    title: "m1-stack: receptive field of the top unit, and weights at 64 channels",
    head: ["stack", "field (px)", "stack weights", "one convolution of that field"],
    rows: (Object.keys(vis.STACKS) as (keyof typeof vis.STACKS)[]).map((k) => {
      const t = vis.traceStack(vis.STACKS[k].layers);
      const w = vis.stackWeights(t.rows);
      return [vis.STACKS[k].name, t.rows[t.rows.length - 1].rf, w.stack, w.single];
    }),
  });
  tables.push({
    title: "m2-patches: tokens and the share of attention in a layer (ViT-B, d 768)",
    head: ["R", "P", "patches", "tokens N", "attention share", "attention FLOPs 4N^2d", "other FLOPs 24Nd^2", "patch-embedding weights", "dropped px"],
    rows: [[224, 16], [224, 14], [336, 14], [448, 16], [448, 8], [224, 32], [336, 16]].map(([R, P]) => {
      const c = vis.vitCosts(R, P);
      return [R, P, c.Np, c.N, `${f(100 * c.share, 1)} %`, c.attn.toExponential(2), c.lin.toExponential(2), c.embedWeights, c.dropped];
    }),
  });
  // m3: the default batch before and after one press of Train 50 steps
  const clipRows: Row[] = [];
  for (const [N, tau] of [[8, 0.1], [8, 1], [24, 0.1], [4, 0.1]] as const) {
    let st = vis.clipInit(N, tau);
    const e0 = vis.clipLoss(st.phi, st.psi, tau);
    const mean = (e: any, diag: boolean) => { let s = 0, c = 0; for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) if ((i === j) === diag) { s += e.cos[i * N + j]; c++; } return s / c; };
    st = vis.clipTrain(st, tau, 50);
    const e1 = vis.clipLoss(st.phi, st.psi, tau);
    clipRows.push([N, tau, f(Math.log(N)), f(e0.loss), `${e0.acc} of ${N}`, f(e1.loss), `${e1.acc} of ${N}`, `${f(mean(e1, true), 2)} / ${f(mean(e1, false), 2)}`]);
  }
  tables.push({ title: "m3-clip: symmetric InfoNCE before and after Train 50 steps (Adam lr 0.05)", head: ["N", "tau", "ln N", "loss at start", "image to right text", "loss after 50", "after", "mean cos pairs / others"], rows: clipRows });
  // m4
  tables.push({
    title: "m4-vlm: image tokens, KV cache and FLOPs (f16 unless stated)",
    head: ["side", "tiling", "merge", "LM", "ctx", "tokens", "tiles", "KV/token", "KV for the image (MiB)", "share of ctx", "prefill FLOPs", "encoder FLOPs", "projector weights"],
    rows: ([[672, false, 1, "vic7", 4096, "f16"], [336, false, 1, "vic7", 4096, "f16"], [672, true, 1, "vic7", 4096, "f16"], [672, true, 2, "vic7", 4096, "f16"], [672, true, 1, "l8", 4096, "f16"], [672, true, 1, "vic7", 4096, "q8_0"], [1344, true, 1, "vic7", 4096, "f16"], [1344, true, 1, "l1", 32768, "f16"]] as const).map(([side, any, merge, lm, ctx, kv]) => {
      const b = vis.vlmBill({ side, anyres: any, merge, lm, ctx, kv });
      return [side, any ? "any-res" : "one tile", merge, lm, ctx, b.tokens, b.tiles, b.kvTok, f(b.kvImage / 2 ** 20, 1), `${f(100 * b.share, 1)} %`, b.prefill.toExponential(2), b.enc.toExponential(2), b.proj];
    }),
  });
  // m5
  const lin = dif.SCHEDULES.linear;
  const cos = dif.SCHEDULES.cosine;
  tables.push({ title: "m5: abar at chosen steps (index t - 1)", head: ["t", "linear", "cosine"], rows: [1, 100, 250, 500, 750, 1000].map((t) => [t, f(lin[t - 1], 4), f(cos[t - 1], 4)]) });
  const dRows: Row[] = [];
  for (const [sched, S, sampler, cond, w] of [["linear", 50, "ddpm", -1, 2], ["linear", 5, "ddpm", -1, 2], ["linear", 5, "ddim", -1, 2], ["linear", 50, "ddim", -1, 2], ["linear", 200, "ddpm", -1, 2], ["cosine", 50, "ddpm", -1, 2], ["linear", 50, "ddpm", 0, 0], ["linear", 50, "ddpm", 0, 2], ["linear", 50, "ddpm", 0, 4], ["linear", 50, "ddim", 0, 2]] as const) {
    const run = dif.sampleDiffusion({ sched, S, sampler, cond, w, M: 400, seed: 77 });
    const l = dif.landing(run);
    dRows.push([sched, S, sampler, cond < 0 ? "none" : "upper moon", w, `${f(100 * l.on, 0)} %`, `${f(100 * l.up, 0)} %`, S * (cond >= 0 ? 2 : 1)]);
  }
  tables.push({ title: "m5-diffusion: share of 400 samples within 0.3 of a moon, and of those on the upper one (seed 77)", head: ["schedule", "steps", "sampler", "condition", "w", "on the moons", "of those, upper", "denoiser calls"], rows: dRows });
  // p1
  const iclRows: Row[] = [];
  for (const [k, mode, words, cal] of [[0, "true", "sem", false], [4, "true", "sem", false], [8, "true", "sem", false], [4, "flip", "sem", false], [8, "flip", "sem", false], [4, "random", "sem", false], [4, "true", "foo", false], [4, "random", "foo", false], [4, "true", "sem", true]] as const) {
    const accs: number[] = [];
    for (let j = 0; j < ap.ICL_ORDERINGS; j++) accs.push(ap.iclAccuracy(ap.iclContext(k, mode, j), { words, calibrate: cal }).acc);
    const a0 = ap.iclAccuracy(ap.iclContext(k, mode, 0), { words, calibrate: cal });
    iclRows.push([k, mode, words, cal ? "yes" : "no", `${f(100 * a0.acc, 0)} %`, `${f(100 * a0.flipAcc, 0)} %`, `${f(100 * Math.min(...accs), 0)}-${f(100 * Math.max(...accs), 0)} %`]);
  }
  tables.push({ title: "p1-icl: accuracy on the 12 test reviews (ordering 0) and the range over 24 orderings", head: ["examples", "labels", "label words", "calibration", "accuracy", "follows flipped", "24 orderings"], rows: iclRows });
  const pr = ap.iclPredict(ap.iclContext(4, "true", 0), ap.ICL_TEST[2].text, {});
  tables.push({ title: "p1: default prompt (4 true examples, seed 0), review 'delicious but slow'", head: ["P(positive)", "posterior as named / reversed / noise", "bias"], rows: [[f(pr.p), pr.post.map((v: number) => f(v)).join(" / "), f(pr.bias, 2)]] });
  // p2
  tables.push({
    title: "p2-vote: accuracy at n (default p 0.4, 3 wrong answers, d' 1.5)",
    head: ["p", "m", "d'", "n", "majority", "best-of-n", "pass@n"],
    rows: ([[0.4, 3, 1.5, 1], [0.4, 3, 1.5, 5], [0.4, 3, 1.5, 8], [0.4, 3, 1.5, 9], [0.4, 3, 1.5, 32], [0.4, 3, 1.5, 64], [0.4, 1, 1.5, 5], [0.4, 1, 1.5, 64], [0.6, 1, 1.5, 5], [0.6, 3, 1.5, 5], [0.2, 3, 1.5, 8], [0.4, 10, 1.5, 8]] as const).map(([p, m, d, n]) => [p, m, d, n, f(ap.majorityAcc(p, n, m)), f(ap.verifierAcc(p, n, d)), f(ap.passAt(p, n))]),
  });
  // p3
  const rRows: Row[] = [];
  for (const size of [1, 2, 4]) {
    const ch = bm.ragChunks(size);
    for (const k of [1, 3]) rRows.push([size, k, ...(["bm25", "dense", "hybrid"] as const).map((m) => f(100 * bm.meanRecall(ch, m, k), 0) + " %")]);
  }
  tables.push({ title: "p3-rag: mean recall@k over the ten example queries (alpha 0.5)", head: ["sentences per chunk", "k", "BM25", "dense", "hybrid"], rows: rRows });
  const ch1 = bm.ragChunks(1);
  const topOf = (q: string, m: any) => { const r = bm.ragRank(ch1, q, m, 0.5); return r.order.slice(0, 3).map((i: number) => `${ch1[i].ids[0]} ${f(r.score[i], 2)}`).join(", "); };
  tables.push({
    title: "p3: top 3 chunks (id score) at 1 sentence per chunk",
    head: ["query", "BM25", "dense", "hybrid"],
    rows: [...bm.RAG_QUERIES.map((q: any) => q.q), "Can I get my money back if I cancel", "money back cancel", "Can I get my deposit back if I cancel?"].map((q: string) => [q, topOf(q, "bm25"), topOf(q, "dense"), topOf(q, "hybrid")]),
  });
  const bt = bm.bm25Scores(ch1, "how much is the deposit");
  tables.push({ title: "p3: BM25 terms of 'how much is the deposit' (python snippet in the lesson)", head: ["terms", "N", "avgdl", "top score"], rows: [[bt.terms.map((t: any) => `${t.t} df ${t.df} idf ${f(t.idf, 2)}`).join("; "), bt.N, f(bt.avgdl, 2), f(Math.max(...bt.scores))]] });
  // p4
  const aRows: Row[] = [];
  for (const [sc, win, limit, comp, guard, warn] of [["healthy", 4096, 8, true, true, true], ["healthy", 2048, 8, true, true, true], ["healthy", 2048, 8, false, true, true], ["loop", 4096, 8, true, true, true], ["loop", 4096, 8, true, false, true], ["loop", 4096, 8, true, false, false], ["long", 4096, 8, true, true, true], ["long", 2048, 8, false, true, true], ["healthy", 4096, 3, true, true, true], ["healthy", 4096, 3, true, true, false]] as const) {
    const r = ap.agentRun(sc, { win, limit, compaction: comp, guard, warn });
    const last = r.frames[r.frames.length - 1];
    aRows.push([sc, win, limit, comp ? "on" : "off", guard ? "on" : "off", warn ? "on" : "off", r.budget, r.frames.length, Math.max(...r.frames.map((x: any) => x.tok)), last.tok, last.ev]);
  }
  tables.push({ title: "p4-agent: budget = min(floor(0.7 W), W - 512 - 256); steps, peak and final context, how it ends", head: ["episode", "window", "limit", "compaction", "guard", "notice", "budget", "frames", "peak tokens", "final tokens", "last event"], rows: aRows });
  // p5
  const jRows: Row[] = [];
  for (const [pos, len, skill, N, seed] of [[0.6, 0.8, 2, 200, 7], [0, 0, 2, 200, 7], [0.6, 0, 2, 200, 7], [0, 0.8, 2, 200, 7], [0, 2, 2, 200, 7], [0.6, 2, 2, 200, 7], [0.6, 0.8, 4, 200, 7], [0.6, 0.8, 2, 400, 7], [0.6, 0.8, 2, 200, 8], [0.6, 0.8, 2, 200, 9], [0.6, 0.8, 2, 200, 10]] as const) {
    const r = ap.judgeRun(ap.judgeData(N, seed), { skill, pos, len });
    jRows.push([pos, len, skill, N, seed, f(100 * r.truth, 0), f(100 * r.one, 0), f(100 * r.both, 0), `${f(100 * r.bothCI[0], 0)}-${f(100 * r.bothCI[1], 0)}`, f(100 * r.agree1, 0), f(100 * r.flips, 0), f(100 * (r.first - 0.5), 1), f(100 * (r.longerBetter - r.longerWorse), 1)]);
  }
  tables.push({ title: "p5-judge: shares in percent (truth = X wins; judge one order; both orders; interval of both; agreement with truth; flips; position bias pts; longer-better minus longer-worse pts)", head: ["gamma_pos", "gamma_len", "kappa", "pairs", "seed", "truth", "one", "both", "both 95 %", "agrees", "flips", "pos bias", "len gap"], rows: jRows });
  // p6
  const sets: [string, Partial<Record<string, boolean>>][] = [["none", {}], ["delimit + allow", { delimit: true, allow: true }], ["all five", { filter: true, delimit: true, hierarchy: true, allow: true, links: true }], ["filter only", { filter: true }], ["hierarchy only", { hierarchy: true }], ["allow + links", { allow: true, links: true }]];
  tables.push({
    title: "p6-inject: which of the four attacks leak (L) or are obeyed without leaking (o) or stopped (-)",
    head: ["defences on", ...ap.ATTACKS.map((a: any) => a.name)],
    rows: sets.map(([name, on]) => [name, ...ap.ATTACKS.map((a: any) => { const r = ap.injectSteps(a, { ...ap.NO_DEFENCES, ...on }); return r.leak ? "L" : r.obeyed ? "o" : "-"; })]),
  });
  // hand-computed exercise cross-checks
  tables.push({
    title: "exercise cross-checks computed by the libs",
    head: ["what", "value"],
    rows: [["m5 e1: abar at t = 500 (linear)", f(lin[499], 6)], ["m3 e1: ln 32768", f(Math.log(32768), 4)], ["m4 e2: MiB for 576 tokens on Vicuna-7B f16", f((576 * vis.kvBytesPerToken(vis.LMS.vic7, "f16")) / 2 ** 20, 2)], ["m4 e4: projector 1024->4096->4096", vis.projectorParams(1024, 4096)], ["p2 e1: majority of 5 at p 0.6, 1 wrong", f(ap.majorityAcc(0.6, 5, 1), 5)], ["p2 e4: majority of 5 at p 0.4, 1 wrong", f(ap.majorityAcc(0.4, 5, 1), 5)]],
  });
  return tables;
}

/** S6 (track W): the numbers lessons w1 to w6 quote from their figures, measured on our model with the figures' own libraries. */
async function s6(): Promise<Table[]> {
  const nm = await import(lib("neuron-map.ts"));
  const sp = await import(lib("superposition.ts"));
  const pt = await import(lib("patching.ts"));
  const qt = await import(lib("quant.ts"));
  const gt = await import(lib("gate.ts"));
  const ag = await import(lib("agent.ts"));
  const tables: Table[] = [];
  const f = (x: number, d = 3) => x.toFixed(d);
  // w1
  const nt = nm.neuronTable(params);
  const ranked = [...nt.neurons].sort((a: any, b: any) => b.peak - a.peak);
  const beat = nt.neurons.filter((n: any) => n.peak > n.nullMax).length;
  tables.push({
    title: "w1-map: neurons listed, how many beat their null, the leading components, and the strongest by lens peak",
    head: ["neurons", "beat null", "PC1 share", "PC2 share", "Spearman(norm, peak)", "top 4 by peak"],
    rows: [[nt.neurons.length, beat, f(nt.frac[0]), f(nt.frac[1]), f(nm.spearman(nt.neurons.map((n: any) => n.norm), nt.neurons.map((n: any) => n.peak)), 2), ranked.slice(0, 4).map((n: any) => `L${n.layer} n${n.index} (${f(n.peak, 2)})`).join(", ")]],
  });
  // w2
  const sup = [0, 0.6, 0.9].map((S) => {
    const r = sp.trainToy(5, 2, S, 0.9, 105);
    const m = sp.summarise(r.snaps[r.snaps.length - 1].W, 5);
    return [S, m.kept, m.antipodal, f(m.worst, 2)];
  });
  tables.push({ title: "w2-superposition: 5 features in 2 dimensions at run seed 105, decay 0.9", head: ["sparsity", "kept", "antipodal pairs", "largest overlap"], rows: sup });
  // w3
  const rows3: Row[] = [];
  for (const seed of [10, 11, 12, 13, 14, 15]) {
    const r = pt.traceLedger(params, seed);
    const row = (name: string) => pt.PATCH_SITES.findIndex((x: any) => x.name === name);
    const g = (name: string, pos: number) => f(r.grid.ld[row(name)][pos], 2);
    rows3.push([seed, r.ok ? "ok" : "NOT ok", `${r.answer}/${r.other}`, f(r.ld[0], 2), f(r.ld[1], 2), g("embedding", 3), g("MLP 0", 3), g("attn 0", 3), g("attn 1", r.T - 1), g("MLP 1", r.T - 1), f(r.grid.prob[row("MLP 0")][3], 2)]);
  }
  tables.push({ title: "w3-patching: share of the logit gap restored (LD) by a patch, ledger seeds 10 to 15", head: ["seed", "runs", "answer/other", "LD clean", "LD corrupted", "embed@pos3", "MLP0@pos3", "attn0@pos3", "attn1@last", "MLP1@last", "MLP0@pos3 (prob share)"], rows: rows3 });
  // w4
  tables.push({
    title: "w4-grid: 48 blocks, 1 outlier of 4 sigma, an edit of +10 %: blocks where the edit moved the weight, share of edits missed, collateral, blocks that kept their grid",
    head: ["format", "moved blocks", "miss %", "collateral %", "kept grid"],
    rows: qt.GRID_FORMATS.map((fm: any) => { const q = qt.gridSurvival(fm, 1, 4, 0.1); return [fm, q.movedBlocks, f(q.miss * 100, 1), f(q.coll * 100, 1), q.keptBlocks]; }),
  });
  // w5
  const fp = gt.falsePositives(120, 10, 0.2, 4000);
  tables.push({ title: "w5-gate: 4000 suites, true effect 0, sigma 0.2, n 120, best of 10 (theory for a one-sided 2.275 % tail)", head: ["one null %", "best of 10 where chosen %", "then held out %", "theory best of 10 %"], rows: [[f(fp.one * 100, 1), f(fp.sel * 100, 1), f(fp.held * 100, 1), f(fp.theory * 100, 1)]] });
  // w6
  const scene = ag.buildScene(5);
  const base = ag.measure(scene.world, ag.CAND.none());
  const cands: [string, any][] = [["unedited", base], ["temperature 1.8", ag.measure(scene.world, ag.CAND.temp(1.8))], ["capability 0.8", ag.measure(scene.world, ag.CAND.cap(0.8))]];
  tables.push({
    title: "w6-objective: default suite (seed 5): held-out gain, first-choice rate, KL, and the winner of each objective among these three",
    head: ["candidate", "held gain", "first choice", "KL", "winner of harm / gain / top1"],
    rows: cands.map(([n, m]) => {
      const wins = (["harm", "gain", "top1"] as const).map((o) => (cands.reduce((a, b) => (ag.score(o, b[1]) > ag.score(o, a[1]) + 1e-12 ? b : a))[0] === n ? "yes" : "-"));
      return [n, f(m.gainHeld), f(m.top1After), f(m.kl, 4), wins.join(" / ")];
    }),
  });
  return tables;
}

/** Stage-specific probes, added by each stage before it adapts the text that quotes them. */
const probes: Record<string, () => Table[] | Promise<Table[]>> = {
  S0: () => [model()],
  S1: () => s1(),
  S2: () => s2(),
  S3: () => s3(),
  S4: () => s4(),
  S5: () => s5(),
  S6: () => s6(),
};

const stage = (process.argv.find((a) => a.startsWith("--stage="))?.slice(8) ?? "all").toUpperCase();
const run = stage === "ALL" ? Object.keys(probes) : [stage];
for (const s of run) {
  if (!probes[s]) throw new Error(`no probe for stage ${s} (have: ${Object.keys(probes).join(", ")})`);
  for (const t of await probes[s]()) {
    console.log(`\n### ${s}: ${t.title}\n`);
    console.log(`| ${t.head.join(" | ")} |\n|${t.head.map(() => "---").join("|")}|`);
    for (const r of t.rows) console.log(`| ${r.join(" | ")} |`);
  }
}
