/**
 * What moves in the picture once the camera's own move is taken out. Works on small grey copies of the frames (`greyThumb`), so it costs
 * almost nothing next to the models. The camera is read as a shift between frames: enough for the pans and tilts of a broadcast.
 */

export interface Shift {
  dx: number;
  dy: number;
  /** Mean difference left after the shift, grey levels: high at a cut. */
  residual: number;
}

/** Differences above this count as this much: the athlete must not steer the camera estimate. */
const CLIP = 25;

function halve(a: Float32Array, w: number, h: number): Float32Array {
  const hw = w >> 1;
  const hh = h >> 1;
  const out = new Float32Array(hw * hh);
  for (let j = 0; j < hh; j++) {
    for (let i = 0; i < hw; i++) {
      const o = 2 * j * w + 2 * i;
      out[j * hw + i] = (a[o] + a[o + 1] + a[o + w] + a[o + w + 1]) / 4;
    }
  }
  return out;
}

function difference(a: Float32Array, b: Float32Array, w: number, h: number, dx: number, dy: number): number {
  let sum = 0;
  let n = 0;
  const x0 = Math.max(0, dx);
  const x1 = Math.min(w, w + dx);
  const y0 = Math.max(0, dy);
  const y1 = Math.min(h, h + dy);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const d = Math.abs(b[y * w + x] - a[(y - dy) * w + x - dx]);
      sum += d < CLIP ? d : CLIP;
      n++;
    }
  }
  return n ? sum / n : CLIP;
}

/** The shift that takes `a` onto `b` (a point at p in `a` is at p + shift in `b`), in pixels of the copies. */
export function cameraShift(a: Float32Array, b: Float32Array, w: number, h: number): Shift {
  const levels = [{ a, b, w, h }];
  while (levels.at(-1)!.w > 64) {
    const l = levels.at(-1)!;
    levels.push({ a: halve(l.a, l.w, l.h), b: halve(l.b, l.w, l.h), w: l.w >> 1, h: l.h >> 1 });
  }
  let bx = 0;
  let by = 0;
  let best = Infinity;
  for (let k = levels.length - 1; k >= 0; k--) {
    const l = levels[k];
    const reach = k === levels.length - 1 ? Math.round(l.w / 6) : 2;
    const cx = bx * (k === levels.length - 1 ? 1 : 2);
    const cy = by * (k === levels.length - 1 ? 1 : 2);
    best = Infinity;
    for (let dy = cy - reach; dy <= cy + reach; dy++) {
      for (let dx = cx - reach; dx <= cx + reach; dx++) {
        if (Math.abs(dx) > l.w / 3 || Math.abs(dy) > l.h / 3) continue;
        const d = difference(l.a, l.b, l.w, l.h, dx, dy) + 1e-3 * (Math.abs(dx) + Math.abs(dy));
        if (d < best) {
          best = d;
          bx = dx;
          by = dy;
        }
      }
    }
  }
  const at = (x: number, y: number) => difference(a, b, w, h, x, y);
  const mid = at(bx, by);
  const peak = (lo: number, hi: number) => {
    const bend = lo - 2 * mid + hi;
    return bend > 1e-6 ? Math.max(-0.5, Math.min(0.5, (lo - hi) / (2 * bend))) : 0;
  };
  return {
    dx: bx + peak(at(bx - 1, by), at(bx + 1, by)),
    dy: by + peak(at(bx, by - 1), at(bx, by + 1)),
    residual: mid,
  };
}

/** Per pixel of `now`, how different it is from the neighbour frame moved by the shift, forgiving one pixel of error. */
function changed(now: Float32Array, other: Float32Array, w: number, h: number, dx: number, dy: number): Float32Array {
  const out = new Float32Array(w * h);
  const ix = Math.round(dx);
  const iy = Math.round(dy);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = now[y * w + x];
      let lo = 255;
      let hi = 0;
      let seen = false;
      for (let j = -1; j <= 1; j++) {
        const yy = y - iy + j;
        if (yy < 0 || yy >= h) continue;
        for (let i = -1; i <= 1; i++) {
          const xx = x - ix + i;
          if (xx < 0 || xx >= w) continue;
          const o = other[yy * w + xx];
          if (o < lo) lo = o;
          if (o > hi) hi = o;
          seen = true;
        }
      }
      out[y * w + x] = !seen ? 0 : v < lo ? lo - v : v > hi ? v - hi : 0;
    }
  }
  return out;
}

/**
 * What moved in `now` against the frame before and the frame after (`null`: there is none). `both`: changed against each of them, so only
 * the place where it is now. `mean`: the mean of the two, which a body that overlaps itself from frame to frame needs.
 */
export function motionMap(
  now: Float32Array,
  before: Float32Array | null,
  shiftBefore: { dx: number; dy: number },
  after: Float32Array | null,
  shiftAfter: { dx: number; dy: number },
  w: number,
  h: number,
): { both: Float32Array; mean: Float32Array } {
  // `shiftBefore` takes `before` onto `now`; `shiftAfter` takes `now` onto `after`.
  const a = before && changed(now, before, w, h, shiftBefore.dx, shiftBefore.dy);
  const b = after && changed(now, after, w, h, -shiftAfter.dx, -shiftAfter.dy);
  if (a && b) return { both: a.map((v, i) => Math.min(v, b[i])), mean: a.map((v, i) => (v + b[i]) / 2) };
  const one = a ?? b ?? new Float32Array(w * h);
  return { both: one, mean: one };
}

export interface Blob {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** Sum of the differences inside. */
  mass: number;
}

/** Connected patches of the motion map above `threshold`, biggest first; patches less than `gap` pixels apart are one. */
export function motionBlobs(map: Float32Array, w: number, h: number, threshold = 10, gap = 2, most = 6): Blob[] {
  const seen = new Uint8Array(w * h);
  const blobs: Blob[] = [];
  const stack: number[] = [];
  for (let s = 0; s < w * h; s++) {
    if (seen[s] || map[s] < threshold) continue;
    const blob: Blob = { x1: w, y1: h, x2: 0, y2: 0, mass: 0 };
    seen[s] = 1;
    stack.push(s);
    while (stack.length) {
      const p = stack.pop()!;
      const x = p % w;
      const y = (p - x) / w;
      blob.x1 = Math.min(blob.x1, x);
      blob.y1 = Math.min(blob.y1, y);
      blob.x2 = Math.max(blob.x2, x + 1);
      blob.y2 = Math.max(blob.y2, y + 1);
      blob.mass += map[p];
      for (let j = Math.max(0, y - gap); j <= Math.min(h - 1, y + gap); j++) {
        for (let i = Math.max(0, x - gap); i <= Math.min(w - 1, x + gap); i++) {
          const q = j * w + i;
          if (!seen[q] && map[q] >= threshold) {
            seen[q] = 1;
            stack.push(q);
          }
        }
      }
    }
    blobs.push(blob);
  }
  return blobs.sort((a, b) => b.mass - a.mass).slice(0, most);
}
