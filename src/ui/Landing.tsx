import { useEffect, useState } from 'react';
import { t } from '../i18n';
import { REVIEW_API_URL, fetchQueueCount } from '../sync/reviewSync';
import type { DatasetApi } from '../dataset/useDataset';
import { ABOUT_HASH } from './chrome/aboutRoute';
import { HeroArcs } from './chrome/HeroArcs';
import { LibraryList } from './chrome/LibraryList';
import { RecentSets, type RecentSetsProps } from './chrome/RecentSets';
import { DemoSkeleton } from './DemoSkeleton';
import { DatasetBar, EvaluationReport } from './EvaluationView';
import type { LibraryClip } from '../sync/library';
import { canShare, type Example } from '../sync/share';
import type { UltraSwitch } from '../ultra/device';
import type { Sample } from '../video/sample';
import { useMediaQuery } from './hooks';
import { Icon, Menu, Switch, type IconName } from './kit';

export interface LandingProps {
  onFile: (file: File) => void;
  /** The sample videos on offer: none when there is no asset host. */
  samples: Sample[];
  onSample: (sample: Sample) => void;
  /** The clips other people shared and listed, offered after the samples; opening one is `onExample`. */
  examples: Example[];
  onExample: (example: Example) => void;
  /** The videos of the library and the best analysis of each: none without a review service. Opening one is `onLibrary`. */
  library: LibraryClip[];
  onLibrary: (clip: LibraryClip) => void;
  /** Analyzes the clips of the library that have no analysis, one after the other. */
  onLibraryAll?: () => void;
  onOpenSeries: (file: File) => void;
  /** The dataset saved in this browser: shown as its own section when it holds something. */
  dataset: DatasetApi;
  /** The sets analyzed before, kept on this device: listed under the first actions, hidden when there are none. */
  recent?: Omit<RecentSetsProps, 'busy'>;
  /** A file is being read. */
  busy: boolean;
  /** The advanced tools are on: saved analyses, the reviewer page and the saved dataset. */
  advanced: boolean;
  /** The motion detector runs in front of the pose model (the same choice as in the settings), and turning it on or off. */
  motion: boolean;
  onMotion: (on: boolean) => void;
  /** The second look: the frames the pose model read badly are read again by a stronger model (the same choice as in the settings). */
  secondLook: boolean;
  onSecondLook: (on: boolean) => void;
  /** The ultra mode (the same choice as in the settings): it takes the place of the two above. */
  ultra: UltraSwitch;
}

/** A link to a tool that has a page of its own (the advanced tools): its icon, its name and a line about it. */
function ToolLink({ href, icon, title, hint }: { href: string; icon: IconName; title: string; hint: string }) {
  return (
    <a className="landing__tool" href={href}>
      <Icon name={icon} size={18} />
      <span>
        {title}
        <small>{hint}</small>
      </span>
    </a>
  );
}

/** A link to the reviewer page, with the number of jumps waiting. Only when the build has a review service. */
function ReviewLink() {
  const [waiting, setWaiting] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    void fetchQueueCount().then((n) => live && setWaiting(n));
    return () => {
      live = false;
    };
  }, []);
  return (
    <ToolLink
      href="/review.html"
      icon="check"
      title={t('landing.review')}
      hint={waiting === null ? t('landing.reviewIdle') : t('landing.reviewWaiting', { n: waiting })}
    />
  );
}

/** Picks a video from a button; `capture` opens the camera of a phone or a tablet instead of the library. */
function VideoButton({
  label,
  icon,
  primary,
  capture,
  busy,
  onFile,
}: {
  label: string;
  icon: 'upload' | 'video';
  primary: boolean;
  capture?: boolean;
  busy: boolean;
  onFile: (file: File) => void;
}) {
  const kind = primary ? 'btn btn--primary btn--lg landing__pick' : 'btn btn--secondary btn--lg landing__pick';
  return (
    <label className={busy ? `${kind} is-busy` : kind}>
      <Icon name={icon} size={20} />
      {label}
      <input
        type="file"
        accept={capture ? 'video/*' : 'video/mp4,video/quicktime,.mp4,.mov'}
        capture={capture ? 'environment' : undefined}
        disabled={busy}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onFile(f);
          e.target.value = '';
        }}
      />
    </label>
  );
}

