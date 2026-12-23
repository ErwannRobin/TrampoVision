import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { computeAnalysis } from '../../analysis/computeAnalysis';
import { buildSession, type JumpLabel } from '../../coaching/session';
import { figureOf } from '../../dataset/movementLabel';
import { analyzeSkills } from '../../skills/analyzeSkills';
import { mannequinRoutine } from '../../skills/testMannequin';
import type { UltraSupport, UltraSwitch } from '../../ultra/device';
import { Landing } from '../Landing';
import { SettingsDialog, type SettingsDialogProps } from '../chrome/SettingsDialog';
import { ElementPicker, nextMovement, twistName } from './ElementPicker';
import { LiveRail, groupJumps, type LiveRailProps } from './LiveRail';
import { subline } from './SkillCard';

/** A set: two bounces, a back tuck, a front pike, the back tuck again, and a quarter turn that can only be a guess. */
const { track } = mannequinRoutine({
  jumps: [
    { v0: 4.4, shape: 'straight' },
    { v0: 4.4, shape: 'straight' },
    { v0: 4.8, turns: -1, shape: 'tuck' },
    { v0: 4.8, turns: 1, shape: 'pike' },
    { v0: 4.8, turns: -1, shape: 'tuck' },
    { v0: 4.6, turns: 1.25, shape: 'straight' },
  ],
  facing: 1,
});
const result = computeAnalysis(track, { athleteHeightM: 1.75 });
const skills = analyzeSkills(result);
const session = (labels?: (JumpLabel | null)[]) => buildSession({ skills, result, twist: null, labels });

const rail = (over: Partial<LiveRailProps> = {}) =>
  renderToStaticMarkup(
    createElement(LiveRail, {
      session: session(),
      selected: 2,
      onSelect: () => {},
      onPlayJump: () => {},
      onConfirm: () => {},
      onPick: () => {},
      onOther: () => {},
      onClear: () => {},
      onDeduction: () => {},
      canLabel: true,
      onOpenSetup: () => {},
      onShowAdvanced: () => {},
      notes: [],
      title: 'clip',
      ...over,
    }),
  );

describe('the live rail', () => {
  it('shows the totals of the set and one row per skill, with its difficulty', () => {
    const html = rail();
    expect(html).toContain('3 skills');
    expect(html).toContain(', 1 to check');
    expect(html).toContain('Difficulty');
    expect(html).toContain('Execution');
    expect(html).toContain('In the air');
    expect(html).toContain('Copy summary');
    expect(html).toContain('Back somersault (tuck)');
    expect(html).toContain('Front somersault (pike)');
    expect(html).toContain('repeat, does not count');
  });

  it('keeps "Work on next" a section of its own after the set, so that a phone can put the skills between them', () => {
    const html = rail();
    const set = html.indexOf('class="live-summary');
    const focus = html.indexOf('class="live-focus"');
    const list = html.indexOf('class="live-list"');
    expect(set).toBeGreaterThanOrEqual(0);
    expect(focus).toBeGreaterThan(set);
    expect(list).toBeGreaterThan(focus);
    // It is named by its own heading, and is not inside the set's section.
    expect(html).toMatch(
      /<section class="live-focus" aria-labelledby="([^"]+)"><h3 class="live-h" id="\1">Work on next<\/h3>/,
    );
    expect(html.slice(set, focus)).toContain('</section>');
  });

  it('folds the bounces into one line', () => {
    const html = rail();
    expect(html).toContain('2 straight jumps, 1 to 2');
    expect(html).not.toContain('>Straight jump</span>');
    // The bounce that is selected shows itself.
    expect(rail({ selected: 0 })).toContain('Straight jump');
  });

  it('opens the selected skill: is the guess right, how hard it is, what the pose earns, what to fix', () => {
    const html = rail({ selected: 3 });
    expect(html).toContain('Yes, that is it');
    expect(html).toContain('Change');
    expect(html).toContain('Difficulty');
    expect(html).toContain('Your deduction');
    expect(html).toContain('Not checked');
    // Only the selected skill is open.
    expect(html.match(/Your deduction/g)).toHaveLength(1);
  });

  it('says a skill is a guess, why, and offers to change it', () => {
    const html = rail({ selected: 5 });
    expect(html).toContain('Best guess, not counted yet');
    expect(html).toContain('Not counted until you check it');
    expect(html).toContain('live-row__unsure');
    expect(html).toContain('from the nearest whole somersault');
    expect(html).toContain('Change');
  });

  it('shows the coach’s label as theirs and offers to undo it', () => {
    const labelled = session([null, null, null, { elementId: 'front-1s-0t-tuck', other: false, deduction: 0.2 }]);
    const html = rail({ session: labelled, selected: 3 });
    expect(html).toContain('Your label');
    expect(html).toContain('Undo');
    expect(html).not.toContain('Yes, that is it');
    expect(html).toContain('aria-pressed="true"');
  });

  it('cannot save a label before the video is identified', () => {
    const html = rail({ canLabel: false, selected: 3 });
    expect(html).toContain('Labels can be saved once the video is identified');
    expect(html).toContain('disabled');
  });

  it('says so when there is nothing to score', () => {
    expect(rail({ session: { ...session(), jumps: [] } })).toContain('No jump found');
  });

  it('leads to the technical details', () => {
    expect(rail()).toContain('Show technical details');
  });
});

