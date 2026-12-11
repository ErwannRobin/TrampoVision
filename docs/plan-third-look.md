# Plan: a third look (RePoGen) merged with the second look

Status: **plan, not started**. Written 2026-12-11. Builds on the second look (`src/analysis/refinePose.ts`, `src/pose/fusion.ts`,
PR #68) and on the pose benchmark (`make pose-bench`, PR #81, results in `docs/pose-bench.md` once merged).

## Why

The second look reads the doubtful frames of MediaPipe again with RTMPose-x and merges the two readings with a path search
(`fusePoseTracks`). Where the two disagree by more than `agreeTorso` (0.2 torso lengths), the path search has to pick one of them from
plausibility and motion alone: there is no third opinion.

The pose benchmark suggests the models make their big mistakes on different frames. On 1,622 person boxes of 8 clips, scored against
RTMPose-x (flip test):

|                               | PCK@.1 all | PCK@.1 upside down (26 boxes) | boxes grossly wrong\* |
| ----------------------------- | ---------: | ----------------------------: | --------------------: |
| ViTPose-B                     |       97.0 |                          84.5 |                     2 |
| ViTPose-S RePoGen             |       96.3 |                          85.1 |                     4 |
| RTMPose-m                     |       98.5 |                          90.9 |                     3 |
| per-joint median of the three |       98.2 |                      **94.8** |                 **0** |

\* median joint error over 20 % of the box size. **No box was grossly wrong for two models at once.**

RePoGen is the natural third reader:

- **Different family**: a ViT with heatmaps, trained on COCO plus synthetic rare poses. RTMPose-x is a CNN with SimCC, trained on
  Halpe26. Errors of models trained apart are less correlated than RTMPose-m's are with RTMPose-x's.
- **Trained for the frames the second look reads**: upside down, tucked, unusual views. Upside down it misses 1.2 % of points against
  ViTPose-B's 7.9 %.
- **Cheap next to the second look**: 19.8 ms a box on WebGPU and 213 ms on WebAssembly, against 71 and 1,321 ms for RTMPose-x. It can
  read the same boxes, so no detector run is added. The file is 97 MB.

What the numbers do **not** show: that a three-way merge beats the two-way one. The benchmark's reference _is_ RTMPose-x, so it cannot
score a merge that contains it, and the upside-down sample is 26 boxes. Phase 4 measures that, and decides.

## Design

### The passes

1. **First pass**, MediaPipe on every frame: unchanged. It alone gives the 3D landmarks (the twist).
2. **Second pass**, RTMPose-x on the doubtful frames (`checkPose`): unchanged. `readAgain` already finds a box for every such frame
   (the first model's box, a guessed box from the flight, or the detector's).
3. **Third pass**, RePoGen **on the same boxes** (`BoxPoseEstimator.detectInBoxes`). Two modes, both kept for the measurement:
   - `tiebreak` (default candidate): only the frames where the first and second readings disagree (`poseGap > agreeTorso`) or where
     the second found nobody. Fewest reads.
   - `checked`: every frame the second look reads. Lets a three-way average smooth the agreeing frames too.

### The merge: from two readings a frame to N

`fusePoseTracks` takes `first` + `second` today. It becomes N sources, the first one still the anchor:

```ts
interface FusionSource {
  poses: (Keypoint[] | null)[];
  joints: readonly number[]; // the landmarks it gives (RePoGen: COCO 17, no heels or toes)
  scale: ScoreScale; // its scores put on the common scale
  price: number; // small preference between sources (the second's secondPrice today)
}
interface FusionInput {
  first: (Keypoint[] | null)[];
  firstWorld?: (WorldPoint[] | null)[];
  extra: FusionSource[]; // [RTMPose-x] today, [RTMPose-x, RePoGen] with the third look
  checked: ArrayLike<number>;
}
```

Candidates of a checked frame, before the path search:

- Readings are grouped by agreement (`poseGap ≤ agreeTorso`, pairwise). A group of two or three is **one candidate**: the per-joint
  blend of its members (each joint from the members that give it, weighted by score), at the cost of its plausibility, **minus an
  agreement bonus** (new option `agreeBonus`) so that two models that agree outweigh one that disagrees: the 2-against-1 vote.
- Readings left alone stay candidates of their own, as today (`unary + price`).
- The 3D landmarks follow the candidate only when the first reading is in it (as today).
- `counts` grows a `third` / `agreed3` / `outvoted` breakdown for the notice and the logs.

**Must hold**: with `extra = [second]` the result is **identical** to today's `fusePoseTracks` (a regression test over the existing
fusion tests and an `eval-fusion` replay of the saved sample analyses, byte for byte).

