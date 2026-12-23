import { describe, expect, it } from 'vitest';
import { decodeRoutine } from './decode';
import { dressOf } from './refine';
import { J, JOINTS, type Reading } from './readPose';
import { sampleWindow, windowToFrame } from './frame';
import { swapSides } from './sides';
import { followAthlete, type AthleteTrack } from './track';
import type { Candidate, Scan } from './scan';

const FPS = 25;
const BODY = 200;
const T = 0.3 * BODY;

interface Skill {
  /** Somersaults, clockwise on screen > 0. */
  turns: number;
  halves: number;
  position: 'tuck' | 'pike' | 'straight';
}

/** What the camera sees of a jointed body: trunk at `theta` in the picture, chest facing `psi` around it, hips and knees bent. */
function bodyAt(cx: number, cy: number, theta: number, psi: number, hip: number, knee: number): Reading {
  const points = new Float32Array(3 * JOINTS);
  const put = (k: number, side: number, ahead: number, up: number) => {
    const u = (side * Math.cos(psi) + ahead * Math.sin(psi)) * T;
    const v = (up - 0.5) * T;
    points[3 * k] = cx + u * Math.cos(theta) + v * Math.sin(theta);
    points[3 * k + 1] = cy + u * Math.sin(theta) - v * Math.cos(theta);
    points[3 * k + 2] = 0.8;
  };
  put(J.pelvis, 0, 0, 0);
  put(J.neck, 0, 0, 1);
  put(J.nose, 0, 0.22, 1.35);
  put(J.lEar, 0.12, 0, 1.4);
  put(J.rEar, -0.12, 0, 1.4);
  const a = Math.PI - (hip * Math.PI) / 180;
  const b = a - (Math.PI - (knee * Math.PI) / 180);
  for (const [s, shoulder, elbow, wrist, h, k, ankle] of [
    [1, J.lShoulder, J.lElbow, J.lWrist, J.lHip, J.lKnee, J.lAnkle],
    [-1, J.rShoulder, J.rElbow, J.rWrist, J.rHip, J.rKnee, J.rAnkle],
  ]) {
    put(shoulder, 0.3 * s, 0, 1);
    put(elbow, 0.45 * s, 0.05, 0.6);
    put(wrist, 0.5 * s, 0.1, 0.2);
    put(h, 0.165 * s, 0, 0);
    put(k, 0.15 * s, 0.8 * Math.sin(a), -0.8 * Math.cos(a));
    put(ankle, 0.12 * s, 0.8 * Math.sin(a) + 0.8 * Math.sin(b), -0.8 * Math.cos(a) - 0.8 * Math.cos(b));
  }
  return { points, score: 0.75, angle: 0, tint: [180, 160, 80] };
}

function film(skills: Skill[], side: 1 | -1, way: 1 | -1) {
  const readings: Reading[][] = [];
  const track: AthleteTrack = { boxes: [], camera: [], body: BODY, cuts: [], others: [] };
  let theta = 0;
  let psi = (side * Math.PI) / 2;
  const n = 48;
  for (const s of skills) {
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const y = 600 - 4 * 400 * t * (1 - t);
      // Off the bed first, then turning.
      const go = Math.max(0, Math.min(1, (t - 0.08) / 0.84));
      const twist = Math.max(0, Math.min(1, (t - 0.15) / 0.7));
      const folded = s.position !== 'straight' && t > 0.2 && t < 0.75;
      readings.push([
        bodyAt(
          500,
          y,
          theta + go * s.turns * 2 * Math.PI,
          psi + way * twist * s.halves * Math.PI,
          folded ? 60 : 175,
          folded && s.position === 'tuck' ? 60 : 175,
        ),
      ]);
      track.boxes.push({ x: 500, y, w: 100, h: 200, score: 0.9 } as unknown as AthleteTrack['boxes'][number]);
      track.camera.push({ x: 0, y: 0 });
      track.others.push([]);
    }
    theta += s.turns * 2 * Math.PI;
    psi += way * s.halves * Math.PI;
  }
  readings.push([bodyAt(500, 600, theta, psi, 175, 175)]);
  track.boxes.push({ x: 500, y: 600, w: 100, h: 200, score: 0.9 } as unknown as AthleteTrack['boxes'][number]);
  track.camera.push({ x: 0, y: 0 });
  track.others.push([]);
  return { readings, track };
}

