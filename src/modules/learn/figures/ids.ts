/**
 * Every interactive figure of the course, by id, with the height (px) its placeholder reserves while the figure's
 * chunk loads so the page does not jump. The component of each id lives in `figures/<id>.tsx` and is wired up in
 * `registry.ts`. Ids are `<lesson>-<name>`.
 */
export const FIGURE_HEIGHTS = {
  "a1-dot": 564,
  "a1-matmul": 526,
  "a1-space": 500,
  "a2-neuron": 548,
  "a2-acts": 488,
  "a2-layer": 556,
  "a3-playground": 899,
  "a4-descent": 428,
  "a4-chain": 660,
  "a5-softmax": 602,
  "a5-surprise": 467,
  "a6-optim": 518,
  "a6-schedule": 641,
  "a7-gap": 529,
  "a8-depth": 738,
  "a8-curves": 571,
  "b1-split": 526,
  "b1-merge": 476,
  "b1-encode": 442,
  "b2-embed": 826,
  "b2-arith": 358,
  "b3-ngram": 628,
  "b4-window": 683,
  "b5-bptt": 782,
} as const;

export type FigureId = keyof typeof FIGURE_HEIGHTS;

export const FIGURE_IDS = Object.keys(FIGURE_HEIGHTS) as FigureId[];

export function isFigureId(id: string): id is FigureId {
  return Object.prototype.hasOwnProperty.call(FIGURE_HEIGHTS, id);
}
