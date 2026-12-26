// Smooth curves for a draw step. A model designs a figure on a screenshot that is often smaller
// than the window (max_width 1000 of a 2940 px Retina frame), and puts 20-30 points on a circle:
// scaled up and joined by straight lines, a wheel comes out as a polygon with 27 pt sides. Here
// every polyline goes through a centripetal Catmull-Rom spline before it is drawn, sampled every
// STEP units of the model's own coordinates, so gentle bends become round whatever the scale.
// A vertex that turns by more than CORNER_DEG stays a corner (a beak's tip, a frame's joint): the
// segments beside it keep their straight direction there. Segments between two corners stay
// straight lines. A polyline that ends where it began, with a gentle bend there, is closed.

export const CORNER_DEG = 50;
const STEP = 3; // sample spacing, in the polylines' own units (screenshot pixels)
const MAX_PER_SEGMENT = 32;
const MAX_POINTS = 20000;

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const reflect = (p, q) => [2 * p[0] - q[0], 2 * p[1] - q[1]]; // q mirrored through p

// Turn at b, in degrees, going a -> b -> c.
export function turnDeg(a, b, c) {
  const u = sub(b, a), v = sub(c, b);
  const n = Math.hypot(...u) * Math.hypot(...v);
  if (!n) return 0;
  return (Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / n))) * 180) / Math.PI;
}

// Point at t (0..1) between p1 and p2 of the centripetal Catmull-Rom spline through p0..p3.
function spline(p0, p1, p2, p3, t) {
  const k = (a, b) => Math.max(1e-6, Math.sqrt(dist(a, b)));
  const t1 = k(p0, p1), t2 = t1 + k(p1, p2), t3 = t2 + k(p2, p3);
  const u = t1 + (t2 - t1) * t;
  const mix = (a, b, ta, tb) => [0, 1].map((i) => ((tb - u) * a[i] + (u - ta) * b[i]) / (tb - ta));
  const a1 = mix(p0, p1, 0, t1), a2 = mix(p1, p2, t1, t2), a3 = mix(p2, p3, t2, t3);
  return mix(mix(a1, a2, 0, t2), mix(a2, a3, t1, t3), t1, t2);
}

const round = (p) => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10];

function smoothLine(line, step, corner) {
  const pts = line.filter((p, i) => i === 0 || dist(p, line[i - 1]) > 0);
  if (pts.length < 3) return line;
  const closed = pts.length >= 4 && dist(pts[0], pts.at(-1)) <= 0.5 && turnDeg(pts.at(-2), pts[0], pts[1]) <= corner;
  const ring = closed ? pts.slice(0, -1) : pts;
  const n = ring.length;
  const at = (i) => ring[((i % n) + n) % n];
  const end = (i) => !closed && (i <= 0 || i >= n - 1);
  const sharp = (i) => end(i) || turnDeg(at(i - 1), at(i), at(i + 1)) > corner;
  const out = [ring[0]];
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const p1 = at(i), p2 = at(i + 1);
    const a = sharp(i), b = sharp(i + 1);
    if (a && b) { out.push(p2); continue; } // straight between two corners: no extra points
    const p0 = a ? reflect(p1, p2) : at(i - 1);
    const p3 = b ? reflect(p2, p1) : at(i + 2);
    const k = Math.min(MAX_PER_SEGMENT, Math.max(1, Math.ceil(dist(p1, p2) / step)));
    for (let j = 1; j < k; j++) out.push(round(spline(p0, p1, p2, p3, j / k)));
    out.push(p2);
  }
  return out;
}

// The polylines with gentle bends made round; corners, straight runs and every given point kept.
export function smoothLines(lines, { step = STEP, corner = CORNER_DEG } = {}) {
  const length = lines.reduce((s, l) => s + l.slice(1).reduce((t, p, i) => t + dist(p, l[i]), 0), 0);
  // Each segment rounds its count up by at most one point: leave room for that.
  const given = lines.reduce((n, l) => n + l.length, 0);
  const spacing = Math.max(step, length / Math.max(1, MAX_POINTS - given));
  return lines.map((l) => smoothLine(l, spacing, corner));
}
