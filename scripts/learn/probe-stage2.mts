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

/** Stage-specific probes, added by each stage before it adapts the text that quotes them. */
const probes: Record<string, () => Table[]> = {
  S0: () => [model()],
  // S1: () => [ ...d1 token counts, d7 pass@k, d8 soft vs hard loss, d9 ledger share ],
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
  for (const t of probes[s]()) {
    console.log(`\n### ${s}: ${t.title}\n`);
    console.log(`| ${t.head.join(" | ")} |\n|${t.head.map(() => "---").join("|")}|`);
    for (const r of t.rows) console.log(`| ${r.join(" | ")} |`);
  }
}
