import { describe, expect, it } from 'vitest';
import { computeAnalysis } from '../analysis/computeAnalysis';
import { syntheticRoutine } from '../analysis/testTracks';
import { buildPoseSeries, parsePoseSeries, toSeriesJson } from '../analysis/timeSeries';
import type { PoseTrack } from '../analysis/types';
import { buildSession } from '../coaching/session';
import { mergeReadings, readSeries, writeSeries } from '../library/best';
import { analyzeSkills } from '../skills/analyzeSkills';
import { movementToElement, type Movement } from '../skills/fig/elements';
import { mannequinRoutine } from '../skills/testMannequin';
import { classifierOf } from './classifier';
import { checkedFps, readingSize, toClip, ultraStride } from './clip';
import { ahead } from './ahead';
import { secondsLeft, type Pace } from './estimate';
import { ultraSupport, type DeviceFacts } from './device';
import { parseUltra } from './series';
import { flight, routineOf } from './testRoutine';

const JUMP: Movement = { direction: null, somersaults: 0, twists: 0, position: 'straight' };
const FULL: Movement = { direction: 'back', somersaults: 1, twists: 1, position: 'straight' };
const TRIFFIS: Movement = { direction: 'front', somersaults: 3, twists: 0.5, position: 'pike' };

/** Three jumps filmed side on, and the contacts with the bed around them. */
const { track, truth } = syntheticRoutine({ jumps: [{ v0: 5 }, { v0: 6, turns: -1 }, { v0: 6, turns: 3 }], fps: 50 });
const contacts = [
  truth.takeoff[0] - 0.12,
  (truth.landing[0] + truth.takeoff[1]) / 2,
  (truth.landing[1] + truth.takeoff[2]) / 2,
  truth.landing[2] + 0.12,
];
const at = (k: number) => [contacts[k], contacts[k + 1]] as const;
const routine = routineOf(flight(...at(0), JUMP), flight(...at(1), FULL), flight(...at(2), TRIFFIS));
const ultraTrack: PoseTrack = { ...track, ultra: routine };
const skillsOf = (tr: PoseTrack) => {
  const result = computeAnalysis(tr);
  return { result, skills: analyzeSkills(result, { ultra: tr.ultra }) };
};

describe('the names of the ultra mode', () => {
  it('names each jump with the flight that contains its apex', () => {
    const { skills } = skillsOf(ultraTrack);
    expect(skills.classifier.id).toBe('ultra');
    expect(skills.jumps.map((j) => j.prediction.elementId)).toEqual([
      'none-0s-0t-straight',
      'back-1s-1t-straight',
      'front-3s-0.5t-pike',
    ]);
    const p = skills.jumps[2].prediction;
    expect(p.confidence).toBeCloseTo(0.81);
    expect(p.certainty).toBe('confident');
    expect(p.summary).toContain('Front triple somersault, ½ twist (pike)');
    expect(p.evidence.find((e) => e.key === 'ultra_somersaults')?.value).toBeCloseTo(2.94);
    expect(p.evidence.find((e) => e.key === 'ultra_half_twists')?.value).toBe(1);
    expect(p.evidence.find((e) => e.key === 'ultra_hip')?.value).toBe(75);
  });

  it('offers the other readings as alternatives, without the ones the table does not have', () => {
    const doubtful = flight(...at(1), FULL, {
      confidence: 0.4,
      others: [
        { movement: { ...FULL, twists: 1.5 }, confidence: 0.3 },
        { movement: { ...FULL, somersaults: 1.25 }, confidence: 0.2 },
        { movement: { ...FULL, twists: 0.5 }, confidence: 0.1 },
      ],
    });
    const { skills, result } = skillsOf({
      ...track,
      ultra: routineOf(routine.flights[0], doubtful, routine.flights[2]),
    });
    const p = skills.jumps[1].prediction;
    expect(p.certainty).toBe('probable');
    expect(p.candidates?.map((c) => [c.elementId, c.score])).toEqual([
      ['back-1s-1t-straight', 0.4],
      ['back-1s-1.5t-straight', 0.3],
      ['back-1s-0.5t-straight', 0.1],
    ]);
    const live = buildSession({ skills, result, twist: null }).jumps[1];
    expect(live.element?.id).toBe('back-1s-1t-straight');
    expect(live.pending).toBe(false);
    expect(live.alternatives.map((a) => a.elementId)).toEqual(['back-1s-1.5t-straight', 'back-1s-0.5t-straight']);
  });

  it('leaves a movement outside the table, and a jump outside the routine, to the default classifier', () => {
    const threeQuarters = flight(...at(1), { ...FULL, somersaults: 0.75, twists: 0 });
    const { skills } = skillsOf({ ...track, ultra: routineOf(routine.flights[0], threeQuarters) });
    expect(skills.jumps.map((j) => j.prediction.classifier.id)).toEqual(['ultra', 'temporal', 'temporal']);
  });

  it('is not there for a track of another engine, or when no flight was read', () => {
    expect(classifierOf(track)).toBeUndefined();
    expect(classifierOf({ ...track, ultra: routineOf() })).toBeUndefined();
  });

  it('has the hardest skills of the sport in the table', () => {
    expect(movementToElement({ direction: 'back', somersaults: 3, twists: 3, position: 'tuck' })).not.toBeNull();
    expect(movementToElement({ direction: 'back', somersaults: 2, twists: 4, position: 'straight' })).not.toBeNull();
    expect(movementToElement({ direction: 'back', somersaults: 3, twists: 3.5, position: 'tuck' })).toBeNull();
  });
});

