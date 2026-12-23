import { followTrunk } from './turns';
import { evidenceOf } from './evidence';
import { belongsTo, J, JOINTS, trunkAngle, turnBetween, type Reading } from './readPose';
import { contacts, type AthleteTrack } from './track';

/** One frame to read again, with the body expected there (Halpe 26, x y score, frame pixels). */
export interface Doubt {
  frame: number;
  guess: Float32Array;
}

const middle = (p: Float32Array) => ({
  x: (p[3 * J.pelvis] + p[3 * J.neck]) / 2,
  y: (p[3 * J.pelvis + 1] + p[3 * J.neck + 1]) / 2,
});
const median = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1] ?? 0;

/** How far a colour is from what the athlete wears, in spreads of it (about 1 for the athlete). */
export function dressOf(all: Reading[][], track: AthleteTrack): (r: Reading) => number {
  // The best readings high above the bed: nobody else is up there.
  const ys = track.boxes.map((b, i) => (b ? b.y - track.camera[i].y : NaN));
  const known = ys.filter((y) => Number.isFinite(y)).sort((a, b) => a - b);
  const high = known[Math.floor(known.length * 0.5)];
  const tints = all.flatMap((list, i) => (list[0]?.tint && list[0].score > 0.6 && ys[i] < high ? [list[0].tint] : []));
  if (tints.length < 15) return () => 0;
  // The hue tells two people apart better than the light, which changes with the place and the blur.
  const looks = ([r, g, b]: readonly number[]) => {
    const sum = r + g + b + 30;
    return [(100 * r) / sum, (100 * b) / sum, sum / 12];
  };
  const known3 = tints.map(looks);
  const mid = [0, 1, 2].map((c) => median(known3.map((t) => t[c])));
  const least = [1.6, 1.6, 6];
  const spread = [0, 1, 2].map((c) => Math.max(least[c], 1.5 * median(known3.map((t) => Math.abs(t[c] - mid[c])))));
  return (r) => (r.tint ? Math.hypot(...looks(r.tint).map((v, c) => (v - mid[c]) / spread[c])) / Math.sqrt(3) : 0);
}

/**
 * The people around do not move. The model that misses the athlete reads the same photographer frame after frame at the same place, or the
 * same judge at each contact with the bed, in the same pose to within a few pixels: an athlete never comes back that exactly.
 */
function bystanders(all: Reading[][], track: AthleteTrack, fps: number): Set<Reading> {
  const joints: number[] = [J.lShoulder, J.rShoulder, J.lElbow, J.rElbow, J.lWrist, J.rWrist, J.lHip, J.rHip, J.nose];
  const { body, camera } = track;
  const lows = contacts(track, fps);
  const span = Math.round(0.25 * fps);
  const seen = all.flatMap((list, i) =>
    list
      .filter((r) => r.score > 0.38)
      .map((r) => {
        const m = middle(r.points);
        const low = lows.findIndex((l) => Math.abs(l - i) <= span);
        const shape = joints.flatMap((k) => [(r.points[3 * k] - m.x) / body, (r.points[3 * k + 1] - m.y) / body]);
        return { r, i, low, shape, x: (m.x - camera[i].x) / body, y: (m.y - camera[i].y) / body };
      }),
  );
  const same = (a: number[], b: number[], most: number) => {
    let d = 0;
    for (let k = 0; k < a.length; k += 2) d += Math.hypot(a[k] - b[k], a[k + 1] - b[k + 1]);
    return d / joints.length < most;
  };
  const long = Math.round(0.6 * fps);
  return new Set(
    seen.flatMap((a) => {
      const contactsToo = new Set<number>();
      const around = new Set<number>();
      for (const b of seen) {
        if (a.low >= 0 && b.low >= 0 && b.low !== a.low && same(a.shape, b.shape, 0.035)) contactsToo.add(b.low);
        if (Math.abs(b.i - a.i) <= long && Math.hypot(b.x - a.x, b.y - a.y) < 0.08 && same(a.shape, b.shape, 0.06))
          around.add(b.i);
      }
      const stays = around.size > 0.16 * fps && Math.max(...around) - Math.min(...around) > 0.3 * fps;
      return contactsToo.size >= 3 || stays ? [a.r] : [];
    }),
  );
}

