/**
 * Every interactive figure of the course, by id, with the height (px) its placeholder reserves while the figure's
 * chunk loads so the page does not jump. The component of each id lives in `figures/<id>.tsx` and is wired up in
 * `registry.ts`. Ids are `<lesson>-<name>`.
 */
export const FIGURE_HEIGHTS = {
  "a1-dot": 564,
  "a1-matmul": 526,
  "a1-space": 510,
  "a2-neuron": 548,
  "a2-acts": 459,
  "a2-layer": 556,
} as const;

export type FigureId = keyof typeof FIGURE_HEIGHTS;

export const FIGURE_IDS = Object.keys(FIGURE_HEIGHTS) as FigureId[];

export function isFigureId(id: string): id is FigureId {
  return Object.prototype.hasOwnProperty.call(FIGURE_HEIGHTS, id);
}
