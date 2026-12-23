// Second pass: the pose in every frame of the athlete's path. Needs eval/ultra/<name>.scan.json, writes eval/ultra/<name>.read.json
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { followAthlete } from '../../src/ultra/track';
import { poseReader, type Reading } from '../../src/ultra/readPose';
import { review, withSecond } from '../../src/ultra/refine';
import { nodeModel, pack } from './node';
import { frames, probe } from './video';

const threads = Number(process.env.THREADS ?? 4);
const reader = poseReader(
  await nodeModel('rtmpose_m_halpe26.onnx', threads),
  await nodeModel('rtmpose_x_halpe26_384x288.onnx', threads),
);
for (const name of process.argv.slice(2)) {
  const out = `eval/ultra/${name}.read.json`;
  if (existsSync(out)) continue;
  const scan = JSON.parse(readFileSync(`eval/ultra/${name}.scan.json`, 'utf8'));
  const track = followAthlete(scan, scan.fps);
  const p = probe(scan.file);
  let readings: Reading[][] = [];
  const t0 = performance.now();
  let i = 0;
  for await (const f of frames(scan.file, p)) {
    const b = track.boxes[i];
    readings.push(b ? await reader.read(f, b, track.body, track.others[i]) : []);
    i++;
  }
  const t1 = performance.now();
  // Twice: the second time, the frames put right serve the ones next to them.
  const looks: number[] = [];
  for (let look = 0; look < 2; look++) {
    const { doubts } = review(readings, track, scan.fps);
    looks.push(doubts.length);
    const at = new Map(doubts.map((d) => [d.frame, d.guess]));
    const second = new Map<number, Reading[]>();
    i = 0;
    for await (const f of frames(scan.file, p)) {
      const guess = at.get(i);
      if (guess) second.set(i, await reader.again(f, guess, track.body, track.others[i]));
      i++;
    }
    readings = withSecond(readings, second);
  }
  writeFileSync(
    out,
    JSON.stringify({
      name,
      file: scan.file,
      fps: scan.fps,
      width: scan.width,
      height: scan.height,
      from: 0,
      track,
      close: true,
      readings: readings.map((l) => l.map(pack)),
    }),
  );
  console.log(
    name,
    readings.length,
    'frames',
    ((t1 - t0) / 1000).toFixed(0),
    's, looks',
    looks.join(' '),
    ((performance.now() - t1) / 1000).toFixed(0),
    's',
  );
}