describe('the rows of the list', () => {
  it('groups the bounces that follow each other, and keeps the skills apart', () => {
    const items = groupJumps(session().jumps);
    expect(items.map((i) => i.kind)).toEqual(['bounces', 'skill', 'skill', 'skill', 'skill']);
    expect(items[0].kind === 'bounces' && items[0].jumps.map((j) => j.number)).toEqual([1, 2]);
  });

  it('says under the name how it was reached', () => {
    const jumps = session([null, null, null, { elementId: 'front-1s-0t-tuck', other: false, deduction: null }]).jumps;
    expect(subline(jumps[2])).toBe('');
    expect(subline(jumps[3])).toBe('Your label');
    expect(subline(jumps[4])).toContain('repeat, does not count');
    expect(subline(jumps[5])).toBe('Best guess, not counted yet');
  });
});

describe('choosing a skill part by part', () => {
  const back = { position: 'tuck', direction: 'back', somersaults: 1, halfTwists: 0 } as const;

  it('gives a back to a somersault that had none, and a straight position to a twisting jump', () => {
    expect(
      nextMovement({ position: 'tuck', direction: null, somersaults: 0, halfTwists: 0 }, { somersaults: 2 }),
    ).toEqual({
      position: 'tuck',
      direction: 'back',
      somersaults: 2,
      halfTwists: 0,
    });
    expect(
      nextMovement({ position: 'tuck', direction: null, somersaults: 0, halfTwists: 0 }, { halfTwists: 2 }),
    ).toMatchObject({
      position: 'straight',
      halfTwists: 2,
    });
  });

  it('drops the direction of a jump, and the twists a somersault count cannot carry', () => {
    expect(nextMovement(back, { somersaults: 0 }).direction).toBeNull();
    expect(nextMovement({ ...back, somersaults: 3, halfTwists: 4 }, { somersaults: 0 }).halfTwists).toBe(3);
  });

  it('always names an element of the table', () => {
    for (const patch of [
      { somersaults: 0 },
      { somersaults: 2 },
      { halfTwists: 3 },
      { direction: 'front' as const },
      { position: 'pike' as const },
    ])
      expect(figureOf(nextMovement(back, patch))).not.toBeNull();
  });

  it('says the twists as they are said', () => {
    expect([0, 1, 2, 3, 4, 5].map(twistName)).toEqual(['0', '½', '1', '1½', '2', '2½']);
  });

  it('starts from the element that is named', () => {
    const html = renderToStaticMarkup(
      createElement(ElementPicker, { element: session().jumps[3].element, onPick: () => {} }),
    );
    expect(html).toContain('Somersaults');
    expect(html).toContain('Direction');
    expect(html).toContain('Twists');
    expect(html).toContain('Position');
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(4); // 1 somersault, front, no twist, pike
  });
});