describe('the jumps of an ultra track', () => {
  it('are its flights, even where the athlete was lost at the top or at the landing', () => {
    const lost = (i: number) => {
      const s = track.times[i];
      // The middle of the second flight, and the second contact with the end and the start of the flights around it.
      return Math.abs(s - truth.apex[1]) < 0.35 || Math.abs(s - contacts[2]) < 0.3;
    };
    const holes = track.frames.map((f, i) => (lost(i) ? null : f));
    const { result } = skillsOf({ ...ultraTrack, frames: holes });
    expect(result.jumps.cycles).toHaveLength(3);
    result.jumps.cycles.forEach((c, k) => {
      expect(c.complete).toBe(true);
      expect(Math.abs(c.apexTimeS - truth.apex[k])).toBeLessThan(0.2);
      expect(c.takeoffTimeS!).toBeGreaterThanOrEqual(contacts[k]);
      expect(c.landingTimeS!).toBeLessThanOrEqual(contacts[k + 1]);
      expect(Number.isFinite(c.apexHeightM)).toBe(true);
    });
  });

  it('are timed like the jumps of any other track when the pose is good', () => {
    const plain = computeAnalysis(track).jumps.cycles;
    const ultra = computeAnalysis(ultraTrack).jumps.cycles;
    expect(ultra).toHaveLength(plain.length);
    ultra.forEach((c, k) => {
      expect(c.takeoffTimeS!).toBeCloseTo(plain[k].takeoffTimeS!, 1);
      expect(c.apexTimeS).toBeCloseTo(plain[k].apexTimeS, 1);
      expect(c.landingTimeS!).toBeCloseTo(plain[k].landingTimeS!, 1);
    });
  });

  it('are not split by a wrong reading in mid-air, which the height curve alone takes for two jumps', () => {
    const middle = truth.apex[2];
    const dropped = track.frames.map((f, i) =>
      f && Math.abs(track.times[i] - middle) < 0.2 ? f.map((p) => ({ ...p, y: p.y + 180 })) : f,
    );
    const cycles = computeAnalysis({ ...ultraTrack, frames: dropped }).jumps.cycles;
    expect(cycles).toHaveLength(3);
    expect(cycles[2].flightTimeS!).toBeGreaterThan(0.8 * truth.flight[2]);
  });

  it('keep the jumps outside the routine', () => {
    const { result } = skillsOf({ ...track, ultra: routineOf(routine.flights[1]) });
    expect(result.jumps.cycles.map((c) => c.index)).toEqual([0, 1, 2]);
  });
});

