import type { Candidate, Scan } from './scan';

/** Where the athlete is in each frame, in frame pixels. */
export interface Sighting {
  x: number;
  y: number;
  w: number;
  h: number;
  /** false: nothing was seen there, the place is worked out from the frames around. */
  seen: boolean;
}

export interface AthleteTrack {
  /** null: outside the stretch the athlete was followed. */
  boxes: (Sighting | null)[];
  /** Sum of the camera's moves up to each frame: frame position minus this is a position in the still scene. */
  camera: { x: number; y: number }[];
  /** Height of the standing athlete, pixels. */
  body: number;
  /** Cuts of the picture: the first frame of each new shot. */
  cuts: number[];
  /** In each frame, the people who stay where they are: judges, coaches, photographers. */
  others: Place[][];
}

/** A box, by its middle, in pixels of the frame. */
export interface Place {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The mean difference left between two frames above this is a cut (of the clipped 25). */
const CUT_RESIDUAL = 13;
const MISS = -0.35;
const MAX_MISSES = 12;
/** How far to the side of where they mostly are an athlete goes, in body heights: 1 at most in the clips measured. */
const LANE = 1.3;

/** The size of the athlete, from the things that move: the upper part of their largest side. */
function bodySize(scan: Scan): number {
  const sizes: number[] = [];
  for (const list of scan.candidates) {
    let best: Candidate | null = null;
    for (const c of list)
      if (c.person > 0.4 && c.score > 0.5 && c.motion > 6 && (!best || c.motion > best.motion)) best = c;
    if (best) sizes.push(Math.hypot(best.w, best.h));
  }
  sizes.sort((a, b) => a - b);
  return sizes.length ? sizes[Math.floor(sizes.length * 0.75)] : scan.height / 6;
}

/**
 * The path of the one who jumps: among everything seen, the chain of boxes that keeps moving, by the best total over the shot (Viterbi).
 * The judges, the spotters and the public are better seen than a tucked athlete, but they stay where they are.
 */
export function followAthlete(scan: Scan, fps: number): AthleteTrack {
  const n = scan.candidates.length;
  const camera: { x: number; y: number }[] = [];
  const cuts: number[] = [];
  for (let i = 0; i < n; i++) {
    const cut = i > 0 && scan.shifts[i].residual > CUT_RESIDUAL;
    if (cut) cuts.push(i);
    const p = camera[i - 1] ?? { x: 0, y: 0 };
    camera.push(cut || !i ? { ...p } : { x: p.x + scan.shifts[i].dx, y: p.y + scan.shifts[i].dy });
  }
  const body = bodySize(scan);
  /** The number of cuts before each frame: places are not compared across one. */
  const scenes = scan.shifts.map((_, i) => cuts.filter((c) => c <= i).length);

  // How long each place of the still scene is occupied by something: a person who does not leave is not the athlete.
  const cell = body / 3;
  const place = new Map<string, number>();
  const keyOf = (i: number, c: Candidate, ox = 0, oy = 0) =>
    `${Math.round((c.x - camera[i].x) / cell) + ox}|${Math.round((c.y - camera[i].y) / cell) + oy}`;
  for (let i = 0; i < n; i++)
    for (const c of scan.candidates[i]) if (c.score > 0.3) place.set(keyOf(i, c), (place.get(keyOf(i, c)) ?? 0) + 1);
  const crowded = (i: number, c: Candidate) => (place.get(keyOf(i, c)) ?? 0) / n;

  const worth = (i: number, c: Candidate): number => {
    const size = Math.hypot(c.w, c.h) / body;
    if (size > 2 || size < 0.2) return -2;
    const moving = Math.min(1, c.motion / 12);
    const sure = c.score * (0.4 + 0.6 * c.person);
    return (
      0.55 * sure + 0.9 * moving - 0.35 - 1.2 * Math.min(0.6, crowded(i, c) * 2) - (size > 1.5 || size < 0.35 ? 0.3 : 0)
    );
  };

  interface Node {
    i: number;
    c: Candidate;
    total: number;
    from: Node | null;
  }
  let seen = scan.candidates;
  /** What was found not to be the athlete. */
  const aside = new Set<Candidate>();
  /** The best chain between two frames. */
  const chain = (start: number, end: number, ease = 0): Node | null => {
    const recent: Node[][] = [];
    let best: Node | null = null;
    for (let i = start; i < end; i++) {
      const nodes: Node[] = [];
      for (const c of seen[i]) {
        const w = worth(i, c) + ease;
        if (w < -1.5 || aside.has(c)) continue;
        let total = 0;
        let from: Node | null = null;
        for (let back = 1; back <= MAX_MISSES && back <= i - start; back++) {
          for (const p of recent[i - start - back]) {
            const dx = c.x - camera[i].x - (p.c.x - camera[p.i].x);
            const dy = c.y - camera[i].y - (p.c.y - camera[p.i].y);
            const reach = Math.hypot(dx, dy) / body / back;
            if (reach > 0.6) continue;
            const t =
              p.total +
              MISS * (back - 1) -
              4 * Math.max(0, reach - 0.25) -
              0.4 * Math.min(1.5, (Math.abs(dx) / body / back) * 3);
            if (t > total) {
              total = t;
              from = p;
            }
          }
        }
        const node = { i, c, total: total + w, from };
        nodes.push(node);
        if (!best || node.total > best.total) best = node;
      }
      recent.push(nodes);
    }
    return best;
  };

  const boxes: (Sighting | null)[] = Array.from({ length: n }, () => null);
  const lay = (last: Node | null) => {
    let start = n;
    for (let node = last; node; node = node.from) {
      boxes[node.i] = { x: node.c.x, y: node.c.y, w: node.c.w, h: node.c.h, seen: true };
      start = node.i;
    }
    return start;
  };
  /** A few frames of something quick: perhaps the athlete, in a chain cut short. */
  const hops = (last: Node) => {
    let first = last;
    while (first.from) first = first.from;
    const far = Math.abs(last.c.y - camera[last.i].y - (first.c.y - camera[first.i].y));
    return far > (1.2 * body * (last.i - first.i)) / fps;
  };
  /** A chain that goes up and down like someone who jumps: what is left around the best one may hold more of the routine. */
  const jumps = (last: Node | null) => {
    let low = -Infinity;
    let high = Infinity;
    let count = 0;
    for (let node = last; node; node = node.from) {
      const y = node.c.y - camera[node.i].y;
      low = Math.max(low, y);
      high = Math.min(high, y);
      count++;
    }
    return count >= 8 && low - high > 1.2 * body;
  };
  /**
   * The best chain between two frames, then what is left before and after it: a chain may stop in the middle of the routine. In such a hole,
   * someone small who hangs at the top of a jump, hardly moving, is worth following too: `ease`.
   */
  const cover = (from: number, to: number, whatever = false): void => {
    if (to - from < 8) return;
    for (const ease of whatever ? [0] : [0, 0, 0, 0.2, 0.2, 0.2, 0.2, 0.2]) {
      const last = chain(from, to, ease);
      if (!last) continue;
      if (whatever || jumps(last)) {
        cover(from, lay(last));
        cover(last.i + 1, to);
        return;
      }
      // Somebody walking may be the best there: put aside, and the next one is looked at. Not for a piece of a jump, too short to tell.
      if (!hops(last)) for (let node: Node | null = last; node; node = node.from) aside.add(node.c);
    }
  };
  cover(0, n, true);
  // Nobody leaves the trampoline: far to the side of where the athlete mostly is, it is their partner of a synchronised pair, or a judge.
  const lanes = [0, ...cuts].map((_, k) => {
    const at = boxes.flatMap((b, i) => (b && scenes[i] === k ? [b.x - camera[i].x] : []));
    return at.length > fps ? median(at) : null;
  });
  const inLane = scan.candidates.map((list, i) => {
    const lane = lanes[scenes[i]];
    return lane === null ? list : list.filter((c) => Math.abs(c.x - camera[i].x - lane) < LANE * body);
  });
  if (boxes.some((b, i) => b && !inLane[i].some((c) => c.x === b.x && c.y === b.y))) {
    seen = inLane;
    boxes.fill(null);
    cover(0, n, true);
  }
  fillGaps(boxes, camera);
  alongFlights(boxes, inLane, camera, body, fps);
  return { boxes, camera, body, cuts, others: standing(scan, camera, body, fps) };
}

/** The frames where the athlete is lowest: the middle of each contact with the bed. */
export function contacts(track: Pick<AthleteTrack, 'boxes' | 'camera' | 'body'>, fps: number): number[] {
  const y = track.boxes.map((b, i) => (b ? b.y - track.camera[i].y : NaN));
  const smooth = y.map((_, i) => median([i - 1, i, i + 1].map((k) => y[k]).filter((v) => Number.isFinite(v))));
  const near = Math.round(0.45 * fps);
  const lows: number[] = [];
  for (let i = 0; i < y.length; i++) {
    if (!Number.isFinite(smooth[i])) continue;
    let low = true;
    for (let k = i - near; k <= i + near && low; k++)
      if (k !== i && (smooth[k] > smooth[i] || (smooth[k] === smooth[i] && k < i))) low = false;
    if (!low) continue;
    // A bounce rises on both sides, unless the athlete's track starts or ends there.
    const rise = (dir: number) => {
      let top = -Infinity;
      for (let k = 1; k <= 1.3 * fps; k++)
        if (Number.isFinite(smooth[i + dir * k])) top = Math.max(top, smooth[i] - smooth[i + dir * k]);
      return top;
    };
    if (Math.max(rise(1), rise(-1)) <= 0.5 * track.body) continue;
    // The bed is as low as it goes near there: a dip in mid-air is something else seen for a few frames.
    const around = smooth
      .slice(Math.max(0, i - Math.round(1.6 * fps)), i + Math.round(1.6 * fps))
      .filter(Number.isFinite);
    const bottom = Math.max(...around);
    if (bottom - smooth[i] < 0.35 * (bottom - Math.min(...around))) lows.push(i);
  }
  return lows;
}

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? s[s.length >> 1] : NaN;
};

