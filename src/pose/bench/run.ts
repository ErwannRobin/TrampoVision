import { CORE_LANDMARKS } from '../landmarks';
import { createOnnxEstimator, type BoxPoseEstimator, type OnnxEngine } from '../onnx/OnnxPoseEstimator';
import { disposeVideo, loadVideo, seekTo } from '../../video/frames';
import type { BenchCapture, BenchClip, BenchFrame } from './score';

/**
 * The browser half of the pose benchmark (`scripts/pose-bench.ts` runs it in a headless Chrome): the clips are seeked at a fixed rate,
 * the reference model's person detector (YOLOX) finds the boxes once per frame, and every model reads those same boxes, so the pose
 * models are compared on the same people and the detector's misses count against none of them.
 */

export interface PoseBenchOptions {
  /** Frames read a second. Default 5. */
  rateHz?: number;
  /** People read per frame, best boxes first. Default 2 (the synchro clip has two athletes). */
  maxBoxes?: number;
  /** WebGPU when the browser has it (default true), else WebAssembly on the CPU. */
  preferGpu?: boolean;
  /** Stop each clip after this many seconds. */
  maxS?: number;
  /** Told every 10 s of a clip, to show life. */
  onProgress?: (clip: string, atS: number) => void;
}

const round = (v: number) => Math.round(v * 1e4) / 1e4;

/** `engines[0]` is the reference: its detector finds the boxes. */
export async function runPoseBench(
  clips: readonly string[],
  engines: readonly OnnxEngine[],
  options: PoseBenchOptions = {},
): Promise<BenchCapture> {
  const rateHz = options.rateHz ?? 5;
  const maxBoxes = options.maxBoxes ?? 2;
  const preferGpu = options.preferGpu ?? true;
  const estimators: [OnnxEngine, BoxPoseEstimator][] = [];
  try {
    for (const engine of engines)
      estimators.push([engine, await createOnnxEstimator(engine)({ model: 'full', numPoses: maxBoxes, preferGpu })]);
    const [, finder] = estimators[0];
    const result: BenchClip[] = [];
    for (const url of clips) {
      const video = await loadVideo(url);
      try {
        const frames: BenchFrame[] = [];
        const end = Math.min(video.duration - 0.05, options.maxS ?? Infinity);
        for (let k = 0; k / rateHz <= end; k++) {
          const t = k / rateHz;
          await seekTo(video, t);
          const t0 = performance.now();
          const boxes = (await finder.findPeople(video, maxBoxes)).slice(0, maxBoxes);
          const frame: BenchFrame = { t, detMs: performance.now() - t0, boxes, models: {} };
          if (boxes.length)
            for (const [engine, estimator] of estimators) {
              const start = performance.now();
              const people = await estimator.detectInBoxes(video, boxes);
              frame.models[engine] = {
                ms: (performance.now() - start) / boxes.length,
                people: people.map((p) =>
                  CORE_LANDMARKS.map((i) => {
                    const point = p.landmarks[i];
                    return [round(point.x), round(point.y), round(point.visibility)];
                  }),
                ),
              };
            }
          frames.push(frame);
          if (k % (10 * rateHz) === 0) options.onProgress?.(url, t);
        }
        result.push({ clip: url, width: video.videoWidth, height: video.videoHeight, frames });
      } finally {
        disposeVideo(video);
      }
    }
    return {
      rateHz,
      maxBoxes,
      preferGpu,
      backends: Object.fromEntries(
        estimators.map(([engine, e]) => [engine, { engine: e.backend.engine, delegate: e.backend.delegate }]),
      ),
      clips: result,
    };
  } finally {
    for (const [, e] of estimators) e.dispose();
  }
}