describe('the ultra routine in a saved analysis', () => {
  const info = { fileName: 'clip.mp4', stride: 1, minVisibility: 0.4, calibration: null };
  const save = (tr: PoseTrack) => toSeriesJson(buildPoseSeries(computeAnalysis(tr), tr, info));

  it('comes back with the file, and the jumps have the same names', () => {
    const parsed = parsePoseSeries(save(ultraTrack));
    expect(parsed.track.ultra?.flights.map((f) => f.movement)).toEqual(routine.flights.map((f) => f.movement));
    expect(parsed.track.ultra?.flights[1].fromS).toBeCloseTo(contacts[1], 3);
    const names = (tr: PoseTrack) => skillsOf(tr).skills.jumps.map((j) => j.prediction.label);
    expect(names(parsed.track)).toEqual(names(ultraTrack));
  });

  it('is absent from the file of any other analysis', () => {
    expect(JSON.parse(save(track))).not.toHaveProperty('ultra');
    expect(parsePoseSeries(save(track)).track).not.toHaveProperty('ultra');
  });

  it('keeps an angle that was not measured as not measured', () => {
    const blind = routineOf(flight(...at(0), JUMP, { hip: NaN }));
    expect(parsePoseSeries(save({ ...track, ultra: blind })).track.ultra?.flights[0].hip).toBeNaN();
  });

  it('is left out when it cannot be read, and the rest of the file still opens', () => {
    const file = JSON.parse(save(ultraTrack));
    for (const bad of [
      { version: 2, flights: [] },
      { version: 1, flights: 'none' },
      { version: 1, flights: [{ ...file.ultra.flights[0], movement: { ...FULL, position: 'sideways' } }] },
      { version: 1, flights: [{ ...file.ultra.flights[0], toS: -1 }] },
      null,
    ]) {
      expect(parseUltra(bad)).toBeUndefined();
      const { track: opened } = parsePoseSeries(JSON.stringify({ ...file, ultra: bad }));
      expect(opened.ultra).toBeUndefined();
      expect(opened.frames).toHaveLength(track.frames.length);
    }
  });

  it('stays with the reading the library keeps, or stitches from two', () => {
    const { track: set } = mannequinRoutine({
      jumps: Array.from({ length: 6 }, () => ({ v0: 5, shape: 'straight' as const })),
      facing: 1,
    });
    const n = set.frames.length;
    const half = (keep: (i: number) => boolean, ultra?: PoseTrack['ultra']) =>
      readSeries(save({ ...set, frames: set.frames.map((f, i) => (keep(i) ? f : null)), ...(ultra ? { ultra } : {}) }));
    const some = routineOf(flight(1, 2, JUMP));
    const merged = mergeReadings(
      half((i) => i < 0.6 * n),
      half((i) => i > 0.4 * n, some),
    );
    expect(merged).not.toBeNull();
    expect(parsePoseSeries(writeSeries(merged!)).track.ultra?.flights).toHaveLength(1);
  });
});

describe('the frames the ultra mode reads', () => {
  it('are all of them up to 100 a second, then about 50 to 60', () => {
    expect([24, 25, 30, 50, 60, 90].map(ultraStride)).toEqual([1, 1, 1, 1, 1, 1]);
    for (const fps of [100, 119.88, 120, 240]) {
      expect(fps / ultraStride(fps)).toBeGreaterThanOrEqual(49);
      expect(fps / ultraStride(fps)).toBeLessThanOrEqual(61);
    }
  });

  it('are drawn no larger than 1920 pixels', () => {
    expect(readingSize(1280, 720)).toEqual({ width: 1280, height: 720 });
    expect(readingSize(3840, 2160)).toEqual({ width: 1920, height: 1080 });
    expect(readingSize(2160, 3840)).toEqual({ width: 1080, height: 1920 });
  });

  it('come back in the pixels and the times of the clip', () => {
    const point = { x: 100, y: 50, visibility: 0.9 };
    const read = { width: 1920, height: 1080, fps: 60, sourceFps: 60, times: [0, 1 / 60], backend: 'x' };
    const { track: out } = toClip(
      { routine, track: { ...read, frames: [[point], null] } },
      { width: 3840, height: 2160, sourceFps: 240, stride: 4, backend: 'Ultra' },
    );
    expect(out).toMatchObject({ width: 3840, height: 2160, fps: 60, sourceFps: 240, backend: 'Ultra' });
    expect(out.times[1]).toBeCloseTo(4 / 240);
    expect(out.frames).toEqual([[{ x: 200, y: 100, visibility: 0.9 }], null]);
  });
});

