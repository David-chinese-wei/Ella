// The drawing canvas of a window, and a figure fitted into it. A planner designs a draw step on a
// screenshot, and a model that is weak at absolute coordinates puts the figure off-centre or past
// the canvas edge: on Windows Paint, Mars-2.0 Flare drew a pelican whose wheels ran 44 px below the
// canvas (2026-12-18 run dc43a116), and its first try did not fit in its own screenshot at all.
// findCanvas reads the canvas off a frame: the largest rectangle of one plain colour (Paint's white
// page, a Notes drawing area), found on a grid of small cells so thin strokes already drawn there do
// not split it. canvasNote tells the planner where it is; fitLines moves a figure that leaves it
// back inside (scaled down when it is larger, centred), and leaves a figure that fits untouched.
import { decodePng } from "./executor/native/png.js";

const CELLS = 256; // grid width in cells
const TOL = 18; // colour distance (sum over R, G, B) that still counts as the canvas colour
const FILL = 0.75; // share of a cell's samples in the canvas colour
const HOLE = 3; // cells: a pointer or a stroke on the canvas (up to 2 * HOLE cells across) is filled in
const MIN_AREA = 0.12; // of the frame
const MARGIN = 0.04; // of the canvas's shorter side, around a fitted figure

// {x, y, width, height} of the canvas in the frame's pixels, or null. img: {width, height, data RGBA}.
export function findCanvas(img) {
  const { width: W, height: H, data } = img;
  const cell = Math.max(2, Math.round(W / CELLS));
  const gw = Math.floor(W / cell), gh = Math.floor(H / cell);
  if (gw < 8 || gh < 8) return null;
  const at = (x, y) => (y * W + x) * 4;
  let best = null;
  for (const c of topColours(img, 3)) {
    const near = (i) => Math.abs(data[i] - c[0]) + Math.abs(data[i + 1] - c[1]) + Math.abs(data[i + 2] - c[2]) <= TOL;
    const on = new Uint8Array(gw * gh);
    for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
      let hit = 0, n = 0;
      for (let y = gy * cell; y < (gy + 1) * cell; y += 2) for (let x = gx * cell; x < (gx + 1) * cell; x += 2) { n++; if (near(at(x, y))) hit++; }
      on[gy * gw + gx] = hit >= FILL * n ? 1 : 0;
    }
    const grid = close(on, gw, gh, HOLE);
    const heights = new Int32Array(gw);
    for (let gy = 0; gy < gh; gy++) {
      for (let gx = 0; gx < gw; gx++) heights[gx] = grid[gy * gw + gx] ? heights[gx] + 1 : 0;
      const r = largestUnder(heights);
      if (r && (!best || r.area > best.area)) best = { area: r.area, x: r.x, y: gy - r.h + 1, w: r.w, h: r.h };
    }
  }
  if (!best || best.area < MIN_AREA * gw * gh || best.w < gw / 5 || best.h < gh / 5) return null;
  return { x: best.x * cell, y: best.y * cell, width: best.w * cell, height: best.h * cell };
}

// The most frequent colours of a frame (counted in buckets of 4 bits a channel; each one the mean
// of its bucket's pixels), most frequent first.
function topColours(img, n) {
  const { width: W, height: H, data } = img;
  const count = new Map();
  const step = Math.max(1, Math.round(Math.sqrt((W * H) / 40000)));
  for (let y = 0; y < H; y += step) for (let x = 0; x < W; x += step) {
    const i = (y * W + x) * 4;
    const k = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
    const c = count.get(k) ?? [0, 0, 0, 0];
    c[0]++; c[1] += data[i]; c[2] += data[i + 1]; c[3] += data[i + 2];
    count.set(k, c);
  }
  return [...count.values()].sort((a, b) => b[0] - a[0]).slice(0, n).map((c) => [c[1] / c[0], c[2] / c[0], c[3] / c[0]]);
}

