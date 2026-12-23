import { J, trunkAngle, type Reading } from './readPose';

/**
 * What one reading says of how the athlete is turned, in the trunk's own axes: v from the hips up to the neck, u to the right of the picture
 * when the trunk stands up. The twist ψ is the way the chest faces around the trunk: 0 to the camera, +90° to +u, 180° away, −90° to −u.
 */
export interface Evidence {
  /** The trunk's direction in the picture: 0 upright, growing clockwise, radians. */
  trunk: number;
  /** How far the trunk angle can be trusted, 0..1. */
  sure: number;
  /** Shoulder and hip width as seen (left minus right along u), in trunk lengths: cos ψ. Weight 0..1. */
  shoulders: number;
  shouldersW: number;
  hips: number;
  hipsW: number;
  /** Nose ahead of the ears, in trunk lengths: sin ψ. */
  face: number;
  faceW: number;
  /** Knees and ankles away from the trunk's line, in trunk lengths: the hips fold forward only. */
  legs: number;
  legsW: number;
  /** Hip and knee angles in the picture, degrees (180: straight), and how far they can be trusted. */
  hip: number;
  knee: number;
  shapeW: number;
}

/** Trunk (pelvis to neck) of a standing athlete, share of the standing height. */
export const TRUNK = 0.3;

export function evidenceOf(r: Reading, body: number): Evidence {
  const p = r.points;
  const T = TRUNK * body;
  const angle = trunkAngle(p);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const s_ = (k: number) => p[3 * k + 2];
  const ox = p[3 * J.pelvis];
  const oy = p[3 * J.pelvis + 1];
  const u = (k: number) => ((p[3 * k] - ox) * c + (p[3 * k + 1] - oy) * s) / T;
  const v = (k: number) => ((p[3 * k] - ox) * s - (p[3 * k + 1] - oy) * c) / T;
  const w = (...ks: number[]) => Math.max(0, Math.min(1, (Math.min(...ks.map(s_)) - 0.2) / 0.4));
  const long = v(J.neck);
  const fits = long > 0.45 && long < 1.6 ? 1 : 0.15;

  const legPoints = [J.lKnee, J.rKnee, J.lAnkle, J.rAnkle];
  const legsW = legPoints.reduce((a, k) => a + w(k), 0) / 4;
  let legs = 0;
  let sum = 0;
  for (const k of legPoints) {
    legs += w(k) * u(k) * (k === J.lAnkle || k === J.rAnkle ? 0.5 : 1);
    sum += w(k);
  }
  const bend = (a: number, b: number, d: number) => {
    const x1 = p[3 * a] - p[3 * b];
    const y1 = p[3 * a + 1] - p[3 * b + 1];
    const x2 = p[3 * d] - p[3 * b];
    const y2 = p[3 * d + 1] - p[3 * b + 1];
    const n = Math.hypot(x1, y1) * Math.hypot(x2, y2);
    return n < 1 ? 180 : (Math.acos(Math.max(-1, Math.min(1, (x1 * x2 + y1 * y2) / n))) * 180) / Math.PI;
  };
  const side = (a: number, b: number, d: number, e: number, f: number, g: number) => {
    const wl = w(a, b, d) + 1e-3;
    const wr = w(e, f, g) + 1e-3;
    return (bend(a, b, d) * wl + bend(e, f, g) * wr) / (wl + wr);
  };
  return {
    trunk: angle,
    // A blurred, folded body is read with little confidence but often the right way up: many such frames together do tell.
    sure: fits * Math.max(w(J.neck, J.pelvis), Math.min(0.5, 2 * (Math.min(s_(J.neck), s_(J.pelvis)) - 0.05))),
    shoulders: u(J.lShoulder) - u(J.rShoulder),
    shouldersW: fits * w(J.lShoulder, J.rShoulder),
    hips: u(J.lHip) - u(J.rHip),
    hipsW: fits * w(J.lHip, J.rHip),
    face: u(J.nose) - (u(J.lEar) + u(J.rEar)) / 2,
    faceW: fits * w(J.nose, J.lEar, J.rEar),
    legs: sum ? legs / sum : 0,
    legsW: fits * legsW,
    hip: side(J.lShoulder, J.lHip, J.lKnee, J.rShoulder, J.rHip, J.rKnee),
    knee: side(J.lHip, J.lKnee, J.lAnkle, J.rHip, J.rKnee, J.rAnkle),
    shapeW: fits * Math.min(1, legsW * 1.5),
  };
}