### Score scale

Each model's scores mean different things (`ScoreScale`). Raw score quantiles over the benchmark boxes (all people, not only athletes):

|           |  p05 |  p25 |  p50 |  p90 |
| --------- | ---: | ---: | ---: | ---: |
| RTMPose-x | 0.13 | 0.53 | 0.73 | 0.87 |
| RePoGen   | 0.05 | 0.51 | 0.80 | 0.94 |

RTMPose's scale is `{ zero: 0.2, one: 0.6 }`. RePoGen's is set the same way in phase 0, from the athletes' joints only (its 0.4 on
the common scale must drop about the same share of joints as RTMPose's does, about 2 %).

### Setting

Under Settings → Second look: a sub-switch _Also read them with RePoGen (third look)_, off by default and disabled while the second look
is off, remembered as `trampovision.third`. The library batch ("best" mode, `App.tsx`) turns it on only if phase 4 says so. The notice
after the analysis says how many frames the third reading decided. Four languages (en, fr, de, ja).

## Phases

Each phase ends with `make check` green and a commit on the feature branch; the PR is opened after phase 2 as a draft.

| #   | Phase                                  | Main files                                                                                                                        | Done when                                                                                                                     |
| --- | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| 0   | **Score scale of RePoGen**             | `fusion.ts` (`REPOGEN_SCALE`), a one-off script over `make pose-bench` captures of the athletes                                   | scale chosen and written down with its numbers                                                                                |
| 1   | **N-source merge**                     | `pose/fusion.ts`, `fusion.test.ts`                                                                                                | two-source output identical to today; tests of the vote (2 agree vs 1 flipped, 3 agree, all disagree, joint sets that differ) |
| 2   | **Third pass**                         | `analysis/refinePose.ts` (`third?: OnnxEngine`, `thirdMode`), `readAgain` returns the boxes it read, `refinePose.test.ts`         | a fake third model in tests; the real one runs in headless Chrome on a sample clip; RePoGen loaded only when asked            |
| 3   | **Offline replay with three readings** | `scripts/fusion-eval.ts` (`THIRD=`), saved analyses of the 4 sample clips read on every frame by MediaPipe, RTMPose-x and RePoGen | `make eval-fusion FIRST= SECOND= THIRD=` prints the two-way and three-way merges side by side                                 |
| 4   | **Measure and decide (gate)**          | none; numbers into this file                                                                                                      | the go/no-go below is answered                                                                                                |
| 5   | **Setting, notice, translations**      | `App.tsx`, `SettingsDialog.tsx`, `Landing.tsx` if the switch is there, `i18n/messages/*/chrome.ts`, `ui/types.ts`                 | the switch works in headless Chrome; screenshots in 4 languages                                                               |
| 6   | **Docs and PR**                        | `README.md` (second look section), `docs/pose-bench.md` link, this file's status                                                  | PR ready for review                                                                                                           |

### Phase 4: the gate

Compared **inside one run** of each sample clip (two runs of one clip differ too much, see the second look notes): first pass alone,
two-way merge, three-way merge (`tiebreak` and `checked`). Label-free, from `checkPose` and the rotation checks of `eval-fusion`:

- **Go** when, on the 4 sample clips together, the three-way merge (either mode) has: no more flips and no more doubtful flights than
  the two-way merge; fewer of at least one of the two; no new jump that the two-way merge did not have (the bogus long flight of
  the broadcast clip is the known trap); and the third pass costs at most 25 % of the second pass's time.
- **No-go**: phases 5 and 6 are dropped. Phase 1 is kept only if it simplifies `fusion.ts`; otherwise the branch is closed and the
  numbers stay in this file.
