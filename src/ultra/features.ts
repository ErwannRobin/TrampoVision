import type { JumpFeatures, TwistContext } from '../skills/types';
import { estimateFrom2d } from '../skills/twistContext';
import type { UltraSkill } from './routine';

const STEP_DEG = 180;

/**
 * The features of a jump with what the ultra mode counted in its place, so that the figures on screen, the export and the notes to the coach
 * say the same as the name of the skill. What the ultra mode does not measure (heights, times, the other angles) stays as it was.
 */
export function withFlight(features: JumpFeatures, f: UltraSkill): JumpFeatures {
  const totalDeg = 360 * f.turns;
  const size = Math.abs(totalDeg);
  const nearestDeg = Math.round(size / STEP_DEG) * STEP_DEG;
  const { position } = f.movement;
  const angle = (now: JumpFeatures['shape']['hipAngle'], v: number) =>
    Number.isFinite(v) ? { ...now, atPeak: v, min: now.min === null ? v : Math.min(now.min, v) } : now;
  return {
    ...features,
    rotation: {
      ...features.rotation,
      totalDeg,
      turns: f.turns,
      direction: size < 45 ? 'none' : totalDeg > 0 ? 'clockwise' : 'counterclockwise',
      nearestDeg,
      halfTurns: nearestDeg / STEP_DEG,
      residualDeg: size - nearestDeg,
      confidence: f.parts.somersaults,
    },
    position: {
      ...features.position,
      label: position,
      scores: { straight: 0, tuck: 0, pike: 0, [position]: f.parts.position },
      ruleScore: f.parts.position,
      confidence: f.parts.position,
    },
    shape: {
      ...features.shape,
      hipAngle: angle(features.shape.hipAngle, f.hip),
      kneeAngle: angle(features.shape.kneeAngle, f.knee),
    },
  };
}

/** The half twists the ultra mode counted, as the rest of the app reads a twist. It has no trajectory: the count says nothing of when it ended. */
export function twistOf(f: UltraSkill): TwistContext {
  const halfTwists = Math.round(2 * f.movement.twists);
  const confidence = f.parts.twists;
  const estimate = estimateFrom2d({
    available: true,
    halfTwists,
    twists: f.movement.twists,
    totalDeg: halfTwists * STEP_DEG,
    confidence,
    reliable: true,
    parts: { fit: 1, margin: confidence, agreement: 1, rate: 1, coverage: 1, amplitude: 1, face: 1 },
    cues: { width: null, chirality: null, face: 'unavailable' },
    framesPerHalfTwist: null,
    rmse: null,
  });
  return { estimate, trajectory: null, source: 'pose2d', second: null };
}
