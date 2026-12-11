import { describe, expect, it } from 'vitest';
import { clipName, formatScores, orientation, scoreCapture, speeds, type BenchCapture, type BenchPoint } from './score';

/** An upright body in a 100 × 200 px box at (100, 100) of a 1000 × 1000 frame: points spread down the box, left a bit left of right. */
function upright(score = 0.9): BenchPoint[] {
  const ys = [0.11, 0.13, 0.13, 0.15, 0.15, 0.17, 0.17, 0.2, 0.2, 0.24, 0.24, 0.28, 0.28];
  return ys.map((y, k) => [k === 0 ? 0.15 : k % 2 ? 0.17 : 0.13, y, score]);
}

const mirror = (p: BenchPoint[]): BenchPoint[] =>
  p.map((_, k) => {
    if (k === 0) return p[0];
    const other = k % 2 ? k + 1 : k - 1;
    return p[other];
  });

const shift = (p: BenchPoint[], dx: number): BenchPoint[] => p.map(([x, y, s]) => [x + dx, y, s]);

function capture(read: BenchPoint[], ref = upright()): BenchCapture {
  return {
    rateHz: 5,
    maxBoxes: 1,
    preferGpu: true,
    backends: { ref: { engine: 'Ref', delegate: 'GPU' }, m: { engine: 'M', delegate: 'GPU' } },
    clips: [
      {
        clip: 'portrait.mp4',
        width: 1000,
        height: 1000,
        frames: [
          {
            t: 0,
            detMs: 20,
            boxes: [{ x1: 100, y1: 100, x2: 200, y2: 300, score: 0.9 }],
            models: { ref: { ms: 70, people: [ref] }, m: { ms: 20, people: [read] } },
          },
        ],
      },
    ],
  };
}

describe('pose bench score', () => {
  it('finds the orientation of the reference body', () => {
    const body = upright();
    expect(orientation(body, 1000, 1000)).toBe('upright');
    const flipped = body.map(([x, y, s]): BenchPoint => [x, 1 - y, s]);
    expect(orientation(flipped, 1000, 1000)).toBe('inverted');
    const lying = body.map(([x, y, s]): BenchPoint => [y, x, s]);
    expect(orientation(lying, 1000, 1000)).toBe('sideways');
  });

  it('scores a model that agrees with the reference as perfect', () => {
    const s = scoreCapture(capture(upright()), { reference: 'ref' }).all.m;
    expect(s).toMatchObject({
      boxes: 1,
      points: 13,
      pck05: 1,
      pck10: 1,
      pck20: 1,
      meanError: 0,
      swapped: 0,
      missed: 0,
      msMedian: 20,
    });
  });

  it('measures distance as a share of the box size', () => {
    // The box is sqrt(100 × 200) ≈ 141 px; 0.01 of 1000 px is 10 px ≈ 7 % of it.
    const s = scoreCapture(capture(shift(upright(), 0.01)), { reference: 'ref' }).all.m;
    expect(s.pck05).toBe(0);
    expect(s.pck10).toBe(1);
    expect(s.meanError).toBeCloseTo(10 / Math.sqrt(20000), 5);
  });

  it('counts a body read left for right, and low scores as missed', () => {
    const body = upright();
    const wide: BenchPoint[] = body.map(([x, y, s], k) => [k === 0 ? x : k % 2 ? x + 0.03 : x - 0.03, y, s]);
    const s = scoreCapture(
      capture(
        mirror(wide).map(([x, y]) => [x, y, 0.1]),
        wide,
      ),
      { reference: 'ref' },
    ).all.m;
    expect(s.swapped).toBe(1);
    expect(s.missed).toBe(1);
  });

  it('skips boxes whose shoulders or hips the reference does not see, and splits by clip and orientation', () => {
    const unsure = upright();
    unsure[7] = [unsure[7][0], unsure[7][1], 0.2];
    expect(scoreCapture(capture(upright(), unsure), { reference: 'ref' }).all).toBeUndefined();
    const scores = scoreCapture(capture(upright()), { reference: 'ref' });
    expect(Object.keys(scores).sort()).toEqual(['all', 'clip:portrait', 'upright']);
    expect(formatScores(scores).split('\n')).toHaveLength(2 + 3);
  });

  it('gives the median speeds of every model and of the detector', () => {
    expect(speeds(capture(upright()))).toEqual({ models: { ref: 70, m: 20 }, detectorMs: 20 });
  });

  it('names a clip by its file', () => {
    expect(clipName('/node_modules/.pose-bench/3-dong-dong.mp4')).toBe('3-dong-dong');
    expect(clipName('168.mp4')).toBe('168');
  });
});
