import type { Evidence } from './evidence';

/** Follows an angle through a clip: the state is the angle and how fast it turns, so a doubtful frame is read with its neighbours. */
export interface TurnOptions {
  bins: number;
  /** The fastest turn, radians a frame. */
  fastest: number;
  /** Cost of a change of speed of one bin a frame, and of turning at all (per frame). */
  change: number;
  move: number;
  /** Turns one way only (+1 or −1): a body in the air cannot turn back. */
  way?: 1 | -1;
}

/** Viterbi over (angle, speed). `cost[i][b]` is what frame i has against the angle `b / bins` of a turn. Returns the unwrapped angle, radians, and the total cost. */
export function followTurn(
  cost: Float32Array[],
  { bins, fastest, change, move, way }: TurnOptions,
): { angle: Float64Array; cost: number } {
  const step = (2 * Math.PI) / bins;
  const R = Math.max(2, Math.ceil(fastest / step));
  const speeds = 2 * R + 1;
  const n = cost.length;
  const S = bins * speeds;
  const barred = (r: number) => way !== undefined && (r - R) * way < 0;
  let now = new Float32Array(S);
  let next = new Float32Array(S);
  const from: Uint8Array[] = [];
  const reach = Math.max(2, Math.round(R / 5));
  for (let b = 0; b < bins; b++)
    for (let r = 0; r < speeds; r++)
      now[b * speeds + r] = !n ? 0 : barred(r) ? Infinity : cost[0][b] + 0.3 * Math.abs(r - R);
  for (let i = 1; i < n; i++) {
    const back = new Uint8Array(S);
    for (let b = 0; b < bins; b++) {
      for (let r = 0; r < speeds; r++) {
        if (barred(r)) {
          next[b * speeds + r] = Infinity;
          continue;
        }
        const pb = (((b - (r - R)) % bins) + bins) % bins;
        let best = Infinity;
        let arg = r;
        for (let q = Math.max(0, r - reach); q <= Math.min(speeds - 1, r + reach); q++) {
          const v = now[pb * speeds + q] + change * Math.abs(q - r);
          if (v < best) {
            best = v;
            arg = q;
          }
        }
        next[b * speeds + r] = best + cost[i][b] + move * Math.abs(r - R);
        back[b * speeds + r] = arg;
      }
    }
    from.push(back);
    [now, next] = [next, now];
  }
  const out = new Float64Array(n);
  if (!n) return { angle: out, cost: 0 };
  let s = 0;
  for (let k = 1; k < S; k++) if (now[k] < now[s]) s = k;
  const total = now[s];
  const path = new Int32Array(n);
  path[n - 1] = s;
  for (let i = n - 1; i > 0; i--) {
    const b = Math.floor(s / speeds);
    const r = s % speeds;
    s = ((((b - (r - R)) % bins) + bins) % bins) * speeds + from[i - 1][s];
    path[i - 1] = s;
  }
  let angle = Math.floor(path[0] / speeds) * step;
  if (angle > Math.PI) angle -= 2 * Math.PI;
  out[0] = angle;
  for (let i = 1; i < n; i++) {
    angle += ((path[i] % speeds) - R) * step;
    out[i] = angle;
  }
  return { angle: out, cost: total };
}

const robust = (d: number, sigma: number, cap: number) => Math.min(cap, (d * d) / (2 * sigma * sigma));

/** What each frame has against each trunk angle: the readings are offered side by side, the sequence picks. */
export function trunkCost(readings: { e: Evidence; score: number }[][], bins: number): Float32Array[] {
  return readings.map((list) => {
    const out = new Float32Array(bins);
    if (!list.length) return out;
    const top = Math.max(...list.map((r) => r.score));
    for (let b = 0; b < bins; b++) {
      const a = (b / bins) * 2 * Math.PI;
      let best = 3;
      for (const r of list) {
        const d = Math.abs(((((a - r.e.trunk) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
        best = Math.min(best, robust(d, 0.22, 6) + 4 * (top - r.score));
      }
      out[b] = best * Math.max(0.05, ...list.map((r) => r.e.sure));
    }
    return out;
  });
}

/** Widths of a body seen from the front, in trunk lengths. */
const SHOULDERS = 0.6;
const HIPS = 0.33;
const FACE = 0.22;
/** How far behind the trunk's line an arched body leaves its legs. */
const ARCH = 0.3;

/** What it costs to say that the model took the left side for the right one in a frame. */
const SWAPPED = 0.45;

/**
 * What a reading has against each way the chest may face (ψ, see evidence.ts). `swapped`: supposing that the model took left for right.
 */
export function facingCost(e: Evidence | null, bins: number, swapped = false): Float32Array {
  const out = new Float32Array(bins);
  if (!e) return out;
  const names = swapped ? -1 : 1;
  // Where the model took the back for the chest, what it says of the face is worth less.
  const face = swapped ? 0.4 * e.faceW : e.faceW;
  for (let b = 0; b < bins; b++) {
    const a = (b / bins) * 2 * Math.PI;
    const c = Math.cos(a);
    const s = Math.sin(a);
    let v = swapped ? SWAPPED : 0;
    v += 0.8 * e.shouldersW * robust((names * e.shoulders) / SHOULDERS - c, 0.35, 4);
    v += 0.5 * e.hipsW * robust((names * e.hips) / HIPS - c, 0.35, 4);
    v += 0.8 * face * robust(e.face / FACE - s, 0.5, 3);
    // The legs fold to the front of the body, and go a little behind when it arches.
    const ahead = e.legs * Math.sign(s || 1);
    const off = ahead > 0 ? Math.max(0, ahead - 0.15 - Math.abs(s)) : Math.max(0, -ahead - ARCH);
    v += 1.2 * e.legsW * robust(off, 0.18, 4);
    out[b] = v;
  }
  return out;
}
