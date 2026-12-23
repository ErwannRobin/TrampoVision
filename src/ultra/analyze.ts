import type { PoseTrack } from '../analysis/types';
import { toLandmarks, HALPE26 } from '../pose/onnx/keypointMaps';
import { decodeRoutine } from './decode';
import type { RgbaFrame } from './frame';
import type { RunModel } from './models';
import { poseReader, JOINTS, type Reading } from './readPose';
import { review, withSecond } from './refine';
import type { UltraRoutine } from './routine';
import { scanner } from './scan';
import { followAthlete } from './track';

export interface UltraModels {
  /** YOLOX-s, 640 × 640, batch 1. */
  detector: RunModel;
  /** RTMPose-m Halpe 26, 192 × 256, batch 8. */
  small: RunModel;
  /** RTMPose-x Halpe 26, 288 × 384, batch 2. */
  large: RunModel;
}

/** Gives the frames of the clip asked for, in increasing order, one at a time; the pixels are only read before the next one is asked. */
export type FrameSource = (indices: readonly number[]) => AsyncIterable<{ index: number; frame: RgbaFrame }>;

export type UltraStage = 'scan' | 'read' | 'again';

export interface UltraOptions {
  width: number;
  height: number;
  fps: number;
  /** Frames in the clip. */
  count: number;
  models: UltraModels;
  frames: FrameSource;
  onProgress?: (stage: UltraStage, done: number, total: number) => void;
}

export interface UltraResult {
  track: PoseTrack;
  routine: UltraRoutine;
}

/** How many times the doubtful frames are read again: the second time, the frames put right serve the ones next to them. */
const LOOKS = 2;

/**
 * The ultra mode, from the frames to the routine. It reads the clip several times: who jumps and where, then the pose with the picture turned
 * every way, then the doubtful frames again with what the sequence tells. Knows nothing of the browser: the app and the scripts run the same code.
 */
export async function analyzeUltra(o: UltraOptions): Promise<UltraResult> {
  const everything = Array.from({ length: o.count }, (_, i) => i);
  const scan = scanner(o.width, o.height, o.models.detector);
  for await (const { index, frame } of o.frames(everything)) {
    await scan.push(frame);
    o.onProgress?.('scan', index + 1, o.count);
  }
  const path = followAthlete(await scan.end(), o.fps);
  const reader = poseReader(o.models.small, o.models.large);
  const seen = everything.filter((i) => path.boxes[i]);
  let readings: Reading[][] = everything.map(() => []);
  let done = 0;
  for await (const { index, frame } of o.frames(seen)) {
    readings[index] = await reader.read(frame, path.boxes[index]!, path.body, path.others[index]);
    o.onProgress?.('read', ++done, seen.length);
  }
  for (let look = 0; look < LOOKS; look++) {
    const { doubts } = review(readings, path, o.fps);
    const guess = new Map(doubts.map((d) => [d.frame, d.guess]));
    const second = new Map<number, Reading[]>();
    done = 0;
    for await (const { index, frame } of o.frames(doubts.map((d) => d.frame))) {
      second.set(index, await reader.again(frame, guess.get(index)!, path.body, path.others[index]));
      o.onProgress?.('again', look * doubts.length + ++done, LOOKS * doubts.length);
    }
    readings = withSecond(readings, second);
  }
  const { routine: decoded, body, trunk } = decodeRoutine(readings, path, o.fps);
  const routine: UltraRoutine = { ...decoded, trunk: Array.from(trunk, (a) => Math.round((a * 180) / Math.PI)) };
  return {
    routine,
    track: {
      ultra: routine,
      width: o.width,
      height: o.height,
      fps: o.fps,
      sourceFps: o.fps,
      times: everything.map((i) => i / o.fps),
      frames: body.map(
        (p) =>
          p &&
          toLandmarks(
            Array.from({ length: JOINTS }, (_, k) => ({ x: p[3 * k], y: p[3 * k + 1], score: p[3 * k + 2] })),
            HALPE26,
          ),
      ),
      backend: 'Ultra: YOLOX-s + RTMPose-m (8 ways up) + RTMPose-x (flip test)',
    },
  };
}
