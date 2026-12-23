/** Pixels as the ultra mode reads them: plain RGBA buffers, so the same code runs in a browser, in a worker and in Node. */

export interface RgbaFrame {
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
}

/**
 * A turned window on a frame: `w` × `h` source pixels around (cx, cy). `angle` (radians) is the direction, in the frame, of the window's
 * own "up": 0 when the window is upright, π when what hangs upside down in the frame is upright in the window. Clockwise on screen.
 */
export interface Window {
  cx: number;
  cy: number;
  w: number;
  h: number;
  angle: number;
}

/** A point of the window, in shares of its size (0..1 from the top left), back to the frame's pixels. */
export function windowToFrame(win: Window, u: number, v: number): { x: number; y: number } {
  const c = Math.cos(win.angle);
  const s = Math.sin(win.angle);
  const dx = (u - 0.5) * win.w;
  const dy = (v - 0.5) * win.h;
  return { x: win.cx + dx * c - dy * s, y: win.cy + dx * s + dy * c };
}

export interface Planes {
  mean: readonly [number, number, number];
  std: readonly [number, number, number];
  /** Channel order of the planes: the frame is RGB. */
  bgr?: boolean;
  /** What lies outside the frame, 0..255. */
  pad?: number;
}

/**
 * Samples a window into three planes of `outW` × `outH` (a model's input), from `offset` on. Bilinear, and averaged over a small grid when
 * the window is shrunk, so a small athlete keeps their edges. `mirrored` flips the window left to right.
 */
export function sampleWindow(
  frame: RgbaFrame,
  win: Window,
  outW: number,
  outH: number,
  out: Float32Array,
  offset: number,
  planes: Planes,
  mirrored = false,
): void {
  const { data, width, height } = frame;
  const cos = Math.cos(win.angle);
  const sin = Math.sin(win.angle);
  const stepX = win.w / outW;
  const stepY = win.h / outH;
  const sub = Math.max(1, Math.min(4, Math.round(Math.max(stepX, stepY))));
  const plane = outW * outH;
  const pad = planes.pad ?? 0;
  const [m0, m1, m2] = planes.mean;
  const [s0, s1, s2] = planes.std;
  const maxX = width - 1;
  const maxY = height - 1;
  const n = sub * sub;
  for (let j = 0; j < outH; j++) {
    for (let i = 0; i < outW; i++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let sj = 0; sj < sub; sj++) {
        const dy = (j + (sj + 0.5) / sub) * stepY - win.h / 2;
        for (let si = 0; si < sub; si++) {
          const dx = (i + (si + 0.5) / sub) * stepX - win.w / 2;
          const x = win.cx + dx * cos - dy * sin - 0.5;
          const y = win.cy + dx * sin + dy * cos - 0.5;
          if (x < 0 || y < 0 || x >= maxX || y >= maxY) {
            r += pad;
            g += pad;
            b += pad;
            continue;
          }
          if (sub > 1) {
            // The grid averages already: the nearest pixel is enough, and several times faster.
            const o = 4 * (((y + 0.5) | 0) * width + ((x + 0.5) | 0));
            r += data[o];
            g += data[o + 1];
            b += data[o + 2];
            continue;
          }
          const x0 = x | 0;
          const y0 = y | 0;
          const fx = x - x0;
          const fy = y - y0;
          const a = 4 * (y0 * width + x0);
          const c = a + 4 * width;
          const w00 = (1 - fx) * (1 - fy);
          const w01 = fx * (1 - fy);
          const w10 = (1 - fx) * fy;
          const w11 = fx * fy;
          r += data[a] * w00 + data[a + 4] * w01 + data[c] * w10 + data[c + 4] * w11;
          g += data[a + 1] * w00 + data[a + 5] * w01 + data[c + 1] * w10 + data[c + 5] * w11;
          b += data[a + 2] * w00 + data[a + 6] * w01 + data[c + 2] * w10 + data[c + 6] * w11;
        }
      }
      const at = offset + j * outW + (mirrored ? outW - 1 - i : i);
      const p0 = planes.bgr ? b : r;
      const p2 = planes.bgr ? r : b;
      out[at] = (p0 / n - m0) / s0;
      out[plane + at] = (g / n - m1) / s1;
      out[2 * plane + at] = (p2 / n - m2) / s2;
    }
  }
}

/** A small grey copy of a frame (box average), 0..255. */
export function greyThumb(frame: RgbaFrame, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h);
  const { data, width, height } = frame;
  for (let j = 0; j < h; j++) {
    const y0 = Math.floor((j * height) / h);
    const y1 = Math.max(y0 + 1, Math.floor(((j + 1) * height) / h));
    for (let i = 0; i < w; i++) {
      const x0 = Math.floor((i * width) / w);
      const x1 = Math.max(x0 + 1, Math.floor(((i + 1) * width) / w));
      let sum = 0;
      let n = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const a = 4 * (y * width + x);
          sum += 0.299 * data[a] + 0.587 * data[a + 1] + 0.114 * data[a + 2];
          n++;
        }
      }
      out[j * w + i] = sum / n;
    }
  }
  return out;
}
