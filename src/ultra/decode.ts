import { evidenceOf } from './evidence';
import { FACING_BINS, MOST_HALVES, twistProfile, type Faces } from './twist';
import { facingCost } from './orient';
import { followTrunk } from './turns';
import { turnBetween, type Reading } from './readPose';
import type { Movement } from '../skills/fig/elements';
import type { UltraRoutine } from './routine';
import { review } from './refine';
import { sideLinks, swapSides } from './sides';
import type { AthleteTrack } from './track';

export interface UltraFlight {
  /** The lowest points on the bed before and after, frames. */
  from: number;
  to: number;
  /** Somersaults, signed (clockwise on screen > 0). */
  turns: number;
  /** What the next best number of somersaults would cost more. */
  turnMargin: number;
  /** Somersaults in quarters and half twists, as counted. */
  quarters: number;
  halves: number;
  /** What the next best count of half twists would cost more: under 3, it is a close call. */
  margin: number;
  /** Cost of each count of half twists. */
  costs: number[];
  direction: 'front' | 'back' | null;
  side: 1 | -1;
  position: 'tuck' | 'pike' | 'straight';
  /** Hip and knee angle at the most closed moment, degrees. */
  hip: number;
  knee: number;
}

export interface UltraDecode {
  routine: UltraRoutine;
  /** The reading kept for each frame (Halpe 26: x, y, score), null where there is none. */
  body: (Float32Array | null)[];
  flights: UltraFlight[];
  trunk: Float64Array;
  twist: Float64Array;
  /** Frames where the model took left for right. */
  swapped: boolean[];
}

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? s[s.length >> 1] : NaN;
};

export function decodeRoutine(raw: Reading[][], track: AthleteTrack, fps: number): UltraDecode {
  const n = raw.length;
  const all = review(raw, track, fps).kept;
  const readings = all.map((list) => list.map((r) => ({ r, e: evidenceOf(r, track.body), score: r.score })));
  const { trunk, flights: turned } = followTrunk(readings, track, fps);
  // The reading that goes with the trunk's path, if any.
  const kept = readings.map((list, i) => {
    let best: (typeof list)[number] | null = null;
    for (const r of list)
      if (Math.abs(turnBetween(r.e.trunk, trunk[i])) < 0.7 && (!best || r.score > best.score)) best = r;
    return best;
  });
  const fair = kept.map((k) => (k && k.score > 0.3 ? k : null));
  const faces: Faces = {
    asRead: fair.map((k) => facingCost(k && k.e, FACING_BINS)),
    swapped: fair.map((k) => facingCost(k && k.e, FACING_BINS, true)),
    links: sideLinks(
      fair.map((k) => k && k.r),
      track.body,
    ),
  };
  const held = kept.map((k) => (k && k.score > 0.35 ? Math.max(0, Math.min(1, (130 - k.e.hip) / 40)) : 0));

  const spans = turned.map((f) => ({ ...f, turns: f.quarters / 4 }));
  const twists = twistsOf(spans, faces, held, fps);

  const twist = new Float64Array(n).fill(NaN);
  const swapped: boolean[] = new Array(n).fill(false);
  const flightOf = (k: number, halves: number): UltraFlight => {
    const { from, to, turns, margin: turnMargin } = spans[k];
    const { side, costs } = twists[k];
    const path = twists[k].path(halves);
    // Less than nothing when the skills around, or the others of the routine, speak for a count that is not the likeliest alone.
    const margin = Math.min(...costs.filter((_, h) => h !== halves)) - costs[halves];
    path.angle.forEach((v, i) => (twist[from + i] = v));
    path.swapped.forEach((v, i) => (swapped[from + i] = v));
    // The shape is the one of the most closed moment that lasts, away from the bed: a skill with a pike only in its first part is piked.
    const air: { hip: number; knee: number }[] = [];
    let folded = 0;
    for (let i = from + Math.round(0.4 * fps); i <= to - Math.round(0.42 * fps); i++) {
      const r = kept[i];
      const b = track.boxes[i];
      // A box much smaller than the body: it is folded, so even a poor reading is worth hearing on how.
      const small = !!b?.seen && Math.hypot(b.w, b.h) < 0.75 * track.body;
      if (small) folded++;
      if (!r || r.score < (small ? 0.2 : 0.3) || r.e.shapeW < (small ? 0.1 : 0.4)) continue;
      if (small && r.e.hip > OPEN && r.score < 0.5) continue;
      // Legs behind the chest: arched, not folded.
      const arched = r.e.legs * Math.sin(twist[i]) < -0.05;
      air.push({ hip: arched ? 180 : r.e.hip, knee: r.e.knee });
    }
    air.sort((a, b) => a.hip - b.hip);
    // Folded for a while but never read so: the most closed reading there is.
    const rank = folded > 0.2 * fps ? 1 : Math.max(2, Math.round(0.1 * fps));
    const hip = air[Math.min(air.length - 1, rank)]?.hip ?? NaN;
    const knee = median(air.filter((a) => a.hip <= hip + 20).map((a) => a.knee));
    const quarters = Math.abs(4 * turns);
    return {
      from,
      to,
      turns,
      turnMargin,
      quarters,
      halves,
      margin,
      costs,
      direction: quarters < 2 ? null : turns * side > 0 ? 'front' : 'back',
      position: !(hip < OPEN) ? 'straight' : knee < kneesOf(hip) ? 'tuck' : 'pike',
      hip,
      knee,
      side,
    };
  };
  const flights = spans.map((_, k) => flightOf(k, twists[k].halves));
  unlike(flights, flightOf);
  // Never read in the air: nothing to say of it (somebody walking off, the end of a stream).
  const known = flights.filter((f) => Number.isFinite(f.hip));
  return {
    flights: known,
    trunk,
    twist,
    swapped,
    body: kept.map((k, i) => k && (swapped[i] ? swapSides(k.r) : k.r).points),
    routine: routineOf(known, fps),
  };
}

