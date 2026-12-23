/** A loaded model: planes in, tensors out. onnxruntime-web in the app, onnxruntime-node in the scripts. */
export type RunModel = (
  data: Float32Array,
  dims: number[],
) => Promise<{ data: Float32Array; dims: readonly number[] }[]>;
