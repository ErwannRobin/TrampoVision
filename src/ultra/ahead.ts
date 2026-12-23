/**
 * What `load` gives for each index, in order, with the next one loaded while the caller works on the one before: when the models run on the
 * graphics card the page only waits, and that time is enough for the video to go to the next frame. One is loaded at a time.
 */
export async function* ahead<T>(indices: readonly number[], load: (index: number) => Promise<T>): AsyncGenerator<T> {
  let next: Promise<T> | null = null;
  const start = (index: number) => {
    const p = load(index);
    // Told when it is awaited; without this, a failure in the meantime would be reported as nobody's.
    p.catch(() => {});
    return p;
  };
  try {
    for (let k = 0; k < indices.length; k++) {
      const now: T = await (next ?? start(indices[k]));
      next = k + 1 < indices.length ? start(indices[k + 1]) : null;
      yield now;
    }
  } finally {
    // The caller stopped early: the video is left alone before anybody else uses it.
    await next?.catch(() => {});
  }
}
