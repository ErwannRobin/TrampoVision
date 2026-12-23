import type { Movement } from '../skills/fig/elements';
import type { UltraRoutine, UltraSkill } from './routine';

/** Test helper: a routine of the ultra mode from the times of the contacts with the bed and the movement of each flight. */

const CLOSED = { straight: [165, 172], pike: [75, 165], tuck: [70, 75] } as const;

export function flight(fromS: number, toS: number, movement: Movement, extra: Partial<UltraSkill> = {}): UltraSkill {
  const [hip, knee] = CLOSED[movement.position];
  return {
    fromS,
    toS,
    movement,
    turns: movement.somersaults * 0.98,
    confidence: 0.81,
    parts: { somersaults: 0.95, twists: 0.95, position: 0.9 },
    others: [],
    hip,
    knee,
    side: 1,
    ...extra,
  };
}

export const routineOf = (...flights: UltraSkill[]): UltraRoutine => ({ version: 1, flights });
