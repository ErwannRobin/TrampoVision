/**
 * Benchmarks the top-down pose models on real clips: every model reads the same person boxes of the same frames in a headless Chrome
 * (WebGPU, or WebAssembly with CPU=1), and is scored against RTMPose-x (flip test), the strongest model the app has. Prints Markdown:
 * agreement with the reference (PCK at 5/10/20 % of the box size, mean error, left/right swaps, missed points) for all boxes, by the
 * body's orientation (upright, sideways, upside down) and per clip, then the speed of every model.
 *   make pose-bench                                     the default clips (below), WebGPU, 5 frames a second, 2 people a frame
 *   make pose-bench CPU=1 RATE=1 CLIPS=video-sample/portrait.mp4    the speed without a GPU (as on a phone without WebGPU)
 *   make pose-bench CACHE=eval/pose-bench.json          keep the models' output; a second run only scores it again
 *   make pose-bench MODELS=rtmpose-x,vitpose-repogen    the reference first, then the models to score
 * Default clips: the four samples of video-sample/ and, when present, four clips of the Trampoline-AQA set
 * (video-sample/Trampoline-AQA/Trampoline-AQA/{7,41,96,168}.mp4). Results of 2026-12-11: docs/pose-bench.md.
 * Needs Google Chrome (CHROME_PATH elsewhere) and `npm i --no-save playwright-core` (a warm cache needs neither).
 */
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BenchCapture } from '../src/pose/bench/score';
import { formatScores, scoreCapture, speeds } from '../src/pose/bench/score';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const args = process.argv.slice(2);
const valued = new Set(['--rate', '--boxes', '--max', '--models', '--cache', '--seen']);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const aqa = join('video-sample', 'Trampoline-AQA', 'Trampoline-AQA');
const DEFAULT_CLIPS = [
  'video-sample/portrait.mp4',
  'video-sample/landscape.mp4',
  'video-sample/synchro.mp4',
  'video-sample/dong-dong-2011-landscape.mp4',
  ...['7', '41', '96', '168'].map((n) => join(aqa, `${n}.mp4`)),
];
const given = args.filter((a, i) => !a.startsWith('--') && !valued.has(args[i - 1] ?? ''));
const clips = (given.length ? given : DEFAULT_CLIPS.filter((c) => existsSync(resolve(root, c)))).map((c) =>
  resolve(root, c),
);
if (!clips.length) {
  console.error(
    'usage: pose-bench [clip.mp4...] [--cpu] [--rate hz] [--boxes n] [--max seconds] [--models ref,a,b] [--cache f.json]',
  );
  process.exit(2);
}
const rateHz = Number(flag('--rate') ?? 5);
const maxBoxes = Number(flag('--boxes') ?? 2);
const maxS = flag('--max') ? Number(flag('--max')) : undefined;
const preferGpu = !args.includes('--cpu');
const models = (flag('--models') ?? 'rtmpose-x,vitpose,vitpose-repogen,rtmpose').split(',');
const cachePath = flag('--cache');
const seen = flag('--seen') ? Number(flag('--seen')) : undefined;

const label = (c: string) => basename(c);

async function captureOrCache(): Promise<BenchCapture> {
  if (cachePath && existsSync(cachePath)) {
    const cached = JSON.parse(readFileSync(cachePath, 'utf8')) as BenchCapture;
    const sameClips = cached.clips.map((c) => c.clip).join() === clips.map(label).join();
    const sameModels = Object.keys(cached.backends).join() === models.join();
    if (
      sameClips &&
      sameModels &&
      cached.rateHz === rateHz &&
      cached.maxBoxes === maxBoxes &&
      cached.preferGpu === preferGpu
    )
      return cached;
    console.error('[pose-bench] the cache was made with other clips, models or settings; capturing again');
  }
  const capture = await captureInBrowser();
  if (cachePath) writeFileSync(cachePath, JSON.stringify(capture));
  return capture;
}

/** Runs the models in a headless Chrome served by the dev server. */
async function captureInBrowser(): Promise<BenchCapture> {
  let chromium: typeof import('playwright-core').chromium;
  try {
    ({ chromium } = await import('playwright-core'));
  } catch {
    console.error('[pose-bench] playwright-core is missing: run `npm i --no-save playwright-core`');
    process.exit(1);
  }
  // The browser cannot read a file of the disk: the clips are copied under the repo, where the dev server serves them.
  const servedDir = join(root, 'node_modules', '.pose-bench');
  mkdirSync(servedDir, { recursive: true });
  const served = clips.map((c, i) => {
    const name = `${i}-${label(c)}`;
    copyFileSync(c, join(servedDir, name));
    return `/node_modules/.pose-bench/${name}`;
  });
  const port = 5192;
  const server = spawn('npx', ['vite', '--port', String(port), '--strictPort'], {
    cwd: root,
    // No asset host: the models come from public/.
    env: { ...process.env, VITE_REVIEW_API_URL: '', VITE_REVIEW_INGEST_TOKEN: '', VITE_ASSET_BASE_URL: '' },
    stdio: 'ignore',
  });
  const stop = () => {
    server.kill();
    rmSync(servedDir, { recursive: true, force: true });
  };
  process.on('exit', stop);
  for (let i = 0; ; i++) {
    if (
      await fetch(`http://localhost:${port}`).then(
        (r) => r.ok,
        () => false,
      )
    )
      break;
    if (i > 60) throw new Error('the dev server did not start');
    await new Promise((r) => setTimeout(r, 500));
  }
  const chromePath = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const browser = await chromium.launch({
    executablePath: chromePath,
    headless: true,
    // Headless Chrome keeps WebGPU off unless asked.
    args: preferGpu ? ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'] : [],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.on('console', (msg) => {
      if (msg.text().startsWith('[pose-bench]')) console.error(msg.text());
    });
    await page.goto(`http://localhost:${port}/motion.html`);
    const capture = await page.evaluate(
      async ({ served, models, options }) => {
        // A plain `import(...)` here would be rewritten by vite-node before the function is sent to the browser.
        const load = new Function('p', 'return import(p)') as (p: string) => Promise<unknown>;
        const { runPoseBench } = (await load('/src/pose/bench/run.ts')) as {
          runPoseBench: (c: string[], m: string[], o: object) => Promise<BenchCapture>;
        };
        return runPoseBench(served, models, {
          ...options,
          onProgress: (clip: string, atS: number) =>
            console.log(`[pose-bench] ${clip.split('/').pop()} ${atS.toFixed(0)} s...`),
        });
      },
      { served, models, options: { rateHz, maxBoxes, preferGpu, maxS } },
    );
    capture.clips.forEach((c, i) => (c.clip = label(clips[i])));
    return capture;
  } finally {
    await browser.close();
    stop();
  }
}

const capture = await captureOrCache();
const [reference] = models;
const delegates = Object.values(capture.backends).map((b) => b.delegate);
console.log(
  `${capture.clips.length} clips, ${capture.rateHz} frames/s, up to ${capture.maxBoxes} people a frame, on ${[...new Set(delegates)].join('/')}; reference ${reference}\n`,
);
console.log(formatScores(scoreCapture(capture, { reference, seen })));
const speed = speeds(capture);
console.log('\n| model | engine | ms/box (median) |\n|---|---|--:|');
for (const [model, ms] of Object.entries(speed.models))
  console.log(`| ${model} | ${capture.backends[model]?.engine ?? ''} | ${ms.toFixed(1)} |`);
console.log(`| person detector (YOLOX-s) | | ${speed.detectorMs.toFixed(1)} per frame |`);