/**
 * Knee angle under which a folded body is tucked. A body closed tight on itself has its knees well bent in a tuck, and a blurred pike is read
 * with knees somewhat bent; a loose tuck, open at the hips, is open at the knees as well.
 */
const kneesOf = (hip: number) => Math.max(103, Math.min(130, 103 + 0.9 * (hip - 50)));

/** Hip angle over which a body is straight. */
const OPEN = 128;

const sure = (margin: number) => 1 / (1 + Math.exp(-margin / 1.5));
/** How far a value is from the limit between two answers, as a share. */
const clear = (v: number, limit: number, spread: number) =>
  Number.isFinite(v) ? sure((1.5 * Math.abs(v - limit)) / spread) : 0.5;

function routineOf(flights: UltraFlight[], fps: number): UltraRoutine {
  return {
    version: 1,
    flights: flights.map((f) => {
      const somersaults = f.quarters < 2 ? 0 : f.quarters / 4;
      const movement: Movement = { direction: f.direction, somersaults, twists: f.halves / 2, position: f.position };
      const parts = {
        somersaults: sure(f.turnMargin),
        twists: sure(f.margin),
        position: Math.min(clear(f.hip, OPEN, 15), f.position === 'straight' ? 1 : clear(f.knee, kneesOf(f.hip), 12)),
      };
      const best = f.costs[f.halves];
      const others = f.costs
        .map((c, h) => ({ h, gap: c - best }))
        .filter((c) => c.h !== f.halves && c.gap < 5)
        .sort((a, b) => a.gap - b.gap)
        .slice(0, 3)
        .map((c) => ({
          // An odd change of the half twists turns the athlete round at the end, not the somersault: the direction stays.
          movement: { ...movement, twists: c.h / 2 },
          confidence: (1 - sure(c.gap)) * parts.somersaults * parts.position,
        }));
      return {
        fromS: f.from / fps,
        toS: f.to / fps,
        movement,
        turns: f.turns,
        confidence: parts.somersaults * parts.twists * parts.position,
        parts,
        others,
        hip: f.hip,
        knee: f.knee,
        side: f.side,
      };
    }),
  };
}

/** What the rules of the sport say of a count of half twists, before looking: a cost. */
function habit(quarters: number, direction: 'front' | 'back' | null, h: number): number {
  if (!direction) return h ? 2 + 0.5 * h : 0;
  // A skill lands so that the next one can leave: forward ones carry an odd count of half twists, backward ones an even count.
  const odd = h % 2 === 1;
  const wrong = (direction === 'front') !== odd;
  const plain = h === 0 && quarters <= 4 ? 2 : 5;
  // Three twists in a double are common at the top (Miller), more are not.
  const many = quarters >= 11 ? 3 : 6;
  return (wrong ? plain : 0) + 0.15 * h + 1.5 * Math.max(0, h - many);
}

/** Forward and backward skills alternate in most routines: what two of the same direction in a row cost. */
const SAME_WAY = 1.5;

/**
 * Where the camera stands, in bins of facing away from square to the trampoline: people face its ends on the bed, and the camera does not
 * move round it in a clip. 9 is the camera at one end, with the athlete's chest or back to it.
 */
