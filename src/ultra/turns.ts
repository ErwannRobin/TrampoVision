import { J, type Reading } from './readPose';
import { contacts, type AthleteTrack } from './track';
import type { Evidence } from './evidence';
import { followTurn, trunkCost } from './orient';

/** How the trunk turns in one flight, from a contact with the bed to the next. */
export interface FlightTurn {
  from: number;
  to: number;
  /** Quarters of a somersault, clockwise on screen > 0. */
  quarters: number;
  /** What the next best number of whole somersaults would cost more. */
  margin: number;
}

const BINS = 72;
const STEP = (2 * Math.PI) / BINS;
const MOST_TURNS = 4;
/** How far from upright an athlete may be on the bed, in bins. */
const SLACK = 9;
/** Frames on each side of a contact where the bed changes the rotation, seconds. */
const BED = 0.16;

/**
 * How readily the body turns in each frame, 1 when it is straight: the more folded, the smaller, the faster it turns. From the spread of the
 * joints where they are read, from the size of the box elsewhere.
 */
function readiness(best: (Reading | null)[], track: AthleteTrack): Float64Array {
  const joints: number[] = [
    J.lShoulder,
    J.rShoulder,
    J.lHip,
    J.rHip,
    J.lKnee,
    J.rKnee,
    J.lAnkle,
    J.rAnkle,
    J.lWrist,
    J.rWrist,
    J.nose,
  ];
  const spread = best.map((r, i) => {
    if (r && r.score > 0.4) {
      const p = r.points;
      const cx = joints.reduce((a, k) => a + p[3 * k], 0) / joints.length;
      const cy = joints.reduce((a, k) => a + p[3 * k + 1], 0) / joints.length;
      const s =
        joints.reduce((a: number, k: number) => a + (p[3 * k] - cx) ** 2 + (p[3 * k + 1] - cy) ** 2, 0) / joints.length;
      return Math.sqrt(s) / track.body;
    }
    const b = track.boxes[i];
    return b?.seen ? 0.3 * Math.min(1, Math.hypot(b.w, b.h) / track.body) : NaN;
  });
  return Float64Array.from(spread, (_, i) => {
    const near = spread.slice(Math.max(0, i - 2), i + 3).filter(Number.isFinite);
    const s = near.length ? near.sort((a, b) => a - b)[near.length >> 1] : 0.2;
    // Moment of inertia of a body whose joints are this far from the middle, next to a straight one.
    return (0.004 + 0.3 ** 2) / (0.004 + Math.max(0.12, Math.min(0.32, s)) ** 2);
  });
}

/**
 * The best path of the trunk in one flight, for one way round, to every total. In the air the rotation neither stops nor turns back, and it
 * only quickens or slows as the body folds or opens: a speed is carried from frame to frame, times the change of `ready`.
 */
function profile(cost: Float32Array[], ready: Float64Array, from: number, to: number, way: 1 | -1, fps: number) {
  const n = to - from + 1;
  const R = Math.ceil((3.6 * BINS) / fps);
  const speeds = R + 1;
  const size = MOST_TURNS * BINS + 2 * SLACK + 1;
  const S = size * speeds;
  const bin = (u: number) => (((way * (u - SLACK)) % BINS) + BINS) % BINS;
  const lean = (d: number) => 0.02 * d * d;
  let now = new Float32Array(S).fill(Infinity);
  let next = new Float32Array(S);
  for (let u = 0; u <= 2 * SLACK; u++)
    for (let r = 0; r < speeds; r++) now[u * speeds + r] = cost[from][bin(u)] + lean(u - SLACK) + 0.05 * r;
  const back: Uint8Array[] = [];
  const bed = Math.round(BED * fps);
  // The same change of speed is spread over more frames when there are more of them.
  const scale = fps / 25;
  for (let i = 1; i < n; i++) {
    const free = i <= bed || i > n - 1 - bed;
    const k = free ? 1 : ready[from + i] / ready[from + i - 1];
    const change = (free ? 0.15 : 0.45) * scale;
    const reach = 3;
    const c = cost[from + i];
    const came = new Uint8Array(S);
    for (let r = 0; r < speeds; r++) {
      const mid = Math.round(r / k);
      const lo = Math.max(0, mid - reach);
      const hi = Math.min(R, mid + reach);
      for (let u = 0; u < size; u++) {
        const at = u * speeds + r;
        const p = u - r;
        let best = Infinity;
        let arg = Math.min(R, mid);
        if (p >= 0)
          for (let q = lo; q <= hi; q++) {
            const v = now[p * speeds + q] + change * Math.abs(q * k - r);
            if (v < best) {
              best = v;
              arg = q;
            }
          }
        next[at] = best + c[bin(u)];
        came[at] = arg;
      }
    }
    back.push(came);
    [now, next] = [next, now];
  }
  /** The cheapest end after `quarters`, give or take what a landing may lean. */
  const end = (quarters: number) => {
    let v = Infinity;
    let arg = 0;
    for (let d = -SLACK; d <= SLACK; d++) {
      const u = (quarters * BINS) / 4 + d + SLACK;
      if (u < 0 || u >= size) continue;
      for (let r = 0; r < speeds; r++) {
        const w = now[u * speeds + r] + lean(d);
        if (w < v) {
          v = w;
          arg = u * speeds + r;
        }
      }
    }
    return { cost: v, arg };
  };
  const path = (arg: number) => {
    const out = new Float64Array(n);
    let s = arg;
    for (let i = n - 1; i >= 0; i--) {
      const u = Math.floor(s / speeds);
      const r = s % speeds;
      out[i] = way * (u - SLACK) * STEP;
      if (i) s = (u - r) * speeds + back[i - 1][s];
    }
    return out;
  };
  return { end, path };
}

