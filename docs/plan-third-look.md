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
