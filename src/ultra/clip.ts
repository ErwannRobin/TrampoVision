import { commonFps } from '../video/frames';
import type { UltraResult } from './analyze';

/** Longest side of the pictures the ultra mode reads: on a larger one the athlete is no sharper, and every pass costs more. */
export const LONGEST_SIDE = 1920;
/** From this frame rate on, frames are skipped to come back near `READ_FPS`. */
const FAST_FPS = 100;
/** Half a turn of a fast twist takes about 0.12 s: 50 to 60 frames a second see it, more only cost time. */
const READ_FPS = 60;

/** Where to look for a frame that a frame rate measured too low would miss, in shares of its frame period. */
export const BETWEEN_FRAMES = [0.25, 0.5, 0.75];
/** Times of frames are rounded to the millisecond in some files, and two seeks may land on the same frame. */
const SAME_FRAME_S = 0.002;

/**
 * The frame rate, checked. It is first measured by playing the clip, and a computer that is busy skips frames: 25 a second is then read as
 * 12.5, half the frames are never looked at, and the turns cannot be followed. A seek skips nothing. `looks`: at a few moments, the time of the
 * frame shown and those of the frames found `BETWEEN_FRAMES` after it. One that comes before the next frame should gives the real rate; every
 * moment must show it, since a phone does not space its frames evenly.
 */
export function checkedFps(fps: number, looks: readonly { at: number; after: readonly number[] }[]): number {
  if (!looks.length) return fps;
  const gaps = looks.map(({ at, after }) =>
    Math.min(1 / fps, ...after.map((time) => time - at).filter((gap) => gap > SAME_FRAME_S)),
  );
  const real = commonFps(1 / Math.max(...gaps));
  return real > fps * 1.1 ? real : fps;
}

/** Every how many frames of the clip the ultra mode reads. */
export function ultraStride(fps: number): number {
  return Number.isFinite(fps) && fps >= FAST_FPS ? Math.max(1, Math.round(fps / READ_FPS)) : 1;
}

/** The size the frames are drawn at: the clip's own, or smaller for a very large picture. */
export function readingSize(width: number, height: number): { width: number; height: number } {
  const k = Math.min(1, LONGEST_SIDE / Math.max(width, height));
  return { width: Math.round(width * k), height: Math.round(height * k) };
}

/** The result in terms of the clip as it is shown: its own pixels, its own frame rate, and the times of the frames that were read. */
export function toClip(
  { track, routine }: UltraResult,
  clip: { width: number; height: number; sourceFps: number; stride: number; backend: string },
): UltraResult {
  const kx = clip.width / track.width;
  const ky = clip.height / track.height;
  return {
    routine,
    track: {
      ...track,
      width: clip.width,
      height: clip.height,
      fps: clip.sourceFps / clip.stride,
      sourceFps: clip.sourceFps,
      times: track.frames.map((_, i) => (i * clip.stride) / clip.sourceFps),
      frames:
        kx === 1 && ky === 1
          ? track.frames
          : track.frames.map((f) => f && f.map((p) => ({ ...p, x: p.x * kx, y: p.y * ky }))),
      backend: clip.backend,
    },
  };
}
