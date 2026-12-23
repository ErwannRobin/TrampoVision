import type { Reading } from '../../src/ultra/readPose';
import { createRequire } from 'node:module';
import { basename } from 'node:path';
import type { RunModel } from '../../src/ultra/models';

const ort = createRequire(import.meta.url)('onnxruntime-node');
export async function nodeModel(file: string, threads = 4): Promise<RunModel> {
  const s = await ort.InferenceSession.create(`public/models/${file}`, { intraOpNumThreads: threads });
  return async (data, dims) => {
    const o = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', data, dims) });
    return s.outputNames.map((n: string) => ({ data: o[n].data as Float32Array, dims: o[n].dims as number[] }));
  };
}
export const nameOf = (file: string) => basename(file).replace(/\.[^.]+$/, '');

/** A reading as it is written to disk. */
export const pack = (r: Reading) => ({
  score: +r.score.toFixed(3),
  angle: +r.angle.toFixed(2),
  tint: r.tint?.map((v) => Math.round(v)),
  points: Array.from(r.points, (v, k) => +v.toFixed(k % 3 === 2 ? 2 : 1)),
});
