import { readFileSync } from 'node:fs';
import { evidenceOf } from '../../src/ultra/evidence';
const [name, a, b] = process.argv.slice(2);
const d = JSON.parse(readFileSync(`eval/ultra/${name}.read.json`, 'utf8'));
for (let i = +a; i < +b; i++) {
  const rs = d.readings[i - d.from];
  console.log(
    i,
    rs
      .map((r: any) => {
        const e = evidenceOf(r, d.track.body);
        const f = (v: number, w: number) => `${v.toFixed(2)}(${w.toFixed(1)})`;
        return `${r.score} tr ${((e.trunk * 180) / Math.PI).toFixed(0)}(${e.sure.toFixed(1)}) sh ${f(e.shoulders, e.shouldersW)} hp ${f(e.hips, e.hipsW)} fc ${f(e.face, e.faceW)} lg ${f(e.legs, e.legsW)} hip ${e.hip.toFixed(0)} kn ${e.knee.toFixed(0)}`;
      })
      .join(' || '),
  );
}
