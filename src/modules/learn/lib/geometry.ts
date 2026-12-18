/**
 * The part of the line `a x + b y + c = 0` inside the square [-r, r] x [-r, r], as two points, or null when the line
 * misses the square. Solves for the crossings with the four sides, so vertical and horizontal lines need no special case.
 */
export function lineInSquare(a: number, b: number, c: number, r: number): [[number, number], [number, number]] | null {
  const pts: [number, number][] = [];
  const eps = 1e-9;
  const take = (x: number, y: number) => {
    if (Math.abs(x) <= r + eps && Math.abs(y) <= r + eps) pts.push([x, y]);
  };
  if (Math.abs(b) > eps) {
    take(-r, (-c + a * r) / b);
    take(r, (-c - a * r) / b);
  }
  if (Math.abs(a) > eps) {
    take((-c + b * r) / a, -r);
    take((-c - b * r) / a, r);
  }
  if (pts.length < 2) return null;
  let best: [[number, number], [number, number]] | null = null;
  let far = -1;
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      const d = (pts[i][0] - pts[j][0]) ** 2 + (pts[i][1] - pts[j][1]) ** 2;
      if (d > far) {
        far = d;
        best = [pts[i], pts[j]];
      }
    }
  }
  return far > 1e-12 ? best : null;
}
