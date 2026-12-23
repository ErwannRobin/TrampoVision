import type * as Ort from 'onnxruntime-web';
import { t } from '../i18n/core';
import { createSession, fetchModel, loadOrt } from '../pose/onnx/runtime';
import { disposeVideo, frameSeekTime, loadVideo, seekTo } from '../video/frames';
import { analyzeUltra, type FrameSource, type UltraResult, type UltraStage } from './analyze';
import { ahead } from './ahead';
import { BETWEEN_FRAMES, checkedFps, readingSize, toClip, ultraStride } from './clip';
import { secondsLeft } from './estimate';
import type { RunModel } from './models';

/** The ultra mode in the browser: the models on ONNX Runtime Web, the frames from a hidden video. The analysis itself is `analyze.ts`. */

/** The three models and the shape each one is given (it is warmed up with it, so WebGPU builds its programs before the first frame). */
const MODELS = {
  detector: { file: 'yolox_s.onnx', dims: [1, 3, 640, 640] },
  small: { file: 'rtmpose_m_halpe26.onnx', dims: [8, 3, 256, 192] },
  large: { file: 'rtmpose_x_halpe26_384x288.onnx', dims: [2, 3, 384, 288] },
} as const;

export interface RunUltraOptions {
  /** Frame rate of the clip, as measured by playing it. It is checked: the one that was used is in the track (`sourceFps`). */
  fps: number;
  preferGpu: boolean;
  signal?: AbortSignal;
  /** `leftS`: about how long until the end of the whole analysis, seconds. */
  onProgress?: (stage: UltraStage, done: number, total: number, leftS: number) => void;
  /** Share of the models received, 0..1; undefined while it is not known (the models are being built). */
  onLoad?: (progress: number | undefined) => void;
  onBackend?: (description: string) => void;
}

/**
 * Lets the page draw and answer a click. A message is used because a timer is slowed down to one a second in a tab that is not in
 * front, and this analysis is the kind one leaves running.
 */
const breathe = () =>
  new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });

const stopIfAsked = (signal?: AbortSignal) => {
  if (signal?.aborted) throw new DOMException('Analysis cancelled', 'AbortError');
};

/** Downloads the models side by side; `onLoad` gets the share of all their bytes. */
async function download(files: readonly string[], onLoad: RunUltraOptions['onLoad']): Promise<void> {
  const parts = new Map<string, { loaded: number; total: number }>();
  let failed = false;
  const report = () => {
    if (failed) return;
    const all = [...parts.values()];
    const loaded = all.reduce((s, p) => s + p.loaded, 0);
    const total = all.reduce((s, p) => s + p.total, 0);
    const known = all.length === files.length && all.every((p) => p.total > 0);
    onLoad?.(known && loaded < total ? loaded / total : undefined);
  };
  try {
    await Promise.all(
      files.map((file) =>
        fetchModel(file, (loaded, total) => {
          parts.set(file, { loaded, total });
          report();
        }),
      ),
    );
  } catch (err) {
    failed = true;
    throw err;
  }
  onLoad?.(undefined);
}

interface Loaded {
  run: RunModel;
  /** How long a run takes, ms. */
  ms: () => number;
  provider: 'webgpu' | 'wasm';
  release: () => Promise<void>;
}

async function loadModel(
  ort: typeof Ort,
  { file, dims }: { file: string; dims: readonly number[] },
  preferGpu: boolean,
  signal?: AbortSignal,
): Promise<Loaded> {
  const read = async (session: Ort.InferenceSession, data: Float32Array, shape: readonly number[]) => {
    const input = new ort.Tensor('float32', data, shape);
    const outputs = await session.run({ [session.inputNames[0]]: input });
    const out: { data: Float32Array; dims: readonly number[] }[] = [];
    for (const name of session.outputNames) {
      const tensor = outputs[name];
      // `getData` brings a tensor back from the GPU, whose memory is then freed at once: there are thousands of runs.
      out.push({ data: (await tensor.getData()) as Float32Array, dims: tensor.dims });
      tensor.dispose();
    }
    input.dispose();
    return out;
  };
  const size = dims.reduce((a, b) => a * b, 1);
  let ms = 0;
  const { session, provider } = await createSession(ort, file, preferGpu, async (s) => {
    await read(s, new Float32Array(size), dims);
    // The first run builds the programs: the second one tells the speed, for the estimate of the time left.
    const from = performance.now();
    await read(s, new Float32Array(size), dims);
    ms = performance.now() - from;
  });
  return {
    provider,
    ms: () => ms,
    release: () => session.release(),
    run: async (data, shape) => {
      // On WebAssembly a run holds the page's thread for seconds: a cancel is seen between two of them.
      await breathe();
      stopIfAsked(signal);
      const from = performance.now();
      const out = await read(session, data, shape);
      ms += 0.1 * (performance.now() - from - ms);
      return out;
    },
  };
}

/** How long a seek may take to show its frame. */
const SHOWN_MS = 3000;