/** The people seen at the same place of the scene for most of a second or more. They are kept while the athlete passes in front of them. */
function standing(scan: Scan, camera: { x: number; y: number }[], body: number, fps: number): Place[][] {
  const still = scan.candidates.map((list, i) =>
    list
      .filter((c) => c.person > 0.35 && c.motion < 4 && Math.hypot(c.w, c.h) < 1.2 * body)
      .map((c) => ({ x: c.x - camera[i].x, y: c.y - camera[i].y, w: c.w, h: c.h })),
  );
  const near = (a: Place, b: Place) =>
    Math.abs(a.x - b.x) < 0.08 * body && Math.abs(a.y - b.y) < 0.08 * body && Math.abs(a.h - b.h) < 0.35 * a.h;
  const reach = Math.round(fps);
  const stay = still.map((list, i) =>
    list.filter((c) => {
      let n = 0;
      for (let k = Math.max(0, i - reach); k <= Math.min(still.length - 1, i + reach); k++)
        if (still[k].some((o) => near(c, o))) n++;
      return n > 0.8 * reach;
    }),
  );
  const keep = Math.round(0.6 * fps);
  return stay.map((list, i) => {
    const all = [...list];
    for (let d = 1; d <= keep; d++)
      for (const k of [i - d, i + d]) for (const o of stay[k] ?? []) if (!all.some((c) => near(c, o))) all.push(o);
    return all.map((c) => ({
      x: Math.round(c.x + camera[i].x),
      y: Math.round(c.y + camera[i].y),
      w: Math.round(c.w),
      h: Math.round(c.h),
    }));
  });
}

