export type Rule = "sgd" | "momentum" | "rmsprop" | "adam";
export const RULES: Rule[] = ["sgd", "momentum", "rmsprop", "adam"];
export const RULE_LABEL: Record<Rule, string> = { sgd: "SGD", momentum: "Momentum", rmsprop: "RMSProp", adam: "Adam" };

export type SurfaceId = "valley" | "ravine" | "saddle";
export type Surface = {
  id: SurfaceId;
  label: string;
  f: (x: number, y: number) => number;
  grad: (x: number, y: number) => [number, number];
  /** Plot window [x0, x1, y0, y1]. */
  box: [number, number, number, number];
  start: [number, number];
  lr: number;
  /** Where the lowest points are, for marking. */
  minima: [number, number][];
};

export const SURFACES: Record<SurfaceId, Surface> = {
  // Steep across, gentle along: the valley every loss surface resembles.
  valley: {
    id: "valley",
    label: "Narrow valley",
    f: (x, y) => 0.025 * x * x + 10 * y * y,
    grad: (x, y) => [0.05 * x, 20 * y],
    box: [-2, 2, -1, 1],
    start: [-1.8, 0.8],
    lr: 0.08,
    minima: [[0, 0]],
  },
  // A curved ravine (a Rosenbrock function scaled down): the floor bends, so no straight path follows it.
  ravine: {
    id: "ravine",
    label: "Curved ravine",
    f: (x, y) => 0.1 * ((1 - x) ** 2 + 5 * (y - x * x) ** 2),
    grad: (x, y) => [0.1 * (-2 * (1 - x) - 20 * x * (y - x * x)), 0.1 * 10 * (y - x * x)],
    box: [-2, 2, -1, 3],
    start: [-1.5, 1.8],
    lr: 0.03,
    minima: [[1, 1]],
  },
  // A saddle between two dips: the slope along y is nearly nothing at the start.
  saddle: {
    id: "saddle",
    label: "Saddle",
    f: (x, y) => 0.5 * x * x - 0.5 * y * y + 0.25 * y ** 4,
    grad: (x, y) => [x, -y + y ** 3],
    box: [-2, 2, -1.6, 1.6],
    start: [1.6, 0.02],
    lr: 0.1,
    minima: [
      [0, 1],
      [0, -1],
    ],
  },
};

/** The first `steps` points of one optimiser's path from `start`; stops early if it leaves a generous window or blows up. */
export function runPath(surface: Surface, rule: Rule, lr: number, steps: number): [number, number][] {
  const [x0, x1, y0, y1] = surface.box;
  const mx = (x1 - x0) * 1.5;
  const my = (y1 - y0) * 1.5;
  let [x, y] = surface.start;
  const path: [number, number][] = [[x, y]];
  let vx = 0;
  let vy = 0;
  let sx = 0;
  let sy = 0;
  for (let t = 1; t <= steps; t++) {
    const [gx, gy] = surface.grad(x, y);
    let dx: number;
    let dy: number;
    if (rule === "sgd") {
      dx = gx;
      dy = gy;
    } else if (rule === "momentum") {
      vx = 0.9 * vx + gx;
      vy = 0.9 * vy + gy;
      dx = vx;
      dy = vy;
    } else if (rule === "rmsprop") {
      sx = 0.9 * sx + 0.1 * gx * gx;
      sy = 0.9 * sy + 0.1 * gy * gy;
      dx = gx / (Math.sqrt(sx) + 1e-8);
      dy = gy / (Math.sqrt(sy) + 1e-8);
    } else {
      vx = 0.9 * vx + 0.1 * gx;
      vy = 0.9 * vy + 0.1 * gy;
      sx = 0.999 * sx + 0.001 * gx * gx;
      sy = 0.999 * sy + 0.001 * gy * gy;
      dx = vx / (1 - 0.9 ** t) / (Math.sqrt(sx / (1 - 0.999 ** t)) + 1e-8);
      dy = vy / (1 - 0.9 ** t) / (Math.sqrt(sy / (1 - 0.999 ** t)) + 1e-8);
    }
    x -= lr * dx;
    y -= lr * dy;
    if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > mx || Math.abs(y) > my) break;
    path.push([x, y]);
  }
  return path;
}