- Either way, the frames where the three disagree most are saved as a filmstrip (`pose-eval`'s sheet) and looked at: label-free checks
  reward plausible bodies, not right ones.

## Handoff: starting cold on another machine

Everything below was true at commit `071464b` (main, 2026-12-11). Line numbers drift: search for the names.

### Setup

```sh
git switch -c feat/third-look --no-track origin/main   # see "Git" below: no tracking of main
make install                                           # npm ci + fetch-assets (MediaPipe, YOLOX, RTMPose-m/x, ViTPose-B)
npm i --no-save playwright-core                        # the headless Chrome harnesses; Google Chrome must be installed (CHROME_PATH elsewhere than macOS)
```

**Inputs** (none of them are in git: `public/models/*.onnx`, `video-sample/` and `eval/` are ignored).

| What                                                                                                                                                                  | Where from                                                                                                                                                                                                                                                                                                                                                                               |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `public/models/vitpose_small_repogen.onnx` (97 MB)                                                                                                                    | **not** fetched by `fetch-assets`. Either download it from the asset host: `<VITE_ASSET_BASE_URL>/models/vitpose_small_repogen.onnx` (the production asset base: the review Worker's URL + `/assets/`, set as `VITE_ASSET_BASE_URL` in the Vercel project; the file is there), or rebuild it with `scripts/export-repogen.py` (the commands are at the top of the script; needs PyTorch) |
| The 4 sample clips and their MediaPipe analyses (`video-sample/<name>.mp4`, `<name>.pose.json`; names `portrait`, `landscape`, `synchro`, `dong-dong-2011-landscape`) | asset host, `<base>/samples/<name>.mp4` and `.pose.json` (list: `<base>/samples/index.json`). The `.pose.json` files were made by `npm run precompute-samples` with the app's default settings                                                                                                                                                                                           |
| Trampoline-AQA clips (`video-sample/Trampoline-AQA/Trampoline-AQA/{7,41,96,168}.mp4`)                                                                                 | local copy of the Trampoline-AQA dataset on the original machine only. Optional: `make pose-bench` skips them when absent, so phase 0 numbers then come from the 4 samples                                                                                                                                                                                                               |
| PR #81 (`make pose-bench`, `src/pose/bench/`)                                                                                                                         | needed by phase 0. Merge it first, or branch from `feat/pose-bench`                                                                                                                                                                                                                                                                                                                      |

### Code map

| Where                                                                                                                 | What it does today                                                                                                                                                                                 | What changes                                                                                                   |
| --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `src/pose/fusion.ts` `FusionInput` (~l.105), `fusePoseTracks` (~l.280), candidates `options_` (~l.300)                | two readings a frame: averaged when `poseGap ≤ agreeTorso`, else both offered to the path search (`secondPrice` on the second)                                                                     | phase 1: N sources (see Design)                                                                                |
| `src/pose/fusion.ts` `RTMPOSE_SCALE`, `onScale` (~l.34)                                                               | score scales                                                                                                                                                                                       | phase 0: add `REPOGEN_SCALE`                                                                                   |
| `src/pose/fusion.ts` `FUSED_FROM`, `FusedTrack.counts`                                                                | where each frame comes from (`Uint8Array`, also read by the UI and the exports)                                                                                                                    | add values for "third" and "agreed by three"; check every reader of `from` (`grep -rn FUSED_FROM src scripts`) |
| `src/analysis/refinePose.ts` `readAgain` (~l.210)                                                                     | per chosen frame: guide boxes → `findPeople` only for guessed boxes → `detectInBoxes(source, boxes)` → readings kept per athlete; a reading alone needs `MIN_ALONE_SCORE` 0.45 (raw RTMPose score) | phase 2: a second estimator reads the **same `boxes`** right after; its own alone threshold on its own scale   |
| `src/analysis/refinePose.ts` `refinePoseTracks` (~l.273), fuse call (~l.329), `RefineOptions` (~l.24), `RefineReport` | loads RTMPose-x on demand, runs `readAgain`, fuses, logs `[pose] second look …`                                                                                                                    | `third?: OnnxEngine`, `thirdMode?: 'tiebreak' \| 'checked'`, report and log the third pass                     |
| `src/App.tsx` ~l.295 (`trampovision.second`), ~l.856 (`best` = library batch), ~l.924–955 (the call, the notice)      | the second look switch and its notice                                                                                                                                                              | phase 5: `trampovision.third`, pass `third` when on, notice text                                               |
| `src/ui/chrome/SettingsDialog.tsx` ~l.394 (`setup.second` block), `src/ui/Landing.tsx` ~l.191 (`setup.secondSwitch`)  | the switch in Settings and on the first screen                                                                                                                                                     | phase 5: sub-switch in Settings only (the first screen stays simple)                                           |
| `src/ui/types.ts` ~l.22 (`pass?: 'second'`)                                                                           | progress label                                                                                                                                                                                     | `pass?: 'second' \| 'third'` if the third pass gets its own progress                                           |
| `src/i18n/messages/{en,fr,de,ja}/chrome.ts` `app.secondLook`, `setup.secondSwitch`                                    | texts                                                                                                                                                                                              | new keys in all four files (a test fails when a language lacks a key)                                          |
| `scripts/fusion-eval.ts`                                                                                              | replays check + merge from two saved analyses; prints doubts, flips, rotating, clean flights                                                                                                       | phase 3: `THIRD=`                                                                                              |
| `scripts/precompute-samples.mjs`                                                                                      | drives the real app headless and saves "Save analysis (JSON)"                                                                                                                                      | phase 3: base of the export harness (add a pose-engine choice)                                                 |

### Phase recipes

**Phase 0, score scale.** Run `make pose-bench CACHE=eval/pose-bench-gpu.json` (or reuse the cache). Take the raw scores of RTMPose-x
and RePoGen on the **first box** of each frame (the athlete, mostly), joint by joint. RTMPose's scale `{zero: 0.2, one: 0.6}` puts the
0.4 of the analysis (common scale) at raw 0.36, which drops about 2 % of its athlete joints: pick RePoGen's `zero`/`one` so that the
same 2 % drop out and its median lands where RTMPose-x's does on the common scale. Write both quantile tables into this file.

**Phase 1, N-source merge.** Keep `fusePoseTracks(input)` accepting today's shape (`second`, `secondJoints`, `secondScale`) and map
it to `extra: [ … ]`, so `refinePose.ts` and `fusion-eval.ts` keep working unchanged until phases 2 and 3. Tests to add to
`src/pose/fusion.test.ts` (synthetic poses, as the existing tests build them):

1. Two sources: every existing test passes untouched; plus a property test that random two-source inputs give exactly the old output
   (copy today's function into the test file as the oracle before changing it).
2. Three agree → one blended candidate, `from` = agreed by three, 3D kept from the first.
3. First flipped (head where the feet are), second and third agree → the path takes the blend of second + third; `outvoted` = 1.
4. Second flipped, first and third agree → blend of first + third, 3D kept.
5. All three disagree → three candidates; the motion term decides (same as today with one more option).
6. Third gives no heel/toe (COCO 17): the blend takes those joints from the readings that have them, at their score (not lowered).
7. Third missing on a frame (not asked in `tiebreak` mode) → same result as two sources on that frame.
8. Two wrong readings that agree with each other but jump from the neighbours by a flip → the motion cost still rejects them
   (the risk named below; tune `agreeBonus` so this test and test 3 both pass).

**Phase 2, third pass.** In `readAgain`, after `const read = … detectInBoxes(source, boxes)`: for `checked`, call the third estimator
on the same `boxes`; for `tiebreak`, only on the boxes whose athlete has a first reading that the second reading does not agree with
(`poseGap(first, second, torso, minVisibility) > agreeTorso`, both on the common scale) or no second reading. Return
`{ second, third }`. Load the third model on demand like the second (`createOnnxEstimator('vitpose-repogen')`), and only when asked:
a run without it must not download its 97 MB. Tests: `refinePose.test.ts` already fakes an estimator (`createEstimator`); add a fake
third and check which frames it is asked for in each mode.

**Phase 3, exports and replay.** `fusion-eval` needs, per clip, saved analyses **with the same stride and the same frame count**:
MediaPipe (the `.pose.json` samples), RTMPose-x on every frame and RePoGen on every frame. The pose engine is chosen in the app under
Settings → Analysis → Experimental → Pose model (advanced mode, `trampovision.advanced = 'on'`); it is React state, **not** stored, so
the harness has to pick it in the UI after load. Keep every other setting the samples' (motion detector, stride); write them next to
the results. Then `make eval-fusion FIRST=… SECOND=… THIRD=…` prints, side by side: first alone, two-way, three-way `tiebreak`,
three-way `checked`.

**Phase 4, measure.** Read the numbers of the gate from that output, and time the passes in the app (headless Chrome, WebGPU flags as
in `scripts/pose-bench.ts`; WebAssembly too). Save filmstrips of the 10 frames where the three readings disagree most (`make
pose-eval … SHEET=`) and look at them before deciding.

### Reference numbers (second look, PR #68, two-way merge against the first pass, same run)

| Clip                     | Before → after                                                                                                        |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| portrait                 | flips 13 → 0, clean flights 2/5 → 5/5                                                                                 |
| landscape                | athlete frames 703 → 902, flight frames 489/552 → 697/698, clean 0/4 → 2/5, twist found 25 → 60 %                     |
| synchro                  | athlete 2 flips 80 → 0; a real −0.98 somersault found (10.2–11.7 s, checked on the video)                             |
| broadcast (not a sample) | more somersaults, crossCheck doubts 100 → 60 %, one bogus 3.7 s flight (fixed since by the max flight length, PR #69) |

The three-way merge has to keep these and do better on what is left.

### Gotchas

- **Git**: `push.default` is `upstream` on the original machine. A branch made from `origin/main` with tracking pushes **to main**.
  Branch with `--no-track` and push with an explicit refspec: `git push -u origin feat/third-look:feat/third-look`.
- **Local tests**: `.env` sets `VITE_REVIEW_API_URL`, and two tests (`src/sync/share.test.ts`, `src/ui/live/render.test.ts`) then fail
  on main already. Run `VITE_REVIEW_API_URL= make check`. CI has no `.env`.
- **Production service**: the dev server talks to the production review Worker unless started with `VITE_REVIEW_API_URL=
VITE_REVIEW_INGEST_TOKEN=`. The harnesses do that; a hand-started server must too. Never click verdict buttons against it.
- **Models in dev**: start servers with `VITE_ASSET_BASE_URL=` so models come from `public/models` (a model missing there 404s).
- **Headless Chrome**: WebGPU needs `--enable-unsafe-webgpu --ignore-gpu-blocklist`; `<video>` only plays in a real headless Chrome
  (playwright-core + Google Chrome), not in the Claude-in-Chrome tab (it reports `document.hidden`).
- **Vite reloads**: editing a repo file while a capture runs reloads the page and kills it. Concurrent dev servers sharing
  `node_modules/.vite` reload each other when a late dynamic import (onnxruntime-web) is discovered. One capture at a time, or a
  separate `cacheDir`.
- **Runs differ**: two runs of the same clip differ a lot (athlete frames 698 vs 552 on landscape). Compare variants **inside one run**,
  from the same saved analyses, never across runs.
- **Worktrees**: never `make check` in a worktree whose `node_modules` is a symlink to the main one: `npm ci` empties it.
- **Formatting**: a hook runs Prettier on edited files; files written through the shell need `npm run format` before committing.

### Decisions left to the implementer

- The value of `agreeBonus` (phase 1 tests 3 and 8 bound it), and whether a three-way blend weights by score or equally.
- `tiebreak` or `checked` as the default (phase 4 decides; `tiebreak` if they tie, it is cheaper).
- Whether the library batch (`best`) uses the third look (only on a go).

## Risks

- **The merge is the delicate part.** Three candidates and their blends make more paths; an agreement bonus that is too strong lets
  two wrong readings that happen to agree (both flipped on the same frame) win. The benchmark says that is rare (0 of 1,622 boxes),
  but a doubtful frame is not an average frame.
- **Joint sets**: RePoGen has no heels or toes; the blend must not lower the score of a foot point just because RePoGen lacks it.
- **Time and download**: about +25 % on top of the second look on WebAssembly, +97 MB the first time.
- **No ground truth**: every number here is agreement or plausibility. Hand-labelled flight frames would settle it, and are out of
  scope.
- **The second look's own open issues** (no max flight length on the broadcast clip, WASM speed on phones) are not fixed here.

## Cost estimate in tokens

Tokens are what the agent reads and writes over the work. Every turn re-reads the conversation so far, so the total is roughly turns
× average context; most of it is prompt-cache reads, much cheaper than fresh input. The estimate assumes one fresh session a phase,
started from this file (about 30 k tokens of context at the start, 80 to 100 k on average), and a pace judged (not measured) from the
sessions that built the second look and the pose benchmark. Uncertainty ±50 %.

| #   | Phase                                                              |    Turns |                Total processed | of which output |
| --- | ------------------------------------------------------------------ | -------: | -----------------------------: | --------------: |
| 0   | Score scale                                                        |        8 |                          0.5 M |             5 k |
| 1   | N-source merge                                                     |       30 |                          2.7 M |            25 k |
| 2   | Third pass                                                         |       25 |                          2.2 M |            20 k |
| 3   | Replay with three readings (headless Chrome exports: the heaviest) |       35 |                          3.5 M |            15 k |
| 4   | Measure and decide                                                 |       30 |                          3.0 M |            10 k |
| 5   | Setting, notice, 4 languages                                       |       25 |                          2.2 M |            15 k |
| 6   | Docs and PR                                                        |       12 |                          1.0 M |             8 k |
|     | **Total**                                                          | **~165** | **~15 M** (≈ 90 % cache reads) |      **~100 k** |

- **Up to the gate** (phases 0 to 4): about **12 M** tokens. A no-go stops there.
- **Cheapest useful slice**: phases 0, 1 and 3, then the offline half of phase 4 (no in-app third pass): about **8 M** tokens. It
  answers the gate's question from saved analyses before any app code is written. **Recommended first step.**
- Cost drivers: headless Chrome runs of whole clips (long logs, waits), and reloading `fusion.ts` / `refinePose.ts` (about 750 lines
  together). Keeping each phase in its own session and the logs filtered keeps the average context down.