/** The first screen: what the app does and how to start. The advanced tools add the saved analyses and the dataset kept in this browser. */
export function Landing({
  onFile,
  samples,
  onSample,
  examples,
  onExample,
  library,
  onLibrary,
  onLibraryAll,
  onOpenSeries,
  dataset,
  recent,
  busy,
  advanced,
  motion,
  onMotion,
  secondLook,
  onSecondLook,
  ultra,
}: LandingProps) {
  const hasDataset = advanced && dataset.records.length > 0;
  // A phone or a tablet can film right away; a computer picks a file.
  const touch = useMediaQuery('(pointer: coarse)');
  return (
    <div className="landing">
      <section className="landing__hero">
        <div className="landing__copy">
          <h1 className="landing__title t-brand">{t('landing.title')}</h1>
          <p className="landing__lead">{t('landing.lead')}</p>
          <div className="landing__actions">
            {touch ? (
              <>
                <VideoButton label={t('landing.film')} icon="video" primary capture busy={busy} onFile={onFile} />
                <VideoButton label={t('landing.choose')} icon="upload" primary={false} busy={busy} onFile={onFile} />
              </>
            ) : (
              <VideoButton label={t('landing.choose')} icon="upload" primary busy={busy} onFile={onFile} />
            )}
            {samples.length + examples.length > 0 && (
              <Menu
                label={t('landing.sample')}
                icon="film"
                size="lg"
                align="start"
                groups={[
                  {
                    id: 'samples',
                    items: samples.map((sample) => ({
                      id: sample.id,
                      label: sample.label,
                      disabled: busy,
                      onSelect: () => onSample(sample),
                    })),
                  },
                  {
                    id: 'examples',
                    title: samples.length > 0 ? t('landing.examples') : undefined,
                    items: examples.map((example) => ({
                      id: example.id,
                      label: example.label,
                      disabled: busy,
                      onSelect: () => onExample(example),
                    })),
                  },
                ].filter((group) => group.items.length > 0)}
              />
            )}
          </div>
          <p className="landing__hint">{t('landing.drop')}</p>
          {/* Chosen before the clip: the analysis starts as soon as one is picked. */}
          <div className="landing__option">
            <Switch checked={motion} onChange={onMotion} disabled={busy || ultra.on} label={t('setup.motionSwitch')} />
            <small>{t('landing.followHint')}</small>
          </div>
          <div className="landing__option">
            <Switch
              checked={secondLook}
              onChange={onSecondLook}
              disabled={busy || ultra.on}
              label={t('setup.secondSwitch')}
            />
            <small>{t('landing.secondHint')}</small>
          </div>
          <div className="landing__option">
            <Switch
              checked={ultra.on}
              onChange={ultra.onChange}
              disabled={busy || ultra.support === 'phone'}
              label={t('setup.ultraSwitch')}
            />
            <small>
              {ultra.support === 'phone' ? t('setup.ultraPhone') : t('landing.ultraHint')}
              {ultra.support === 'slow' && ` ${t('setup.ultraSlow')}`}
            </small>
          </div>
          {advanced && (
            <label className="landing__link">
              {t('landing.openSaved')}
              <input
                type="file"
                accept="application/json,.json"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onOpenSeries(f);
                  e.target.value = '';
                }}
              />
            </label>
          )}
          {advanced && REVIEW_API_URL && <ReviewLink />}
          {advanced && REVIEW_API_URL && (
            <ToolLink
              href="/moderation.html"
              icon="shield"
              title={t('landing.moderation')}
              hint={t('landing.moderationHint')}
            />
          )}
          {advanced && (
            <ToolLink href="/motion.html" icon="target" title={t('landing.motion')} hint={t('landing.motionHint')} />
          )}
          <a className="landing__link" href={ABOUT_HASH}>
            {t('landing.about')}
          </a>
          {recent && <RecentSets {...recent} busy={busy} />}
          <LibraryList clips={library} onOpen={onLibrary} onAll={onLibraryAll} busy={busy} />
          <ul className="landing__notes">
            <li>
              <Icon name="video" size={17} />
              {t('landing.noteCamera')}
            </li>
            <li>
              <Icon name="shield" size={17} />
              {t(canShare ? 'landing.notePrivacyShare' : 'landing.notePrivacy')}
            </li>
          </ul>
        </div>
        <div className="landing__art">
          <DemoSkeleton />
          <HeroArcs />
        </div>
      </section>

      {hasDataset && (
        <section className="landing__dataset sheet" aria-label={t('landing.savedDataset')}>
          <h2 className="landing__dataset-title">{t('landing.savedDataset')}</h2>
          <DatasetBar dataset={dataset} baseName="trampovision" />
          <EvaluationReport
            records={dataset.records}
            videoId={null}
            scope="all"
            onScope={() => {}}
            baseName="trampovision"
            onGoTo={() => {}}
          />
        </section>
      )}
    </div>
  );
}