describe('the numbers of an ultra track', () => {
  /** What the decoder follows: the trunk turns from one contact to the next, by whole degrees, and starts again at each flight. */
  const trunk = Array.from(track.times, (s) => {
    const k = contacts.findIndex((c, i) => s >= c && s < (contacts[i + 1] ?? -1));
    if (k < 0) return 0;
    return Math.round(360 * [0, -1, 3][k] * ((s - contacts[k]) / (contacts[k + 1] - contacts[k])));
  });
  const counted = routineOf(
    flight(...at(0), JUMP, { turns: 0 }),
    flight(...at(1), FULL, { turns: -1 }),
    flight(...at(2), TRIFFIS, { turns: 3 }),
  );

  it('are those of the named skill, even when the skeleton was read the wrong way round', () => {
    // The hips and the shoulders trade places for a third of the triple somersault, and the app's own tracker is left with a doubt.
    const wrong = track.frames.map((f, i) => {
      const s = track.times[i];
      if (!f || s < truth.apex[2] - 0.3 || s > truth.apex[2] + 0.1) return f;
      const cy = (f[23].y + f[24].y) / 2;
      const cx = (f[23].x + f[24].x) / 2;
      return f.map((p) => ({ ...p, x: 2 * cx - p.x, y: 2 * cy - p.y }));
    });
    const { result, skills } = skillsOf({ ...track, frames: wrong, ultra: { ...counted, trunk } });
    expect(result.jumps.cycles.map((c) => c.turns)).toEqual([0, -1, 3]);
    expect(result.jumps.cycles.map((c) => c.completedRotations)).toEqual([0, -1, 3]);
    // The running count goes on to the full number, and holds it until the next takeoff.
    const { landing } = result.jumps.cycles[2];
    expect(result.jumps.turnsSinceTakeoff[landing! - 1]).toBeGreaterThan(2.5);
    expect(result.jumps.turnsSinceTakeoff[landing! + 1]).toBe(3);
    expect(skills.jumps[2].features.rotation).toMatchObject({ turns: 3, totalDeg: 1080, direction: 'clockwise' });
    expect(skills.jumps[2].features.position.label).toBe('pike');
    expect(skills.jumps[2]?.input?.twist?.estimate?.halfTwists).toBe(1);
    expect(result.meta.orientationFlippedFrames).toBe(0);
  });

  it('do not offer an easier position than the one that was named', () => {
    const { result, skills } = skillsOf({ ...track, ultra: { ...counted, trunk } });
    expect(buildSession({ skills, result, twist: null }).jumps[2]?.easier).toBeNull();
  });

  it('come from the skeleton when the trunk is missing or is not that of these frames', () => {
    const plain = computeAnalysis({ ...track, ultra: counted }).orientation;
    const short = computeAnalysis({ ...track, ultra: { ...counted, trunk: trunk.slice(5) } }).orientation;
    expect(Array.from(short)).toEqual(Array.from(plain));
  });

  it('are saved with the trunk, and a broken one is left out', () => {
    expect(parseUltra(JSON.parse(JSON.stringify({ ...counted, trunk })))?.trunk).toEqual(trunk);
    expect(parseUltra({ ...counted, trunk: [1, null, 3] })).not.toHaveProperty('trunk');
  });
});

