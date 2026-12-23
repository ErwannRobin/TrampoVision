// Third pass: prints the routine read from eval/ultra/<name>.read.json, with its difficulty and, for the Olympic finals, the official one
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { decodeRoutine } from '../../src/ultra/decode';
import { difficultyValue } from '../../src/skills/fig/difficulty';
const truth: Record<string, { D: number; T: number; name: string }> = existsSync('eval/ultra/finals.json')
  ? JSON.parse(readFileSync('eval/ultra/finals.json', 'utf8'))
  : {};
/** The rule the Paris 2024 scores follow: no bonus for backward skills or many twists, unlike the 2025-2028 code of the app. */
const rule2024 = (f: { quarters: number; halves: number; position: string }) => {
  const n = Math.floor(f.quarters / 4);
  const turns = [0, 0.5, 1, 1.6, 2.2][n] + 0.1 * (f.quarters % 4);
  const shape = f.position === 'tuck' ? 0 : n >= 2 ? 0.1 * n : n === 1 && !f.halves ? 0.1 : 0;
  return turns + 0.1 * f.halves + shape;
};
for (const name of process.argv.slice(2)) {
  const d = JSON.parse(readFileSync(`eval/ultra/${name}.read.json`, 'utf8'));
  const { flights, body, trunk, twist, swapped } = decodeRoutine(d.readings, d.track, d.fps);
  if (process.env.SHEET) {
    const deg = (v: number) => Math.round((v * 180) / Math.PI);
    writeFileSync(
      `eval/ultra/${name}.body.json`,
      JSON.stringify({
        ...d,
        readings: undefined,
        swapped,
        body: body.map((b) => b && Array.from(b)),
        trunk: Array.from(trunk, deg),
        twist: Array.from(twist, deg),
      }),
    );
  }
  console.log(name, truth[name]?.name ?? '', truth[name] ? `official D ${truth[name].D} T ${truth[name].T}` : '');
  let D = 0;
  let old = 0;
  for (const f of flights) {
    const v = difficultyValue({
      direction: f.direction,
      somersaults: f.quarters / 4,
      twists: f.halves / 2,
      position: f.position,
    });
    D += v;
    old += rule2024(f);
    console.log(
      `  ${String(f.from).padStart(4)}-${String(f.to).padEnd(4)} ${((f.to - f.from) / d.fps).toFixed(2)}s  turns ${f.turns} (+${f.turnMargin.toFixed(1)}) halves ${f.halves} (+${f.margin.toFixed(1)})  hip ${f.hip.toFixed(0)} knee ${f.knee.toFixed(0)}  => ${f.direction ?? '-'} ${f.quarters / 4} t${f.halves / 2} ${f.position} ${v}`,
    );
  }
  const T = flights.filter((f) => f.quarters >= 2).reduce((a, f) => a + (f.to - f.from) / d.fps, 0);
  const o = truth[name];
  console.log(
    `  = ${flights.filter((f) => f.quarters >= 2).length} skills, D ${old.toFixed(1)} by the 2024 rule${o ? ` (official ${o.D})` : ''}, ${D.toFixed(1)} by the 2025 one, ${T.toFixed(1)} s between contacts${o ? ` (official time of flight ${o.T})` : ''}`,
  );
}
