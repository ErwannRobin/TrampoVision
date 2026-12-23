import type { Movement } from '../skills/fig/elements';

/** The routine as the ultra mode read it: kept with the track (and in its saved file), so the names do not depend on reading it again. */
export interface UltraRoutine {
  version: 1;
  /** Every flight between two contacts with the bed, straight jumps included, in order. */
  flights: UltraSkill[];
  /**
   * The angle of the trunk in each frame that was read, whole degrees (0: head up, clockwise in the picture > 0), as the decoder followed it
   * through the clip. It goes on counting inside a flight. The analysis takes its orientation from it, so its numbers are those of the skills.
   */
  trunk?: number[];
}

export interface UltraSkill {
  /** The middle of the contacts with the bed before and after, seconds. */
  fromS: number;
  toS: number;
  /** Whole turns count as 1; a plain straight jump has 0 somersaults and 0 twists, straight. */
  movement: Movement;
  /** Somersaults as measured, before rounding, signed (clockwise in the picture > 0). */
  turns: number;
  /** 0..1, for the whole answer and for each question. */
  confidence: number;
  parts: { somersaults: number; twists: number; position: number };
  /** Other readings that nearly fit, best first, each with its confidence. */
  others: { movement: Movement; confidence: number }[];
  /** Hip and knee angles at the most closed moment, degrees. */
  hip: number;
  knee: number;
  /** Where the athlete faces on the bed before: +1 to the right of the picture, −1 to the left. */
  side: 1 | -1;
}