describe('the time left', () => {
  // A computer without a graphics card; 100 frames.
  const pace: Pace = { detector: 1800, small: 2000, large: 3200, frame: 200 };

  it('is that of the three steps, from the speed of the models alone at first', () => {
    const left = secondsLeft({ stage: 'scan', done: 0, total: 100, elapsedMs: 0 }, 100, pace);
    // 2 s a frame for the scan, then 1.4 frames read for each one, 7.64 s each.
    expect(left).toBeCloseTo(200 + 140 * 7.64, 0);
  });

  it('follows the real speed of a step once it is known, and ends at nothing', () => {
    const start = secondsLeft({ stage: 'read', done: 0, total: 900, elapsedMs: 0 }, 1000, pace);
    // Three quick frames, of the athlete on the bed, do not halve it.
    const early = secondsLeft({ stage: 'read', done: 3, total: 900, elapsedMs: 3 * 2500 }, 1000, pace);
    expect(early).toBeGreaterThan(0.8 * start);
    const half = secondsLeft({ stage: 'read', done: 450, total: 900, elapsedMs: 450 * 5000 }, 1000, pace);
    expect(half / (950 * 5)).toBeCloseTo(1, 1);
    expect(secondsLeft({ stage: 'again', done: 40, total: 40, elapsedMs: 9e5 }, 100, pace, 5000)).toBe(0);
  });
});

describe('the frames, one ahead', () => {
  const later = () => new Promise((r) => setTimeout(r, 1));

  it('come in order, each asked for while the one before is worked on, never two at a time', async () => {
    const log: string[] = [];
    let loading = 0;
    const load = async (i: number) => {
      expect(++loading).toBe(1);
      log.push(`load ${i}`);
      await later();
      loading--;
      return i;
    };
    for await (const i of ahead([3, 5, 9], load)) log.push(`use ${i}`);
    expect(log).toEqual(['load 3', 'load 5', 'use 3', 'load 9', 'use 5', 'use 9']);
  });

  it('are no longer asked for when the caller stops, and a failure reaches the caller', async () => {
    let busy = false;
    const load = async (i: number) => {
      busy = true;
      await later();
      busy = false;
      if (i === 2) throw new Error('no frame');
      return i;
    };
    for await (const i of ahead([0, 1, 5], load)) if (i === 0) break;
    expect(busy).toBe(false);
    const seen: number[] = [];
    await expect(
      (async () => {
        for await (const i of ahead([0, 1, 2, 3], load)) seen.push(i);
      })(),
    ).rejects.toThrow('no frame');
    expect(seen).toEqual([0, 1]);
  });
});

describe('the frame rate', () => {
  it('is put right when the clip was played with frames skipped', () => {
    // 25 frames a second measured as 12.5: a frame shows up in the middle of what should be one frame.
    const look = (at: number) => ({ at, after: [at, at + 0.04, at + 0.04] });
    expect(checkedFps(12.5, [look(1.48), look(2.8)])).toBe(25);
    // Two frames in three lost, times rounded to the millisecond.
    expect(
      checkedFps(20, [
        { at: 1, after: [1, 1.017, 1.033] },
        { at: 2, after: [2, 2.017, 2.033] },
      ]),
    ).toBeCloseTo(60, 0);
  });

  it('is kept when nothing is between two frames, at one uneven moment, or when the browser does not tell', () => {
    const still = (at: number) => ({ at, after: [at, at, at] });
    expect(checkedFps(25, [still(1), still(2)])).toBe(25);
    expect(checkedFps(29.97, [still(1), { at: 2, after: [2, 2.012, 2.012] }])).toBe(29.97);
    expect(checkedFps(30, [])).toBe(30);
  });
});

describe('the devices the ultra mode runs on', () => {
  const pc: DeviceFacts = {
    coarsePointer: false,
    screenSide: 1080,
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/150.0 Safari/537.36',
    touchPoints: 0,
    webgpu: true,
  };

  it('are computers, slowly without a graphics card; a laptop with a touch screen is one', () => {
    expect(ultraSupport(pc)).toBe('ready');
    expect(ultraSupport({ ...pc, touchPoints: 10 })).toBe('ready');
    expect(ultraSupport({ ...pc, webgpu: false })).toBe('slow');
  });

  it('are not phones or tablets, even the ones that say they are a Mac', () => {
    expect(ultraSupport({ ...pc, coarsePointer: true })).toBe('phone');
    expect(ultraSupport({ ...pc, screenSide: 390 })).toBe('phone');
    expect(ultraSupport({ ...pc, userAgent: 'Mozilla/5.0 (Linux; Android 16; Pixel 10) Mobile Safari' })).toBe('phone');
    expect(
      ultraSupport({ ...pc, userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari', touchPoints: 5 }),
    ).toBe('phone');
  });
});