// Morphological closing of a 0/1 grid with a (2r+1) square: holes up to 2r cells across fill in.
function close(g, w, h, r) {
  const pass = (src, keep, horizontal) => {
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let v = keep;
      for (let k = -r; k <= r && v === keep; k++) {
        const xx = horizontal ? x + k : x, yy = horizontal ? y : y + k;
        if (xx >= 0 && xx < w && yy >= 0 && yy < h && src[yy * w + xx] !== keep) v = 1 - keep;
      }
      out[y * w + x] = v;
    }
    return out;
  };
  // Dilate (a cell is on when any neighbour is), then erode (on only when every neighbour is).
  const d = pass(pass(g, 0, true), 0, false);
  return pass(pass(d, 1, true), 1, false);
}

// Largest rectangle under a histogram row: {area, x, w, h}.
function largestUnder(h) {
  const stack = [];
  let best = null;
  for (let i = 0; i <= h.length; i++) {
    const v = i < h.length ? h[i] : 0;
    let start = i;
    while (stack.length && stack.at(-1)[1] >= v) {
      const [s, sh] = stack.pop();
      const area = sh * (i - s);
      if (sh > 0 && (!best || area > best.area)) best = { area, x: s, w: i - s, h: sh };
      start = s;
    }
    stack.push([start, v]);
  }
  return best;
}

export const bbox = (lines) => {
  const p = lines.flat();
  const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
};

// lines inside rect: unchanged when the figure already fits, else scaled down to fit (never up) and
// centred, with a margin. A figure mostly away from rect (the canvas read wrong) is left alone.
// Returns {lines, note}; note says what was changed, or is null.
export function fitLines(lines, rect) {
  if (!rect || !lines.length) return { lines, note: null };
  const b = bbox(lines);
  const r = { x0: rect.x, y0: rect.y, x1: rect.x + rect.width, y1: rect.y + rect.height };
  if (b.x0 >= r.x0 && b.y0 >= r.y0 && b.x1 <= r.x1 && b.y1 <= r.y1) return { lines, note: null };
  const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
  if (cx < r.x0 || cx > r.x1 || cy < r.y0 || cy > r.y1) return { lines, note: null };
  const m = MARGIN * Math.min(rect.width, rect.height);
  const bw = Math.max(1, b.x1 - b.x0), bh = Math.max(1, b.y1 - b.y0);
  const s = Math.min(1, (rect.width - 2 * m) / bw, (rect.height - 2 * m) / bh);
  const ox = r.x0 + rect.width / 2 - (s * bw) / 2, oy = r.y0 + rect.height / 2 - (s * bh) / 2;
  const out = lines.map((l) => l.map((p) => [ox + (p[0] - b.x0) * s, oy + (p[1] - b.y0) * s]));
  const note = `the figure went past the canvas (${Math.round(rect.width)}x${Math.round(rect.height)} px at ${Math.round(rect.x)},${Math.round(rect.y)}), so it was ${s < 1 ? `scaled to ${Math.round(s * 100)}% and ` : ""}centred in it`;
  return { lines: out, note };
}

// The canvas of the app's window in the space of its last frame, or null. One more frame is taken
// at the last frame's width; a frame of another size (the window changed) is not used.
export async function canvasOf(x, app) {
  const size = x.lastSize?.(app);
  if (!size || typeof x.frame !== "function") return null;
  try {
    const img = decodePng(await x.frame(app, { maxWidth: size.width }));
    if (img.width !== size.width || Math.abs(img.height - size.height) > 1) return null;
    return findCanvas(img);
  } catch { return null; }
}

// One line for the planner about the canvas in a screenshot it sees (scale: frame px per its px).
export function canvasNote(png, scale = 1) {
  let r;
  try { r = findCanvas(decodePng(png)); } catch { return ""; }
  if (!r) return "";
  const v = (n) => Math.round(n / scale);
  return `Drawing canvas in this screenshot: x ${v(r.x)}-${v(r.x + r.width)}, y ${v(r.y)}-${v(r.y + r.height)} (${v(r.width)}x${v(r.height)} px). Design the whole figure inside it, centred, filling about two thirds of it.`;
}
