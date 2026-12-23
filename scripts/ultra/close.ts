// Adds the narrow looks at the folded body to an eval/ultra/<name>.read.json made before they existed, with the athlete's path as it is now
import { readFileSync, writeFileSync } from 'node:fs';
import { followAthlete } from '../../src/ultra/track';
import { poseReader } from '../../src/ultra/readPose';
import { nodeModel, pack } from './node';
import { frames, probe } from './video';

const threads = Number(process.env.THREADS ?? 2);
const reader = poseReader(
  await nodeModel('rtmpose_m_halpe26.onnx', threads),
  await nodeModel('rtmpose_x_halpe26_384x288.onnx', threads),
);
for (const name of process.argv.slice(2)) {
  const file = `eval/ultra/${name}.read.json`;
  const d = JSON.parse(readFileSync(file, 'utf8'));
  if (d.close) continue;
  const scan = JSON.parse(readFileSync(`eval/ultra/${name}.scan.json`, 'utf8'));
  d.track = followAthlete(scan, scan.fps);
  let i = 0;
  let n = 0;
  for await (const f of frames(d.file, probe(d.file))) {
    const at = d.track.boxes[i];
    if (at) {
      const more = await reader.close(f, at, d.track.body, d.track.others[i]);
      if (more.length) n++;
      d.readings[i].push(...more.map(pack));
    }
    i++;
  }
  writeFileSync(file, JSON.stringify({ ...d, close: true }));
  console.log(name, n, 'frames');
}