/** The time of the frame the video shows once it is sent to `time`; null when the browser does not tell. */
async function frameTimeAt(video: HTMLVideoElement, time: number): Promise<number | null> {
  let timer = 0;
  let asked = 0;
  const shown = new Promise<number | null>((resolve) => {
    timer = window.setTimeout(() => resolve(null), SHOWN_MS);
    asked = video.requestVideoFrameCallback((_now, meta) => resolve(meta.mediaTime));
  });
  await seekTo(video, time);
  const seen = await shown;
  clearTimeout(timer);
  video.cancelVideoFrameCallback(asked);
  return seen;
}

/** The frame rate of the clip, checked with a few seeks (see `checkedFps`). Where the browser cannot tell, the one given. */
async function realFps(video: HTMLVideoElement, fps: number): Promise<number> {
  if (!('requestVideoFrameCallback' in video)) return fps;
  const looks: { at: number; after: number[] }[] = [];
  for (const share of [0.35, 0.65]) {
    const at = await frameTimeAt(video, video.duration * share);
    if (at === null) continue;
    const after: number[] = [];
    for (const part of BETWEEN_FRAMES) {
      // A hair late rather than early: a seek to the very edge of a frame may show the one before.
      const time = Math.min(at + part / fps + 5e-4, video.duration - 1e-3);
      const seen = await frameTimeAt(video, time);
      if (seen !== null) after.push(seen);
    }
    looks.push({ at, after });
  }
  return checkedFps(fps, looks);
}

/** The frames of the video at `size`, in the order asked, one in `stride`. */
function frameSource(
  video: HTMLVideoElement,
  size: { width: number; height: number },
  fps: number,
  stride: number,
  signal?: AbortSignal,
  onFrame?: (ms: number) => void,
): FrameSource {
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('No 2D canvas');
  return (indices) =>
    ahead(indices, async (index) => {
      await breathe();
      stopIfAsked(signal);
      const from = performance.now();
      await seekTo(video, Math.min(frameSeekTime(index * stride, fps), video.duration - 1e-3));
      ctx.drawImage(video, 0, 0, size.width, size.height);
      const { data } = ctx.getImageData(0, 0, size.width, size.height);
      onFrame?.(performance.now() - from);
      return { index, frame: { data, width: size.width, height: size.height } };
    });
}

/** Reads a clip with the ultra mode. Rejects with an AbortError when `signal` is aborted, like `extractPoseTracks`. */
export async function runUltra(url: string, options: RunUltraOptions): Promise<UltraResult> {
  const { preferGpu, signal } = options;
  const specs = [MODELS.detector, MODELS.small, MODELS.large];
  const loaded: Loaded[] = [];
  let video: HTMLVideoElement | null = null;
  try {
    // ONNX Runtime takes several threads for WebAssembly by itself when the page is cross-origin isolated, and one otherwise.
    const [ort] = await Promise.all([
      loadOrt(),
      download(
        specs.map((s) => s.file),
        options.onLoad,
      ),
    ]);
    for (const spec of specs) {
      stopIfAsked(signal);
      loaded.push(await loadModel(ort, spec, preferGpu, signal));
    }
    const [detector, small, large] = loaded;
    const gpu = loaded.filter((m) => m.provider === 'webgpu').length;
    const where = gpu === loaded.length ? 'GPU' : gpu ? 'GPU + CPU' : 'CPU';
    options.onBackend?.(`Ultra (YOLOX-s, RTMPose-m, RTMPose-x) · ${where}`);

    video = await loadVideo(url);
    const { videoWidth: width, videoHeight: height, duration } = video;
    if (!width || !height || !Number.isFinite(duration)) throw new Error(t('err.dimensions'));
    const fps = await realFps(video, options.fps);
    stopIfAsked(signal);
    const stride = ultraStride(fps);
    const size = readingSize(width, height);
    const count = Math.max(1, Math.floor((duration * fps) / stride));
    let frameMs = 0;
    let step: UltraStage | null = null;
    let began = performance.now();
    let readMs: number | null = null;
    const onProgress = (stage: UltraStage, done: number, total: number) => {
      const now = performance.now();
      // A step is first heard of when its first frame is done: the one before ended a frame ago, near enough.
      if (stage !== step) {
        step = stage;
        began = now;
      }
      const elapsedMs = now - began;
      if (stage === 'read' && done > 1) readMs = elapsedMs / (done - 1);
      const pace = { detector: detector.ms(), small: small.ms(), large: large.ms(), frame: frameMs };
      const left = secondsLeft({ stage, done: done - 1, total: total - 1, elapsedMs }, count, pace, readMs);
      options.onProgress?.(stage, done, total, left);
    };
    const result = await analyzeUltra({
      ...size,
      fps: fps / stride,
      count,
      models: { detector: detector.run, small: small.run, large: large.run },
      frames: frameSource(video, size, fps, stride, signal, (ms) => {
        frameMs += (frameMs ? 0.1 : 1) * (ms - frameMs);
      }),
      onProgress,
    });
    stopIfAsked(signal);
    return toClip(result, {
      width,
      height,
      sourceFps: fps,
      stride,
      backend: `Ultra: YOLOX-s + RTMPose-m + RTMPose-x (${where})`,
    });
  } finally {
    if (video) disposeVideo(video);
    await Promise.all(loaded.map((m) => m.release().catch(() => {})));
  }
}
