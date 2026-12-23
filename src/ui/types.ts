/** UI state shared between the app shell and the parts of the interface. */

import type { UltraStage } from '../ultra/analyze';

/** Who the interface speaks to: plain insights for the athlete, every measurement for the coach. */
export type Audience = 'athlete' | 'coach';

/** What the stage shows: the video, the video next to the 3D skeleton, or the 3D skeleton alone. */
export type StageView = 'video' | 'split' | '3d';

/** Sections of the coach's rail. */
export type CoachTab = 'skill' | 'metrics' | 'twist' | 'review' | 'classification' | 'data';

export type Appearance = 'system' | 'light' | 'dark';

export type AnalysisPass = 'second' | `ultra.${UltraStage}`;

export type Status =
  | { kind: 'idle' }
  | {
      kind: 'loading';
      stage: 'downloading' | 'shared' | 'reading' | 'measuring' | 'converting' | 'model';
      progress?: number;
    }
  /**
   * `pass: 'second'`: the second look, where a stronger model reads the hard frames again (see analysis/refinePose.ts). `ultra.*`: the
   * three steps of the ultra mode (see ultra/analyze.ts), which says itself how long is left, over the three (`leftS`).
   */
  | { kind: 'analyzing'; done: number; total: number; pass?: AnalysisPass; leftS?: number }
  /** `severity: 'warning'` = the app carried on with a fallback and the user may want to check it. */
  | { kind: 'error'; message: string; severity?: 'warning' };
