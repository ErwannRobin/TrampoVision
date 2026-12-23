import { formatDecimal, formatNumber, lower, t, tp } from '../i18n/core';
import { positionWord } from '../skills/classifier';
import type { SkillConfig } from '../skills/config';
import { elementName, movementToElement, type FigElement, type Movement } from '../skills/fig/elements';
import { legacyId, movementOf, pct, twistLabel } from '../skills/hierarchical';
import { temporalClassifier } from '../skills/temporal/classifier';
import type {
  CandidateCheck,
  Certainty,
  CheckStatus,
  ClassifierInput,
  ElementCandidate,
  EvidenceItem,
  SkillClassifier,
  SkillPrediction,
  StageId,
  StageReport,
} from '../skills/types';
import type { UltraRoutine, UltraSkill } from './routine';

const ID = { id: 'ultra', version: '1' } as const;
/** An apex this far outside a flight still belongs to it: the two are timed by different means. */
const MARGIN_S = 0.05;

/** The flight of the routine that contains a moment, or null. */
export function flightAt(routine: UltraRoutine, timeS: number): UltraSkill | null {
  return (
    routine.flights.find((f) => timeS >= f.fromS && timeS < f.toS) ??
    routine.flights.find((f) => timeS >= f.fromS - MARGIN_S && timeS <= f.toS + MARGIN_S) ??
    null
  );
}

const degrees = (v: number) => (Number.isFinite(v) ? `${Math.round(v)}°` : '–');
const directionWord = (m: Movement) => (m.direction ? lower(t(`dir.${m.direction}`)) : t('label.noSomersault'));
const statusOf = (match: number): CheckStatus => (match >= 0.6 ? 'match' : match >= 0.25 ? 'weak' : 'mismatch');

function certaintyOf(confidence: number, config: SkillConfig): Certainty {
  if (confidence >= config.temporal.confidentAt) return 'confident';
  return confidence >= config.minConfidence ? 'probable' : 'tentative';
}

/** What was measured, in words, one line for each of the four questions. */
function observedOf(f: UltraSkill): Record<StageId, string> {
  const turns = Math.abs(f.turns);
  return {
    rotation: t('stage.rotation.observed', { turns: formatNumber(turns, 2), deg: Math.round(turns * 360) }),
    direction: directionWord(f.movement),
    twists: twistLabel(Math.round(f.movement.twists * 2)),
    position: t('sum.positionDetail', {
      position: positionWord(f.movement.position),
      hip: degrees(f.hip),
      knee: degrees(f.knee),
    }),
  };
}

/** How one element stands against the flight. `twistShare`: how well its count of twists fits, 0..1. */
function checksOf(e: FigElement, f: UltraSkill, twistShare: number): CandidateCheck[] {
  const observed = observedOf(f);
  const m = f.movement;
  const check = (stage: StageId, criterion: string, expected: string, match: number): CandidateCheck => ({
    stage,
    criterion,
    expected,
    observed: observed[stage],
    status: statusOf(match),
    match,
  });
  return [
    check(
      'rotation',
      t('check.somersaults'),
      e.somersaults
        ? tp('label.somersaults', e.somersaults, { n: formatDecimal(e.somersaults) })
        : t('label.noSomersault'),
      e.somersaults === m.somersaults ? f.parts.somersaults : 0,
    ),
    ...(e.direction
      ? [check('direction', t('check.direction'), directionWord(e), Number(e.direction === m.direction))]
      : []),
    check('twists', t('check.twists'), twistLabel(Math.round(e.twists * 2)), twistShare),
    check(
      'position',
      t('check.position'),
      positionWord(e.position),
      e.position === m.position ? f.parts.position : 1 - f.parts.position,
    ),
  ];
}

function stagesOf(f: UltraSkill): StageReport[] {
  const observed = observedOf(f);
  const m = f.movement;
  const stage = (id: StageId, distribution: StageReport['distribution']): StageReport => ({
    stage: id,
    title: t(`stage.${id}.title`),
    measured: true,
    observed: observed[id],
    distribution,
    notes: [],
  });
  return [
    stage('rotation', [
      { label: tp('label.somersaults', m.somersaults, { n: formatDecimal(m.somersaults) }), p: f.parts.somersaults },
    ]),
    // The direction follows from the way the body turns and the side the athlete faces: it has no measure of its own.
    stage('direction', []),
    stage('twists', [{ label: observed.twists, p: f.parts.twists }]),
    stage('position', [{ label: positionWord(m.position), p: f.parts.position }]),
  ];
}

