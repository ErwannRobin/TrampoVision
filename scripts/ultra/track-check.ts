// Prints the athlete's path of scanned clips: share seen, body size, bounces (lowest points)
import { readFileSync } from 'node:fs';
import { followAthlete } from '../../src/ultra/track';
for (const name of process.argv.slice(2)) {
  const scan = JSON.parse(readFileSync(`eval/ultra/${name}.scan.json`, 'utf8'));
  const t = followAthlete(scan, scan.fps);
  const on = t.boxes.flatMap((b, i) => (b ? [i] : []));
  const ys = t.boxes.map((b, i) => (b ? b.y - t.camera[i].y : NaN));
  const lows = on.filter((i) => ys.slice(Math.max(0, i - 8), i + 9).every((v) => !(v > ys[i])));
  const seen = on.filter((i) => t.boxes[i]!.seen).length;
  const g = lows.slice(1).map((v, k) => ((v - lows[k]) / scan.fps).toFixed(2));
  console.log(
    name,
    'body',
    t.body.toFixed(0),
    'frames',
    on[0],
    '-',
    on.at(-1),
    '/',
    t.boxes.length,
    'seen',
    (seen / on.length).toFixed(3),
    'cuts',
    t.cuts.join(','),
  );
  console.log('  lows', lows.join(' '), '\n  gaps', g.join(' '));
}