const ultraSwitch = (on: boolean, support: UltraSupport = 'ready'): UltraSwitch => ({
  on,
  onChange: () => {},
  support,
});

describe('the first screen', () => {
  const dataset = {
    ready: true,
    kind: 'indexeddb',
    warning: null,
    error: null,
    records: [],
    save: async () => {},
    remove: async () => {},
    clear: async () => {},
    importText: async () => ({ added: 0, updated: 0, kept: 0 }),
  } as never;
  const landing = (
    advanced: boolean,
    motion = true,
    secondLook = false,
    withSamples = true,
    listed = 0,
    ultra = ultraSwitch(false),
  ) =>
    renderToStaticMarkup(
      createElement(Landing, {
        onFile: () => {},
        samples: withSamples
          ? [
              { id: 'portrait', label: 'portrait', path: 'portrait.mp4' },
              { id: 'landscape', label: 'landscape', path: 'landscape.mp4' },
            ]
          : [],
        onSample: () => {},
        examples: Array.from({ length: listed }, (_, i) => ({ id: `ex${i}`.padEnd(22, 'x'), label: `shared ${i}` })),
        onExample: () => {},
        library: [],
        onLibrary: () => {},
        onOpenSeries: () => {},
        dataset,
        busy: false,
        advanced,
        motion,
        onMotion: () => {},
        secondLook,
        onSecondLook: () => {},
        ultra,
      }),
    );

  it('offers the listed clips in the sample menu, which is hidden when there is neither', () => {
    expect(landing(false, true, false, false, 0)).not.toContain('Try a sample');
    expect(landing(false, true, false, false, 2)).toContain('Try a sample');
    expect(landing(false, true, false, true, 2)).toContain('Try a sample');
  });

  it('asks for a video and nothing else in the live view', () => {
    const html = landing(false);
    expect(html).toContain('Score every skill.');
    expect(html).toContain('Choose a video');
    // The samples sit behind one menu: the home page shows two actions, the clips only once it is open.
    expect(html).toContain('Try a sample');
    expect(html).not.toContain('>portrait<');
    expect(html).not.toContain('Open a saved analysis');
  });

  it('brings back the saved analyses with the advanced tools', () => {
    expect(landing(true)).toContain('Open a saved analysis');
  });

  it('offers the motion detector before the clip is chosen, in the live view too, as it is set', () => {
    const on = landing(false, true);
    expect(on).toContain('Follow the person who jumps');
    expect(on).toMatch(/role="switch"[^>]*checked=""/);
    expect(landing(false, false)).not.toMatch(/role="switch"[^>]*checked=""/);
  });

  it('offers the second look before the clip is chosen, off unless it was turned on', () => {
    const off = landing(false, false);
    expect(off).toContain('Read the hard moments again with RTMPose-x');
    expect(off).not.toMatch(/role="switch"[^>]*checked=""/);
    expect(landing(false, false, true)).toMatch(/role="switch"[^>]*checked=""/);
  });

  it('offers the ultra mode, which takes the place of the motion detector and the second look', () => {
    const name = 'Ultra: do everything to recognise the set';
    const screen = (ultra: UltraSwitch) => landing(false, true, true, false, 0, ultra);
    /** The switches, in order: the motion detector, the second look, the ultra mode. */
    const switches = (html: string) =>
      html.match(/<input[^>]*role="switch"[^>]*>/g)!.map((s) => s.includes('disabled'));
    const off = screen(ultraSwitch(false));
    expect(off).toContain(name);
    expect(switches(off)).toEqual([false, false, false]);
    expect(switches(screen(ultraSwitch(true)))).toEqual([true, true, false]);
    expect(off).not.toContain('Needs a computer');
    expect(off).not.toContain('no WebGPU');
  });

  it('cannot be turned on on a phone, and says it is slow without WebGPU', () => {
    const phone = landing(false, false, false, false, 0, ultraSwitch(false, 'phone'));
    expect(phone).toContain('Needs a computer');
    expect(phone.match(/<input[^>]*role="switch"[^>]*>/g)!.at(-1)).toContain('disabled');
    const slow = landing(false, false, false, false, 0, ultraSwitch(false, 'slow'));
    expect(slow).toContain('This browser has no WebGPU');
    expect(slow.match(/<input[^>]*role="switch"[^>]*>/g)!.at(-1)).not.toContain('disabled');
  });

  it('links the motion detector only with the advanced tools', () => {
    const html = landing(true);
    expect(html).toContain('href="/motion.html"');
    expect(html).toContain('Motion detector');
    expect(landing(false)).not.toContain('/motion.html');
  });

  it('links the moderation page only with the advanced tools and a review service', async () => {
    // Without a service (as in these tests) there is nothing to moderate.
    expect(landing(true)).not.toContain('/moderation.html');
    vi.stubEnv('VITE_REVIEW_API_URL', 'https://review.example');
    vi.resetModules();
    try {
      const { Landing: WithService } = await import('../Landing');
      const render = (advanced: boolean) =>
        renderToStaticMarkup(
          createElement(WithService, {
            onFile: () => {},
            samples: [],
            onSample: () => {},
            examples: [],
            onExample: () => {},
            library: [],
            onLibrary: () => {},
            onOpenSeries: () => {},
            dataset,
            busy: false,
            advanced,
            motion: true,
            onMotion: () => {},
            secondLook: false,
            onSecondLook: () => {},
            ultra: ultraSwitch(false),
          }),
        );
      expect(render(true)).toContain('href="/moderation.html"');
      expect(render(true)).toContain('Moderate shared clips');
      expect(render(false)).not.toContain('/moderation.html');
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});

describe('the settings', () => {
  const props = (advanced: boolean, clip = true, busy: SettingsDialogProps['busy'] = 'idle'): SettingsDialogProps => ({
    open: true,
    onClose: () => {},
    clipDetail: busy === 'idle' ? '12 jumps, 14.0 s' : '',
    advanced,
    onAdvanced: () => {},
    hasVideo: clip,
    hasResult: clip && busy === 'idle',
    busy,
    fileName: clip ? 'clip.mp4' : null,
    model: 'full',
    onModel: () => {},
    engine: 'mediapipe',
    onEngine: () => {},
    numPoses: 1,
    onNumPoses: () => {},
    stride: 1,
    onStride: () => {},
    preferGpu: true,
    onPreferGpu: () => {},
    motion: true,
    onMotion: () => {},
    secondLook: false,
    onSecondLook: () => {},
    ultra: ultraSwitch(false),
    fps: 30,
    onFps: () => {},
    backend: '',
    webgpu: false,
    onAnalyze: () => {},
    height: 1.75,
    onHeight: () => {},
    calibration: {
      corners: [],
      editing: false,
      bedLong: 4.28,
      bedShort: 2.14,
      firstSide: 'long',
      scaleSource: 'auto',
      status: '',
      error: false,
    },
    onEditCalibration: () => {},
    onUndoCorner: () => {},
    onClearCalibration: () => {},
    onBedLong: () => {},
    onBedShort: () => {},
    onFirstSide: () => {},
    onScaleSource: () => {},
    samples: [],
    onSample: () => {},
    onOpenSeries: () => {},
    appearance: 'system',
    onAppearance: () => {},
  });

  it('has the ultra mode, with what it costs, and why it is not for this device when it is not', () => {
    const html = (ultra: UltraSwitch) =>
      renderToStaticMarkup(createElement(SettingsDialog, { ...props(false), ultra }));
    expect(html(ultraSwitch(true))).toContain('Ultra: do everything to recognise the set');
    expect(html(ultraSwitch(true))).toContain('290 MB');
    expect(html(ultraSwitch(true))).not.toContain('Needs a computer');
    expect(html(ultraSwitch(false, 'phone'))).toContain('Needs a computer');
    expect(html(ultraSwitch(false, 'slow'))).toContain('This browser has no WebGPU');
  });

  it('keeps the athlete, the advanced switch and the appearance, and hides the engine and the trampoline', () => {
    const html = renderToStaticMarkup(createElement(SettingsDialog, props(false)));
    expect(html).toContain('Athlete');
    expect(html).toContain('Show the advanced tools');
    expect(html).toContain('Appearance');
    for (const hidden of ['Trampoline', 'Model', 'Saved data', 'Video frame rate']) expect(html).not.toContain(hidden);
  });

  it('shows everything with the advanced tools on', () => {
    const html = renderToStaticMarkup(createElement(SettingsDialog, props(true)));
    for (const shown of ['Trampoline', 'Model', 'Saved data', 'Video frame rate']) expect(html).toContain(shown);
  });

  it('keeps the video, the analysis and the app apart', () => {
    const html = renderToStaticMarkup(createElement(SettingsDialog, props(false)));
    const at = (heading: string) => html.indexOf(`>${heading}</h3>`);
    expect(at('This video')).toBeGreaterThan(-1);
    expect(at('This video')).toBeLessThan(at('Video analysis'));
    expect(at('Video analysis')).toBeLessThan(at('App'));
    expect(html).toContain('clip.mp4');
    expect(html).toContain('12 jumps, 14.0 s');
  });

  it('opens from the first screen without a video: no video part, no analyze button', () => {
    const html = renderToStaticMarkup(createElement(SettingsDialog, props(true, false)));
    expect(html).not.toContain('This video');
    expect(html).not.toContain('Analyze video');
    for (const shown of ['Video analysis', 'App', 'Appearance']) expect(html).toContain(shown);
  });

  it('leaves the language to the top bar', () => {
    for (const advanced of [false, true]) {
      const html = renderToStaticMarkup(createElement(SettingsDialog, props(advanced)));
      expect(html).not.toContain('Language');
      expect(html).not.toContain('Français');
    }
  });

  it('keeps only the height while the live view analyzes, with no second Cancel and no disabled row', () => {
    const html = renderToStaticMarkup(createElement(SettingsDialog, props(false, true, 'analyzing')));
    expect(html).toContain('>Video analysis</h3>');
    expect(html).toContain('Height');
    expect(html).toContain('Only what can still change this analysis is shown.');
    for (const gone of [
      'This video',
      'Show the advanced tools',
      'Appearance',
      '>App</h3>',
      'Language',
      'Cancel',
      'Analyze video',
      'Analyze again',
    ])
      expect(html).not.toContain(gone);
    expect(html).not.toContain('disabled');
  });

  it('keeps the review upload, after the height, while the live view analyzes: it still applies to the jumps that arrive', () => {
    const review = { enabled: true, onEnabled: () => {}, state: 'idle' as const, posted: 0 };
    const html = renderToStaticMarkup(createElement(SettingsDialog, { ...props(false, true, 'analyzing'), review }));
    expect(html).toContain('Send analyzed jumps for review');
    expect(html.indexOf('Height')).toBeLessThan(html.indexOf('Send analyzed jumps for review'));
    expect(html).not.toContain('>App</h3>');
  });

  it('offers no Cancel while the advanced tools analyze either, and keeps the rest of the settings', () => {
    const html = renderToStaticMarkup(createElement(SettingsDialog, props(true, true, 'analyzing')));
    expect(html).not.toContain('Cancel');
    expect(html).not.toContain('Analyze video');
    for (const shown of ['This video', 'Trampoline', 'Model', 'Appearance', 'Show the advanced tools'])
      expect(html).toContain(shown);
  });

  it('still offers to analyze, and keeps the whole popup, when nothing is running', () => {
    const html = renderToStaticMarkup(createElement(SettingsDialog, props(false)));
    expect(html).toContain('Analyze again');
    expect(html).not.toContain('Only what can still change this analysis is shown.');
  });

  it('renders nothing inside while it is closed', () => {
    const html = renderToStaticMarkup(createElement(SettingsDialog, { ...props(true), open: false }));
    expect(html).not.toContain('Appearance');
  });
});