function predictionOf(f: UltraSkill, e: FigElement, config: SkillConfig): SkillPrediction {
  const { confidence, parts } = f;
  const certainty = certaintyOf(confidence, config);
  const observed = observedOf(f);
  const candidates: ElementCandidate[] = [{ element: e, score: confidence }]
    .concat(
      f.others.flatMap((o) => {
        const element = movementToElement(o.movement);
        return element && element.id !== e.id ? [{ element, score: o.confidence }] : [];
      }),
    )
    .slice(0, 5)
    .map(({ element, score }) => ({
      elementId: element.id,
      name: elementName(element),
      movement: movementOf(element),
      posterior: score,
      score,
      checks: checksOf(
        element,
        f,
        element.twists === f.movement.twists
          ? parts.twists
          : Math.min(1, score / Math.max(1e-6, parts.somersaults * parts.position)),
      ),
    }));

  const evidence: EvidenceItem[] = [
    {
      key: 'ultra_somersaults',
      label: t('stage.rotation.title'),
      text: observed.rotation,
      value: Math.abs(f.turns),
      note: t(f.turns < 0 ? 'turn.counterclockwise' : 'turn.clockwise'),
    },
    {
      key: 'ultra_half_twists',
      label: t('ev.ultra.halfTwists'),
      text: formatDecimal(f.movement.twists * 2),
      value: f.movement.twists * 2,
    },
    {
      key: 'ultra_position',
      label: t('ev.position.label'),
      text: t('ev.position.text', { position: positionWord(f.movement.position), conf: pct(parts.position) }),
      value: null,
    },
    {
      key: 'ultra_hip',
      label: t('ev.hip.label'),
      text: degrees(f.hip),
      value: Number.isFinite(f.hip) ? f.hip : null,
      note: t('ev.hip.note'),
    },
    {
      key: 'ultra_knee',
      label: t('ev.knee.label'),
      text: degrees(f.knee),
      value: Number.isFinite(f.knee) ? f.knee : null,
      note: t('ev.knee.note'),
    },
    {
      key: 'ultra_facing',
      label: t('ev.facing.label'),
      text: t(f.side > 0 ? 'side.right' : 'side.left'),
      value: f.side,
      note: t('ev.ultra.facingNote'),
    },
  ];

  const skill = legacyId(e);
  return {
    classifier: ID,
    skill,
    label: elementName(e),
    confidence,
    scores: { [skill]: confidence },
    confidenceParts: [
      { name: t('stage.rotation.title'), value: parts.somersaults },
      { name: t('stage.twists.title'), value: parts.twists },
      { name: t('stage.position.title'), value: parts.position },
    ],
    evidence,
    limitations: [],
    summary: t('sum.ultra', {
      name: elementName(e),
      certainty: t(`certainty.${certainty}`),
      conf: pct(confidence),
      measured: [observed.rotation, observed.twists, observed.position].join(t('list.separator')),
    }),
    movement: movementOf(e),
    elementId: e.id,
    candidates,
    stages: stagesOf(f),
    certainty,
  };
}

/**
 * Names the jumps with the routine the ultra mode read: it decoded the whole set at once, so its answer for a flight is worth more than
 * what one jump tells alone. A jump that is not in the routine, or whose movement is not in the table (a ¾ or 1¼ somersault), goes to the
 * app's own classifier.
 */
export function ultraClassifier(
  routine: UltraRoutine,
  fallback: SkillClassifier = temporalClassifier,
): SkillClassifier {
  return {
    ...ID,
    description: 'The routine decoded by the ultra mode; jumps outside it are classified one by one.',
    classify(input: ClassifierInput): SkillPrediction {
      const flight = flightAt(routine, input.cycle.apexTimeS);
      const element = flight && movementToElement(flight.movement);
      return flight && element ? predictionOf(flight, element, input.config) : fallback.classify(input);
    },
  };
}

/** The classifier for a track: the one above when the ultra mode made it, else undefined (the app's default). */
export const classifierOf = (track: { ultra?: UltraRoutine } | null | undefined): SkillClassifier | undefined =>
  track?.ultra?.flights.length ? ultraClassifier(track.ultra) : undefined;
