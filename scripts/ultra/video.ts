import { spawn, execFileSync } from 'node:child_process';
import type { RgbaFrame } from '../../src/ultra/frame';

export interface Probe {
  width: number;
  height: number;
  fps: number;
}

export function probe(file: string): Probe {
  const out = execFileSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=width,height,avg_frame_rate',
      '-of',
      'json',
      file,
    ],
    { encoding: 'utf8' },
  );
  const s = JSON.parse(out).streams[0];
  const [a, b] = s.avg_frame_rate.split('/').map(Number);
  // ffmpeg turns a phone's rotated picture upright on its own; a test frame tells the size it gives.
  const one = execFileSync(
    'ffmpeg',
    ['-v', 'error', '-i', file, '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'ppm', '-'],
    {
      maxBuffer: 1 << 28,
    },
  );
  const [, w, h] = /^P6\s+(\d+)\s+(\d+)/.exec(one.subarray(0, 32).toString('latin1'))!;
  return { width: Number(w), height: Number(h), fps: a / b };
}

/** The frames of a video, in order, as RGBA. The buffer is new for each frame. */
export async function* frames(
  file: string,
  { width, height, fps }: Probe,
  from = 0,
  count = Infinity,
): AsyncGenerator<RgbaFrame> {
  const size = width * height * 4;
  const args = ['-v', 'error', ...(from ? ['-ss', String(from / fps)] : []), '-i', file];
  if (Number.isFinite(count)) args.push('-frames:v', String(count));
  const ff = spawn('ffmpeg', [...args, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-']);
  ff.stderr.pipe(process.stderr);
  let buf = new Uint8Array(size);
  let at = 0;
  for await (const chunk of ff.stdout as AsyncIterable<Buffer>) {
    let o = 0;
    while (o < chunk.length) {
      const n = Math.min(size - at, chunk.length - o);
      buf.set(chunk.subarray(o, o + n), at);
      at += n;
      o += n;
      if (at === size) {
        yield { data: buf, width, height };
        buf = new Uint8Array(size);
        at = 0;
      }
    }
  }
}