const said = (skills: { quarters: number; halves: number; position: string; direction: string | null }[]) =>
  skills.map((f) => `${f.direction} ${f.quarters / 4} ${f.halves} ${f.position}`);

const ROUTINE: Skill[] = [
  { turns: 3, halves: 1, position: 'pike' },
  { turns: 2, halves: 2, position: 'tuck' },
  { turns: 2, halves: 3, position: 'straight' },
  { turns: 2, halves: 4, position: 'pike' },
  { turns: 1, halves: 0, position: 'straight' },
];

describe('ultra mode', () => {
  it('reads a whole routine: somersaults, half twists, position and direction', () => {
    // The side of take-off changes with each odd count of half twists, so the way round on screen stays while the direction alternates.
    const { readings, track } = film(
      [ROUTINE[0], ROUTINE[1], { ...ROUTINE[2], turns: -2 }, ROUTINE[3], { ...ROUTINE[4], turns: 1 }],
      1,
      1,
    );
    const { flights, routine } = decodeRoutine(readings, track, FPS);
    expect(said(flights)).toEqual([
      'front 3 1 pike',
      'back 2 2 tuck',
      'front 2 3 straight',
      'front 2 4 pike',
      'front 1 0 straight',
    ]);
    expect(routine.flights).toHaveLength(5);
    expect(routine.flights[1].movement).toEqual({ direction: 'back', somersaults: 2, twists: 1, position: 'tuck' });
  });

  it('does not count a twist when the model takes left for right for a few frames', () => {
    const { readings, track } = film([ROUTINE[0], ROUTINE[1]], 1, 1);
    for (let i = 28; i < 33; i++) readings[i] = [swapSides(readings[i][0])];
    for (let i = 70; i < 75; i++) readings[i] = [swapSides(readings[i][0])];
    expect(said(decodeRoutine(readings, track, FPS).flights)).toEqual(['front 3 1 pike', 'back 2 2 tuck']);
  });

  it('goes on through frames with no reading', () => {
    const { readings, track } = film([ROUTINE[1], { ...ROUTINE[0], turns: -3 }], -1, -1);
    for (const i of [10, 11, 12, 30, 47, 48, 49, 60, 61, 80]) readings[i] = [];
    expect(said(decodeRoutine(readings, track, FPS).flights)).toEqual(['back 2 2 tuck', 'front 3 1 pike']);
  });

  it('takes a pike jump, the chest down over the legs and up again, for no somersault', () => {
    const { readings, track } = film([ROUTINE[4], { turns: 0, halves: 0, position: 'pike' }, ROUTINE[4]], 1, 1);
    for (let i = 48; i < 96; i++) {
      const t = (i - 48) / 48;
      const fold = Math.max(0, Math.sin(Math.PI * Math.max(0, Math.min(1, (t - 0.2) / 0.55))));
      const theta = 2 * Math.PI + 1.4 * fold;
      readings[i] = [bodyAt(500, 600 - 1600 * t * (1 - t), theta, Math.PI / 2, 175 - 120 * fold, 175)];
      // Not all of it is read: the frames after the bed are not.
      if (t < 0.25) readings[i] = [];
    }
    expect(said(decodeRoutine(readings, track, FPS).flights)).toEqual([
      'front 1 0 straight',
      'null 0 0 pike',
      'front 1 0 straight',
    ]);
  });

  it('stays on the athlete when a coach is better seen', () => {
    const candidates: Candidate[][] = [];
    const where: number[] = [];
    for (let i = 0; i <= 250; i++) {
      const t = (i % 50) / 50;
      const y = 600 - 4 * 450 * t * (1 - t);
      where.push(y);
      const coach = { x: 520, y: 450, w: 60, h: 130, score: 0.97, person: 1, motion: i % 7 ? 0 : 7 };
      const athlete = { x: 500, y, w: 80, h: 190, score: 0.5, person: 0.6, motion: 14 };
      // The athlete goes unseen as they pass the coach, on two flights out of three.
      const hidden = Math.abs(y - 450) < 60 && Math.floor(i / 50) % 3 !== 0;
      candidates.push(hidden ? [coach] : [coach, athlete]);
    }
    const shifts = candidates.map(() => ({ dx: 0, dy: 0, residual: 1 }));
    const { boxes } = followAthlete({ width: 1000, height: 800, candidates, shifts } as unknown as Scan, FPS);
    const off = boxes.map((b, i) => (b ? Math.abs(b.y - where[i]) : 0));
    // The path on the bed is rounder than this sharp bounce: half a body is as near as it gets there.
    expect(Math.max(...off.slice(10, 240))).toBeLessThan(95);
  });

  it('stays on one of the two athletes of a synchronised pair', () => {
    const candidates: Candidate[][] = [];
    for (let i = 0; i <= 250; i++) {
      const t = (i % 50) / 50;
      const y = 600 - 4 * 450 * t * (1 - t);
      // They are not quite together, and each one is lost for a while.
      const u = ((i + 3) % 50) / 50;
      const one = { x: 300, y, w: 80, h: 190, score: 0.8, person: 0.8, motion: 14 };
      const other = { ...one, x: 700, y: 600 - 4 * 450 * u * (1 - u) };
      candidates.push(i > 90 && i < 100 ? [other] : i > 190 && i < 205 ? [one] : [one, other]);
    }
    const shifts = candidates.map(() => ({ dx: 0, dy: 0, residual: 1 }));
    const { boxes } = followAthlete({ width: 1000, height: 800, candidates, shifts } as unknown as Scan, FPS);
    const xs = boxes.slice(5, 245).map((b) => b!.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(60);
  });

  it('counts no twist for someone who faces the camera all along', () => {
    const jump: Skill = { turns: 0, halves: 0, position: 'straight' };
    const { readings, track } = film([jump, { ...jump, halves: 1 }, jump], 1, 1);
    // The camera stands at the end of the trampoline: everybody is seen a quarter of a turn further round.
    let k = 0;
    const seen = readings.map(() => {
      const i = k++;
      const twist = i < 48 ? 0 : i > 96 ? 1 : Math.max(0, Math.min(1, ((i - 48) / 48 - 0.15) / 0.7));
      return [bodyAt(500, track.boxes[i]!.y, 0, twist * Math.PI, 175, 175)];
    });
    expect(decodeRoutine(seen, track, FPS).flights.map((f) => f.halves)).toEqual([0, 1, 0]);
  });

  it('knows the athlete by the colour worn', () => {
    const { readings, track } = film([ROUTINE[1], ROUTINE[0]], 1, 1);
    const strange = dressOf(readings, track);
    expect(strange({ ...readings[0][0], tint: [120, 105, 55] })).toBeLessThan(1.5);
    expect(strange({ ...readings[0][0], tint: [150, 150, 135] })).toBeGreaterThan(2.2);
  });

  it('turns the picture so that the window stands up', () => {
    const data = new Uint8ClampedArray(4 * 40 * 40);
    // A red dot on the right of the frame is at the top of the window that has its up on the right.
    for (let y = 18; y < 22; y++) for (let x = 31; x < 35; x++) data[4 * (y * 40 + x)] = 200;
    const win = { cx: 20, cy: 20, w: 40, h: 40, angle: Math.PI / 2 };
    const at = windowToFrame(win, 0.5, 0.175);
    expect(at.x).toBeCloseTo(33, 5);
    expect(at.y).toBeCloseTo(20, 5);
    const out = new Float32Array(3 * 40 * 40);
    sampleWindow({ data, width: 40, height: 40 }, win, 40, 40, out, 0, { mean: [0, 0, 0], std: [1, 1, 1] });
    expect(out[7 * 40 + 20]).toBeGreaterThan(100);
    expect(out[33 * 40 + 20]).toBe(0);
  });
});
