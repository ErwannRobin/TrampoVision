import type { Movement } from '../skills/fig/elements';
import type { UltraRoutine, UltraSkill } from './routine';

/** The routine of the ultra mode in the file of a saved analysis: made from it, and read back with every field checked. */

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const share = (v: unknown): number => (isNumber(v) ? Math.min(1, Math.max(0, v)) : 0);

function movementOf(v: unknown): Movement | null {
  if (!isObject(v)) return null;
  const { direction, somersaults, twists, position } = v;
  if (direction !== null && direction !== 'front' && direction !== 'back') return null;
  if (position !== 'tuck' && position !== 'pike' && position !== 'straight') return null;
  if (!isNumber(somersaults) || !isNumber(twists) || somersaults < 0 || twists < 0) return null;
  return { direction, somersaults, twists, position };
}

function skillOf(v: unknown): UltraSkill | null {
  if (!isObject(v)) return null;
  const movement = movementOf(v.movement);
  if (!movement || !isNumber(v.fromS) || !isNumber(v.toS) || !(v.toS > v.fromS)) return null;
  const parts = isObject(v.parts) ? v.parts : {};
  return {
    fromS: v.fromS,
    toS: v.toS,
    movement,
    turns: isNumber(v.turns) ? v.turns : movement.somersaults,
    confidence: share(v.confidence),
    parts: {
      somersaults: share(parts.somersaults),
      twists: share(parts.twists),
      position: share(parts.position),
    },
    others: (Array.isArray(v.others) ? v.others : []).flatMap((o: unknown) => {
      const other = isObject(o) ? movementOf(o.movement) : null;
      return other ? [{ movement: other, confidence: share((o as { confidence?: unknown }).confidence) }] : [];
    }),
    // An angle that was not measured is null in the file.
    hip: isNumber(v.hip) ? v.hip : NaN,
    knee: isNumber(v.knee) ? v.knee : NaN,
    side: v.side === -1 ? -1 : 1,
  };
}

/**
 * The routine in a saved file, or undefined when there is none that can be read: the analysis then opens with what the skeleton alone
 * tells, as if it had been made without the ultra mode. One bad flight makes the whole routine unusable, since a set with a hole in it is worse.
 */
export function parseUltra(v: unknown): UltraRoutine | undefined {
  if (!isObject(v) || v.version !== 1 || !Array.isArray(v.flights)) return undefined;
  const flights = v.flights.map(skillOf);
  if (flights.some((f) => f === null)) return undefined;
  const trunk = Array.isArray(v.trunk) && v.trunk.every(isNumber) ? { trunk: v.trunk as number[] } : {};
  return { version: 1, flights: (flights as UltraSkill[]).sort((a, b) => a.fromS - b.fromS), ...trunk };
}

const DIGITS = 4;
/** The routine as it is saved: no more digits than it is worth. */
export function ultraToSave(routine: UltraRoutine): UltraRoutine {
  return JSON.parse(
    JSON.stringify(routine, (_key, v: unknown) => (isNumber(v) ? Number(v.toFixed(DIGITS)) : v)),
  ) as UltraRoutine;
}
