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
const { makeMicroStream, MICRO_CORPORA, MICRO_VOCAB, microWindows } = corpus;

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
  tables.push({ title: `d7: ${RLVR.prompts} prompts x ${RLVR.draws} draws checked by the grammar (rate at k = 8)`, head: ["temperature", "share of draws passing", "pass@1", "pass@2", "pass@4", "pass@8", "pass@16"], rows: rl });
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

/** Stage-specific probes, added by each stage before it adapts the text that quotes them. */
const probes: Record<string, () => Table[] | Promise<Table[]>> = {
  S0: () => [model()],
  S1: () => s1(),
  // S2: () => [ ...e1 quantisation error per bit width, e4 drafter acceptance, f2 lens rows, f3 steering, f4 reliability ],
  // S3: () => [ ...catalogue spot checks ],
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