/**
 * A jump without somersault: the chest may go down over the legs and come back up (a pike or a tuck jump, a seat drop), which no somersault
 * does, but never upside down.
 */
function plain(cost: Float32Array[], from: number, to: number, fps: number) {
  const n = to - from + 1;
  const most = Math.round(BINS / 3);
  const size = 2 * most + 1;
  const R = Math.ceil((1.6 * BINS) / fps);
  const speeds = 2 * R + 1;
  const bin = (u: number) => (u - most + BINS) % BINS;
  const lean = (u: number) => 0.02 * (u - most) ** 2;
  let now = new Float32Array(size * speeds).fill(Infinity);
  for (let u = most - SLACK; u <= most + SLACK; u++)
    for (let r = 0; r < speeds; r++) now[u * speeds + r] = cost[from][bin(u)] + lean(u) + 0.05 * Math.abs(r - R);
  const back: Uint8Array[] = [];
  const change = (0.15 * fps) / 25;
  for (let i = 1; i < n; i++) {
    const next = new Float32Array(size * speeds).fill(Infinity);
    const came = new Uint8Array(size * speeds);
    for (let u = 0; u < size; u++)
      for (let r = 0; r < speeds; r++) {
        const p = u - (r - R);
        if (p < 0 || p >= size) continue;
        const at = u * speeds + r;
        for (let q = Math.max(0, r - 3); q <= Math.min(speeds - 1, r + 3); q++) {
          const v = now[p * speeds + q] + change * Math.abs(q - r);
          if (v < next[at]) {
            next[at] = v;
            came[at] = q;
          }
        }
        next[at] += cost[from + i][bin(u)] + 0.02 * Math.abs(r - R);
      }
    back.push(came);
    now = next;
  }
  let arg = most * speeds + R;
  let best = Infinity;
  for (let u = most - SLACK; u <= most + SLACK; u++)
    for (let r = 0; r < speeds; r++)
      if (now[u * speeds + r] + lean(u) < best) {
        best = now[u * speeds + r] + lean(u);
        arg = u * speeds + r;
      }
  const path = () => {
    const out = new Float64Array(n);
    let s = arg;
    for (let i = n - 1; i >= 0; i--) {
      const u = Math.floor(s / speeds);
      const r = s % speeds;
      out[i] = (u - most) * STEP;
      if (i) s = (u - (r - R)) * speeds + back[i - 1][s];
    }
    return out;
  };
  return { cost: best, path };
}

/** For the checking scripts: every total considered in each flight. */
export const watch: {
  seen?: (from: number, found: { q: number; cost: number; path: () => Float64Array }[], cost: Float32Array[]) => void;
} = {};

/** The trunk's angle through the clip, counted on from the start, and how much it turns in each flight. */
export function followTrunk(
  readings: { r: Reading; e: Evidence; score: number }[][],
  track: AthleteTrack,
  fps: number,
): { trunk: Float64Array; flights: FlightTurn[] } {
  const cost = trunkCost(readings, BINS);
  const { angle } = followTurn(cost, { bins: BINS, fastest: (4.2 * 2 * Math.PI) / fps, change: 0.25, move: 0.02 });
  const best = readings.map((l) => l.reduce<Reading | null>((a, b) => (!a || b.score > a.score ? b.r : a), null));
  const ready = readiness(best, track);
  const lows = contacts(track, fps);
  const flights: FlightTurn[] = [];
  const trunk = angle.slice();
  for (let k = 1; k < lows.length; k++) {
    const [from, to] = [lows[k - 1], lows[k]];
    if ((to - from) / fps > 3.2) continue;
    const both = ([1, -1] as const).map((way) => profile(cost, ready, from, to, way, fps));
    const found = both.flatMap((p, w) =>
      Array.from({ length: 4 * MOST_TURNS + 1 }, (_, q) => {
        const e = p.end(q);
        // Landing on the back or the front is for beginners' routines and falls: it must show.
        return { q: w ? -q : q, cost: e.cost + (q % 4 ? 5 : 0), path: () => p.path(e.arg) };
      }),
    );
    found.push({ q: 0, ...plain(cost, from, to, fps) });
    found.sort((a, b) => a.cost - b.cost);
    watch.seen?.(from, found, cost);
    const top = found[0];
    const other = found.find((f) => Math.abs(f.q - top.q) >= 3);
    top.path().forEach((v, i) => (trunk[from + i] = v));
    flights.push({ from, to, quarters: top.q, margin: other ? other.cost - top.cost : 9 });
  }
  return { trunk, flights };
}