const AXES = [0, 3, -3, 6, -6, 9];

/** A triple done twice counts once, so nobody does it on purpose: what it takes to believe it, against a whole twist more or less. */
const REPEATED = 1.8;

/** Where a triple is the same as another of the routine and a whole twist more or less is about as likely, it is that one. */
function unlike(flights: UltraFlight[], flightOf: (k: number, halves: number) => UltraFlight): void {
  const same = (a: UltraFlight, b: UltraFlight) =>
    a.quarters === b.quarters && a.halves === b.halves && a.direction === b.direction && a.position === b.position;
  const repeated = (f: UltraFlight, k: number) => flights.some((g, j) => j !== k && same(f, g));
  const order = flights.map((_, k) => k).sort((a, b) => flights[a].margin - flights[b].margin);
  for (const k of order) {
    const f = flights[k];
    // Only triples: in a double the same twists may be shared out another way between the somersaults, which makes it another skill.
    if (f.quarters < 11 || !repeated(f, k)) continue;
    const other = [f.halves - 2, f.halves + 2]
      .filter((h) => h >= 0 && h <= MOST_HALVES && f.costs[h] - f.costs[f.halves] < REPEATED)
      .sort((a, b) => f.costs[a] - f.costs[b])
      .map((h) => flightOf(k, h))
      .find((g) => !repeated(g, k));
    if (other) flights[k] = other;
  }
}

interface SpanTwist {
  halves: number;
  /** Where the athlete faces on the bed before: +1 to the right of the picture, −1 to the left. */
  side: 1 | -1;
  costs: number[];
  path: (halves: number) => { angle: Float64Array; swapped: boolean[] };
}

/**
 * The half twists of all the flights together: the side an athlete lands on is the side they leave from, and they twist the same way round
 * in every skill.
 */
function twistsOf(
  spans: { from: number; to: number; turns: number }[],
  faces: Faces,
  held: number[],
  fps: number,
): SpanTwist[] {
  const SIDES = [1, -1] as const;
  const run = (way: 1 | -1, axis: number) => {
    const profiles = spans.map(({ from, to }) =>
      SIDES.map((side) =>
        twistProfile(faces, held, { from, to }, ((side > 0 ? 1 : 3) * FACING_BINS) / 4 + axis, way, fps),
      ),
    );
    const costOf = (k: number, s: number, h: number) => {
      const { turns } = spans[k];
      const q = Math.abs(4 * turns);
      return profiles[k][s].cost[h] + habit(q, q < 2 ? null : turns * SIDES[s] > 0 ? 'front' : 'back', h);
    };
    // State before each flight: the side faced, and the direction of the skill before (0: none, 1: front, 2: back).
    const states = SIDES.flatMap((_, s) => [0, 1, 2].map((d) => ({ s, d })));
    let total = states.map(({ d }) => (d ? Infinity : 0));
    const from: { state: number; h: number }[][] = [];
    for (let k = 0; k < spans.length; k++) {
      const joined = k > 0 && spans[k].from === spans[k - 1].to;
      const next = states.map(() => Infinity);
      const back = states.map(() => ({ state: 0, h: 0 }));
      const lost = Math.min(...total);
      states.forEach(({ s, d }, state) => {
        const before = joined || !k ? total[state] : lost;
        if (before === Infinity) return;
        const { turns } = spans[k];
        const now = Math.abs(turns) < 0.5 ? 0 : turns * SIDES[s] > 0 ? 1 : 2;
        const again = joined && now && now === d ? SAME_WAY : 0;
        for (let h = 0; h <= MOST_HALVES; h++) {
          const v = before + again + costOf(k, s, h);
          const to = 3 * (h % 2 ? 1 - s : s) + now;
          if (v < next[to]) {
            next[to] = v;
            back[to] = { state, h };
          }
        }
      });
      from.push(back);
      total = next;
    }
    let state = total.indexOf(Math.min(...total));
    const cost = total[state];
    const out: SpanTwist[] = [];
    for (let k = spans.length - 1; k >= 0; k--) {
      const b = from[k][state];
      const { s } = states[b.state];
      const costs = Array.from({ length: MOST_HALVES + 1 }, (_, h) => costOf(k, s, h));
      out.unshift({ halves: b.h, side: SIDES[s], costs, path: profiles[k][s].path });
      state = b.state;
    }
    return { cost: cost + 2 * Math.abs(axis), out };
  };
  if (!spans.length) return [];
  return AXES.flatMap((axis) => [run(1, axis), run(-1, axis)]).reduce((a, b) => (b.cost < a.cost ? b : a)).out;
}
