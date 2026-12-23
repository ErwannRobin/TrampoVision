// First pass of the ultra mode on a clip, in Node: people and things seen (YOLOX), the camera's move, what moves. Writes eval/ultra/<name>.scan.json
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { frames, probe } from './video';
import { nameOf, nodeModel } from './node';
import { scanner } from '../../src/ultra/scan';

mkdirSync('eval/ultra', { recursive: true });
const files = process.argv.slice(2).filter((a) => a.endsWith('.mp4'));
const yolox = await nodeModel('yolox_s.onnx', 2);
const one = async (file: string) => {
  const out = `eval/ultra/${nameOf(file)}.scan.json`;
  if (existsSync(out)) return;
  const p = probe(file);
  const scan = scanner(p.width, p.height, yolox);
  for await (const f of frames(file, p)) await scan.push(f);
  writeFileSync(out, JSON.stringify({ file, fps: p.fps, ...(await scan.end()) }));
  console.log(out);
};
const jobs = [...files];
await Promise.all(
  [0, 1].map(async () => {
    for (let f = jobs.shift(); f; f = jobs.shift()) await one(f);
  }),
);
