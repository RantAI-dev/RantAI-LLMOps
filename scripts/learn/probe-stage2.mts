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

/** Stage-specific probes, added by each stage before it adapts the text that quotes them. */
const probes: Record<string, () => Table[] | Promise<Table[]>> = {
  S0: () => [model()],
  S1: () => s1(),
  S2: () => s2(),
  S3: () => s3(),
  // S4: () => [ ...s1 6ND days, r1 values after 1 and 5 sweeps, r4 regret, s3 bf16 of 0.1 ],
  // S5: () => [ ...m5 alpha-bar at step 500, p2 vote curve, p5 verdict flips ],
  // S6: () => [ ...w1 neuron count, w3 patch matrix, w4 blocks kept at Q4 vs Q8 ],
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