/** Half the time spent on the bed, seconds. */
const BED = 0.17;
/** How far from the path worked out something may be and still be the athlete, in body heights. */
const NEAR = 0.35;

/** A flight: x = x0 + vx·t, y = y0 + vy·t + g·t²/2, in the still scene, t in frames from `from`. */
interface Throw {
  from: number;
  to: number;
  x0: number;
  vx: number;
  y0: number;
  vy: number;
  worth: number;
}

/**
 * In the air nobody changes their path: between two contacts it is a parabola, and gravity is the same in all of them. Each flight is worked
 * out again from everything that moved, then the athlete is looked for along it. So a coach or a judge the path had slipped onto is left out.
 */
function alongFlights(
  boxes: (Sighting | null)[],
  candidates: Candidate[][],
  camera: { x: number; y: number }[],
  body: number,
  fps: number,
): void {
  const lows = contacts({ boxes, camera, body }, fps);
  const spans = lows.slice(1).flatMap((to, k) => {
    const s = (to - lows[k]) / fps;
    return s > 0.7 && s < 3.2 ? [{ from: lows[k], to }] : [];
  });
  // Gravity in this picture, from the flights as first followed.
  const pulls = spans.flatMap(({ from, to }) => {
    if ((to - from) / fps < 1) return [];
    const at: number[] = [];
    for (let i = from + Math.ceil(BED * fps); i <= to - BED * fps; i++) if (boxes[i]?.seen) at.push(i);
    if (at.length < 8) return [];
    const f = polynomial(
      at,
      at.map((i) => boxes[i]!.y - camera[i].y),
      2,
    );
    return [f(from + 1) - 2 * f(from) + f(from - 1)];
  });
  const g = median(pulls);
  if (!(g > 0) || pulls.length < 3) return;

  const still = candidates.map((list, i) =>
    list
      .filter((c) => c.motion > 4 && Math.hypot(c.w, c.h) < 1.6 * body && Math.hypot(c.w, c.h) > 0.2 * body)
      .sort((a, b) => b.motion + 10 * b.score - (a.motion + 10 * a.score))
      .slice(0, 8)
      .map((c) => ({ x: c.x - camera[i].x, y: c.y - camera[i].y, w: Math.min(1, c.motion / 12) + 0.5 * c.score })),
  );
  const throws = spans.map(({ from, to }): Throw | null => {
    const a = from + Math.ceil(BED * fps);
    const b = to - Math.ceil(BED * fps);
    const points: { t: number; x: number; y: number }[] = [];
    for (let i = a; i <= b; i++)
      for (const c of still[i]) points.push({ t: i - from, x: c.x, y: c.y - (g * (i - from) ** 2) / 2 });
    let best: Throw | null = null;
    const apart = 0.35 * (to - from);
    const tries = Math.min(4000, points.length * points.length);
    // Always the same draws: the same clip gives the same answer.
    let seed = 7;
    const draw = () => (seed = (seed * 48271) % 2147483647) % points.length;
    for (let k = 0; k < tries; k++) {
      const p = points[draw()];
      const q = points[draw()];
      if (Math.abs(p.t - q.t) < apart) continue;
      const vx = (q.x - p.x) / (q.t - p.t);
      const vy = (q.y - p.y) / (q.t - p.t);
      // Up, then down as fast: the two contacts are about as high as each other.
      if (Math.abs(vy * (to - from) + (g * (to - from) ** 2) / 2) > 1.2 * body || Math.abs(vx) * (to - from) > 2 * body)
        continue;
      const x0 = p.x - vx * p.t;
      const y0 = p.y - vy * p.t;
      let worth = 0;
      for (let i = a; i <= b; i++) {
        const t = i - from;
        const x = x0 + vx * t;
        const y = y0 + vy * t + (g * t * t) / 2;
        let top = 0;
        for (const c of still[i]) top = Math.max(top, c.w * (1 - Math.hypot(c.x - x, c.y - y) / (NEAR * body)));
        worth += top;
      }
      if (!best || worth > best.worth) best = { from, to, x0, vx, y0, vy, worth };
    }
    return best && best.worth > 0.2 * (b - a) ? best : null;
  });

  const path: ({ x: number; y: number } | null)[] = boxes.map(() => null);
  const bed = Math.ceil(BED * fps);
  const at = (f: Throw, i: number) => {
    const t = i - f.from;
    return { x: f.x0 + f.vx * t, y: f.y0 + f.vy * t + (g * t * t) / 2 };
  };
  throws.forEach((f, k) => {
    if (!f) return;
    for (let i = f.from + bed; i <= f.to - bed; i++) path[i] = at(f, i);
    const next = throws[k + 1];
    if (!next || next.from !== f.to) return;
    // On the bed: slowed down, then thrown back up, without a jolt at either end.
    const [i0, i1] = [f.to - bed, f.to + bed];
    const [p, q] = [at(f, i0), at(next, i1)];
    const span = i1 - i0;
    const v = f.vy + g * (i0 - f.from);
    const w = next.vy + g * bed;
    for (let i = i0 + 1; i < i1; i++) {
      const s = (i - i0) / span;
      const h = (a0: number, m0: number, a1: number, m1: number) =>
        (2 * s ** 3 - 3 * s ** 2 + 1) * a0 +
        (s ** 3 - 2 * s ** 2 + s) * span * m0 +
        (3 * s ** 2 - 2 * s ** 3) * a1 +
        (s ** 3 - s ** 2) * span * m1;
      path[i] = { x: h(p.x, f.vx, q.x, next.vx), y: h(p.y, v, q.y, w) };
    }
  });

  path.forEach((want, i) => {
    if (!want) return;
    const x = want.x + camera[i].x;
    const y = want.y + camera[i].y;
    let best: Candidate | null = null;
    let top = 0;
    for (const c of candidates[i]) {
      const size = Math.hypot(c.w, c.h) / body;
      if (size > 1.6 || size < 0.3) continue;
      const off = Math.hypot(c.x - x, c.y - y) / (NEAR * body);
      // The whole body rather than a part of it, and what moves rather than what stays.
      const v = 0.6 * Math.min(1, c.motion / 12) + 0.5 * c.score + 0.4 * c.person + 0.3 * Math.min(1, size) - 1.1 * off;
      if (off < 1 && v > top) {
        top = v;
        best = c;
      }
    }
    const size = 0.8 * body;
    boxes[i] = best
      ? { x: best.x, y: best.y, w: best.w, h: best.h, seen: true }
      : { x, y, w: size, h: size, seen: false };
  });
}

