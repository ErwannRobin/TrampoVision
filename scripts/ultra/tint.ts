import { readFileSync } from 'node:fs';
import { dressOf } from '../../src/ultra/refine';
const [name, a, b] = process.argv.slice(2);
const d = JSON.parse(readFileSync(`eval/ultra/${name}.read.json`, 'utf8'));
const s = dressOf(d.readings, d.track);
for (let i = +a; i < +b; i++)
  console.log(i, d.readings[i].map((r: any) => `${r.score} [${r.tint}] ${s(r).toFixed(1)}`).join(' | '));