const STRANGE = 2.2;
/** What it adds to the strangeness of a reading to be the one of somebody who does not move. */
const STILL = 1.2;
/** A trunk this far from the athlete's path, in body heights, is somebody else's. */
const ASTRAY = 0.5;

/**
 * Sorts the readings with what the sequence knows: where the athlete is, which way up, what they wear. Returns the readings kept, and the
 * frames that have none good, with the body to look for there.
 */
export function review(all: Reading[][], track: AthleteTrack, fps: number): { kept: Reading[][]; doubts: Doubt[] } {
  const n = all.length;
  const { body, camera } = track;
  const dress = dressOf(all, track);
  const others = bystanders(all, track, fps);
  all.forEach((list, i) => {
    for (const r of list) if (belongsTo(track.others[i], r.points)) others.add(r);
  });
  const strange = (r: Reading) => dress(r) + (others.has(r) ? STILL : 0);
  const off = (r: Reading, i: number) => {
    const at = track.boxes[i];
    const m = middle(r.points);
    return at ? Math.hypot(m.x - at.x, m.y - at.y) / body : 0;
  };
  const good = all.map((list, i) =>
    list.filter((r) => strange(r) < STRANGE && off(r, i) < ASTRAY).sort((a, b) => b.score - a.score),
  );

  // The way up through the clip, then the reading of each frame that goes with it.
  const { trunk } = followTrunk(
    good.map((list) => list.map((r) => ({ r, e: evidenceOf(r, body), score: r.score }))),
    track,
    fps,
  );
  const pick = good.map((list, i) => {
    const fits = list.filter((r) => Math.abs(turnBetween(trunkAngle(r.points), trunk[i])) < 0.6);
    return fits.length && fits[0].score > 0.3 ? fits[0] : null;
  });

  // A reading far from where its neighbours put the athlete is somebody else.
  const still = (i: number) => {
    const m = middle(pick[i]!.points);
    return { x: m.x - camera[i].x, y: m.y - camera[i].y };
  };
  const anchors: number[] = [];
  for (let i = 0; i < n; i++) if (pick[i] && pick[i]!.score > 0.45) anchors.push(i);
  const place = (i: number, skip: number) => {
    // Local parabola through the anchors around the frame.
    const near = anchors.filter((k) => k !== skip && Math.abs(k - i) <= 0.24 * fps + 1);
    const before = near.filter((k) => k < i).slice(-4);
    const after = near.filter((k) => k > i).slice(0, 4);
    const at = [...before, ...after];
    if (before.length < 2 || after.length < 2) return null;
    const pts = at.map(still);
    return {
      x: parabola(
        at,
        pts.map((p) => p.x),
        i,
      ),
      y: parabola(
        at,
        pts.map((p) => p.y),
        i,
      ),
    };
  };

  const kept: Reading[][] = [];
  const doubts: Doubt[] = [];
  for (let i = 0; i < n; i++) {
    const want = place(i, i);
    let mine = pick[i];
    if (mine && want) {
      const p = still(i);
      if (Math.hypot(p.x - want.x, p.y - want.y) > 0.3 * body) mine = null;
    }
    kept.push(
      mine
        ? [mine, ...good[i].filter((r) => r !== mine)]
        : good[i].filter((r) => {
            if (!want) return true;
            const m = middle(r.points);
            return Math.hypot(m.x - camera[i].x - want.x, m.y - camera[i].y - want.y) <= 0.3 * body;
          }),
    );
    if (!track.boxes[i] || (mine && mine.score > 0.55)) continue;
    const guess = expected(i, pick, trunk, want, camera);
    if (guess) doubts.push({ frame: i, guess });
  }
  return { kept, doubts };
}