/** Bridges the frames where nothing was seen with the parabola through the sightings around them, in the still scene. */
function fillGaps(boxes: (Sighting | null)[], camera: { x: number; y: number }[]): void {
  for (let i = 1; i < boxes.length; i++) {
    if (boxes[i] || !boxes[i - 1]) continue;
    let j = i;
    while (j < boxes.length && !boxes[j]) j++;
    if (j >= boxes.length) return;
    const at: number[] = [];
    for (let k = i - 1; k >= 0 && at.length < 4 && boxes[k]?.seen; k--) at.push(k);
    for (let k = j; k < boxes.length && at.length < 8 && boxes[k]?.seen; k++) at.push(k);
    const fit = (get: (k: number) => number) => polynomial(at, at.map(get), at.length > 5 ? 2 : 1);
    const fx = fit((k) => boxes[k]!.x - camera[k].x);
    const fy = fit((k) => boxes[k]!.y - camera[k].y);
    const size = Math.max(boxes[i - 1]!.w, boxes[i - 1]!.h, boxes[j]!.w, boxes[j]!.h);
    for (let k = i; k < j; k++)
      boxes[k] = { x: fx(k) + camera[k].x, y: fy(k) + camera[k].y, w: size, h: size, seen: false };
    i = j;
  }
}

/** Least squares polynomial of degree 1 or 2. */
export function polynomial(xs: number[], ys: number[], degree: number): (x: number) => number {
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  const d = degree + 1;
  const a = Array.from({ length: d }, () => new Array<number>(d + 1).fill(0));
  xs.forEach((x, k) => {
    const p = [1, x - m, (x - m) ** 2];
    for (let r = 0; r < d; r++) {
      for (let c = 0; c < d; c++) a[r][c] += p[r] * p[c];
      a[r][d] += p[r] * ys[k];
    }
  });
  for (let r = 0; r < d; r++) a[r][r] += 1e-9;
  for (let r = 0; r < d; r++) {
    let pivot = r;
    for (let q = r + 1; q < d; q++) if (Math.abs(a[q][r]) > Math.abs(a[pivot][r])) pivot = q;
    [a[r], a[pivot]] = [a[pivot], a[r]];
    for (let q = 0; q < d; q++) {
      if (q === r) continue;
      const f = a[q][r] / a[r][r];
      for (let c = r; c <= d; c++) a[q][c] -= f * a[r][c];
    }
  }
  const s = a.map((row, r) => row[d] / row[r]);
  return (x) => s.reduce((sum, v, k) => sum + v * (x - m) ** k, 0);
}
