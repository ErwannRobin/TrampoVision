/**
 * How many half twists a flight holds. For every possible count, the best path of the chest around the trunk is worked out against what each
 * frame shows, so the answer comes with what every other answer would cost: the routine then settles the close ones.
 */

export const FACING_BINS = 36;
const HALF = FACING_BINS / 2;
/** More half twists than this in one flight are not looked for. */
export const MOST_HALVES = 8;
/** How far from side-on the athlete may stand on the bed, in bins. */
const SLACK = 5;

export interface TwistProfile {
  /** Cost of h half twists, for each h. */
  cost: number[];
  /** The path of the best count of each h: angle of the chest per frame, radians, from the first frame. */
  path: (h: number) => { angle: Float64Array; swapped: boolean[] };
}

/** What each frame has against each way to face, read as it is and with its sides exchanged, and what ties its sides to the frame before. */
export interface Faces {
  asRead: Float32Array[];
  swapped: Float32Array[];
  /** See sideLinks. */
  links: Float32Array;
}

/**
 * Flight between frames `from` and `to`. `start`: the bin faced on the bed before (side-on). `way`: the way round. `held[i]`: how folded the
 * body is (0..1): a folded body hardly twists.
 */
export function twistProfile(
  { asRead, swapped, links }: Faces,
  held: ArrayLike<number>,
  { from, to }: { from: number; to: number },
  start: number,
  way: 1 | -1,
  fps: number,
): TwistProfile {
  const n = to - from + 1;
  const R = Math.max(2, Math.ceil((4.5 * FACING_BINS) / fps));
  const speeds = R + 1;
  const low = -SLACK;
  const size = MOST_HALVES * HALF + 2 * SLACK + 1;
  // State: how far round, how fast, and whether the model has the sides swapped.
  const S = size * speeds * 2;
  const at = (u: number, r: number, x: number) => (u * speeds + r) * 2 + x;
  const bin = (u: number) => (((start + way * (u + low)) % FACING_BINS) + FACING_BINS) % FACING_BINS;
  const costs = (i: number) => [asRead[from + i], swapped[from + i]];
  let now = new Float32Array(S).fill(Infinity);
  let next = new Float32Array(S);
  const back: Uint8Array[] = [];
  const lean = (d: number) => 0.06 * d * d;
  for (let u = 0; u <= 2 * SLACK; u++)
    for (let r = 0; r < speeds; r++)
      for (let x = 0; x < 2; x++) now[at(u, r, x)] = costs(0)[x][bin(u)] + lean(u + low) + 0.2 * r;
  // A change of speed costs less per bin when the frames are far apart.
  const change = 0.25;
  const reach = Math.max(2, Math.round(R / 3));
  for (let i = 1; i < n; i++) {
    const came = new Uint8Array(S);
    const move = 0.02 + 0.2 * held[from + i];
    const c = costs(i);
    const stay = Math.max(0, links[from + i]);
    const turn = Math.max(0, -links[from + i]);
    for (let u = 0; u < size; u++) {
      const b = bin(u);
      for (let r = 0; r < speeds; r++) {
        const p = u - r;
        for (let x = 0; x < 2; x++) {
          const k = at(u, r, x);
          if (p < 0) {
            next[k] = Infinity;
            continue;
          }
          let best = Infinity;
          let arg = 2 * r + x;
          for (let q = Math.max(0, r - reach); q <= Math.min(R, r + reach); q++) {
            const pace = change * Math.abs(q - r);
            for (let y = 0; y < 2; y++) {
              const v = now[at(p, q, y)] + pace + (x === y ? stay : turn);
              if (v < best) {
                best = v;
                arg = 2 * q + y;
              }
            }
          }
          next[k] = best + c[x][b] + move * r;
          came[k] = arg;
        }
      }
    }
    back.push(came);
    [now, next] = [next, now];
  }
  const ends: number[] = [];
  const best: number[] = [];
  for (let h = 0; h <= MOST_HALVES; h++) {
    let arg = -1;
    let v = Infinity;
    for (let d = -SLACK; d <= SLACK; d++) {
      const u = h * HALF + d - low;
      if (u < 0 || u >= size) continue;
      for (let k = at(u, 0, 0); k < at(u + 1, 0, 0); k++) {
        const w = now[k] + lean(d);
        if (w < v) {
          v = w;
          arg = k;
        }
      }
    }
    best.push(v);
    ends.push(arg);
  }
  return {
    cost: best,
    path(h) {
      const angle = new Float64Array(n);
      const sides: boolean[] = new Array(n);
      let s = ends[h];
      for (let i = n - 1; i >= 0; i--) {
        const u = Math.floor(s / (2 * speeds));
        const r = (s >> 1) % speeds;
        angle[i] = ((start + way * (u + low)) / FACING_BINS) * 2 * Math.PI;
        sides[i] = s % 2 === 1;
        if (i) s = (u - r) * speeds * 2 + back[i - 1][s];
      }
      return { angle, swapped: sides };
    },
  };
}