function parabola(xs: number[], ys: number[], at: number): number {
  // Weighted towards the near ones; degree 2 when there is enough on both sides.
  let s = 0;
  let w = 0;
  const n = xs.length;
  if (n < 6) {
    const k = xs.findIndex((x) => x > at);
    const a = k - 1;
    return ys[a] + ((ys[k] - ys[a]) * (at - xs[a])) / (xs[k] - xs[a]);
  }
  // Mean of the parabolas through one before, one after and a third point: robust to one bad anchor.
  const found: number[] = [];
  for (let a = 0; a < n; a++) {
    for (let b = a + 1; b < n; b++) {
      for (let c = b + 1; c < n; c++) {
        if (!(xs[a] < at && xs[c] > at) || xs[c] - xs[a] < 3) continue;
        const [x0, x1, x2] = [xs[a], xs[b], xs[c]];
        found.push(
          (ys[a] * (at - x1) * (at - x2)) / ((x0 - x1) * (x0 - x2)) +
            (ys[b] * (at - x0) * (at - x2)) / ((x1 - x0) * (x1 - x2)) +
            (ys[c] * (at - x0) * (at - x1)) / ((x2 - x0) * (x2 - x1)),
        );
      }
    }
  }
  if (found.length) return median(found);
  for (let k = 0; k < n; k++) {
    const q = 1 / Math.abs(xs[k] - at);
    s += q * ys[k];
    w += q;
  }
  return s / w;
}

/** The body expected in a frame: the shapes of the nearest good readings on both sides, in the trunk's axes, turned the way the trunk goes. */
function expected(
  i: number,
  pick: (Reading | null)[],
  trunk: Float64Array,
  want: { x: number; y: number } | null,
  camera: { x: number; y: number }[],
): Float32Array | null {
  let a = i - 1;
  while (a >= 0 && i - a < 10 && !(pick[a] && pick[a]!.score > 0.45)) a--;
  let b = i + 1;
  while (b < pick.length && b - i < 10 && !(pick[b] && pick[b]!.score > 0.45)) b++;
  const ra = a >= 0 ? pick[a] : null;
  const rb = b < pick.length ? pick[b] : null;
  if (!ra && !rb) return null;
  const local = (r: Reading) => {
    const m = middle(r.points);
    const t = trunkAngle(r.points);
    const c = Math.cos(t);
    const s = Math.sin(t);
    const out = new Float32Array(2 * JOINTS);
    for (let k = 0; k < JOINTS; k++) {
      const x = r.points[3 * k] - m.x;
      const y = r.points[3 * k + 1] - m.y;
      out[2 * k] = x * c + y * s;
      out[2 * k + 1] = -x * s + y * c;
    }
    return out;
  };
  const w = ra && rb ? (i - a) / (b - a) : ra ? 0 : 1;
  const la = local(ra ?? rb!);
  const lb = local(rb ?? ra!);
  const ma = middle((ra ?? rb!).points);
  const mb = middle((rb ?? ra!).points);
  const ca = camera[ra ? a : b];
  const cb = camera[rb ? b : a];
  const x = (want?.x ?? (ma.x - ca.x) * (1 - w) + (mb.x - cb.x) * w) + camera[i].x;
  const y = (want?.y ?? (ma.y - ca.y) * (1 - w) + (mb.y - cb.y) * w) + camera[i].y;
  const c = Math.cos(trunk[i]);
  const s = Math.sin(trunk[i]);
  const out = new Float32Array(3 * JOINTS);
  for (let k = 0; k < JOINTS; k++) {
    const u = la[2 * k] * (1 - w) + lb[2 * k] * w;
    const v = la[2 * k + 1] * (1 - w) + lb[2 * k + 1] * w;
    out[3 * k] = x + u * c - v * s;
    out[3 * k + 1] = y + u * s + v * c;
    out[3 * k + 2] = 0.5;
  }
  return out;
}

/** Adds what the second look found to the readings of the first. */
export function withSecond(first: Reading[][], second: Map<number, Reading[]>): Reading[][] {
  return first.map((list, i) => [...list, ...(second.get(i) ?? [])]);
}
