# Pose model benchmark

`make pose-bench` (`scripts/pose-bench.ts`, `src/pose/bench/`) runs the top-down pose models on real clips in a headless Chrome. Every
model reads the **same person boxes** of the same frames (found once per frame by YOLOX-s), so the pose models are compared on the same
people and the detector's misses count against none of them. MediaPipe is left out: it finds people itself and cannot be given boxes.

**What the scores mean.** There are no hand-made labels. Each model is scored against **RTMPose-x with the flip test** (the strongest
model the app has, the one the second look uses), so a score is _agreement with RTMPose-x_, not accuracy:

- **PCK@.05 / .1 / .2**: share of points within 5, 10 and 20 % of the box size (square root of the box area) of RTMPose-x's point.
- **mean error**: mean distance to RTMPose-x's point, as a share of the box size (each capped at 1).
- **swapped %**: share of boxes read left for right (the mirrored pairing of the limbs fits RTMPose-x much better than the direct one).
- **missed %**: share of points the model scores under 0.3 although RTMPose-x sees them.
- Only points RTMPose-x scores 0.5 or more are scored, and only boxes where it sees both shoulders and both hips. The boxes are split
  by the body's orientation in RTMPose-x's reading: shoulders → hips within 45° of upright, of upside down, or between (sideways).

**Bias.** RTMPose-m was trained on the same data (Halpe26) as the reference, so it is favoured. The fair comparison is RePoGen against
ViTPose-B (same architecture, same decoder).

## Results (2026-12-11)

Apple M5, Google Chrome headless, ONNX Runtime Web. Commit with the RePoGen engine: `071464b`.

### Agreement with RTMPose-x (WebGPU)

8 clips: the four samples (`portrait`, `landscape`, `synchro`, `dong-dong-2011-landscape`) and Trampoline-AQA `7`, `41`, `96`, `168`;
5 frames a second, up to 2 people a frame, 1,622 boxes scored.

```
make pose-bench CACHE=eval/pose-bench-gpu.json
```

| subset                        | boxes | model           | PCK@.05 | PCK@.1 | PCK@.2 | mean error | swapped % | missed % | ms/box |
| ----------------------------- | ----: | --------------- | ------: | -----: | -----: | ---------: | --------: | -------: | -----: |
| all                           |  1622 | vitpose         |    80.7 |   97.0 |   99.2 |      0.037 |       0.4 |      0.8 |   30.5 |
| all                           |  1622 | vitpose-repogen |    78.9 |   96.3 |   99.2 |      0.038 |       0.4 |      0.6 |   19.8 |
| all                           |  1622 | rtmpose         |    91.2 |   98.5 |   99.6 |      0.023 |       0.3 |      0.2 |   15.8 |
| upright                       |  1534 | vitpose         |    81.4 |   97.6 |   99.6 |      0.035 |       0.3 |      0.5 |   30.6 |
| upright                       |  1534 | vitpose-repogen |    79.1 |   96.8 |   99.5 |      0.036 |       0.1 |      0.5 |   19.8 |
| upright                       |  1534 | rtmpose         |    91.6 |   98.7 |   99.7 |      0.023 |       0.2 |      0.2 |   15.9 |
| sideways                      |    62 | vitpose         |    74.0 |   88.3 |   94.0 |      0.060 |       3.2 |      3.7 |   30.0 |
| sideways                      |    62 | vitpose-repogen |    76.3 |   89.8 |   95.0 |      0.060 |       4.8 |      2.4 |   19.5 |
| sideways                      |    62 | rtmpose         |    88.7 |   96.4 |   98.9 |      0.030 |       1.6 |      0.4 |   15.6 |
| inverted                      |    26 | vitpose         |    56.4 |   84.5 |   92.7 |      0.075 |       0.0 |      7.9 |   30.3 |
| inverted                      |    26 | vitpose-repogen |    69.2 |   85.1 |   91.8 |      0.065 |       7.7 |      1.2 |   19.8 |
| inverted                      |    26 | rtmpose         |    75.9 |   90.9 |   96.6 |      0.041 |       3.8 |      0.3 |   15.9 |
| clip:168                      |   145 | vitpose         |    66.4 |   96.3 |   99.6 |      0.043 |       0.0 |      1.2 |   30.5 |
| clip:168                      |   145 | vitpose-repogen |    70.8 |   97.9 |   99.8 |      0.039 |       0.0 |      0.7 |   19.8 |
| clip:168                      |   145 | rtmpose         |    93.0 |   99.5 |   99.6 |      0.025 |       0.0 |      0.9 |   15.8 |
| clip:41                       |   173 | vitpose         |    77.7 |   97.7 |   99.3 |      0.035 |       0.6 |      0.6 |   31.1 |
| clip:41                       |   173 | vitpose-repogen |    79.5 |   98.2 |   99.0 |      0.035 |       0.6 |      0.4 |   20.0 |
| clip:41                       |   173 | rtmpose         |    94.7 |   98.3 |   99.4 |      0.018 |       0.0 |      0.0 |   16.0 |
| clip:7                        |   251 | vitpose         |    85.0 |   96.0 |   99.6 |      0.036 |       0.4 |      0.4 |   31.0 |
| clip:7                        |   251 | vitpose-repogen |    83.8 |   96.1 |   99.4 |      0.036 |       0.4 |      0.2 |   19.9 |
| clip:7                        |   251 | rtmpose         |    95.7 |   98.7 |   99.2 |      0.020 |       0.8 |      0.0 |   16.0 |
| clip:96                       |   169 | vitpose         |    79.6 |   99.0 |  100.0 |      0.035 |       0.0 |      0.0 |   30.8 |
| clip:96                       |   169 | vitpose-repogen |    69.4 |   96.8 |   98.5 |      0.043 |       0.0 |      0.2 |   19.8 |
| clip:96                       |   169 | rtmpose         |    82.2 |   99.9 |  100.0 |      0.031 |       0.0 |      0.0 |   15.8 |
| clip:dong-dong-2011-landscape |   163 | vitpose         |    81.2 |   94.0 |   97.3 |      0.045 |       1.2 |      2.6 |   29.7 |
| clip:dong-dong-2011-landscape |   163 | vitpose-repogen |    76.9 |   94.5 |   97.4 |      0.047 |       1.2 |      2.1 |   19.1 |
| clip:dong-dong-2011-landscape |   163 | rtmpose         |    89.3 |   97.9 |   99.0 |      0.028 |       1.2 |      0.9 |   15.1 |
| clip:landscape                |   357 | vitpose         |    75.2 |   98.3 |   99.8 |      0.037 |       0.0 |      0.1 |   29.5 |
| clip:landscape                |   357 | vitpose-repogen |    72.9 |   95.1 |  100.0 |      0.039 |       0.0 |      0.0 |   19.5 |
| clip:landscape                |   357 | rtmpose         |    88.0 |   98.1 |  100.0 |      0.025 |       0.0 |      0.0 |   15.8 |
| clip:portrait                 |    98 | vitpose         |    85.7 |   94.8 |   98.5 |      0.036 |       0.0 |      1.5 |   29.5 |
| clip:portrait                 |    98 | vitpose-repogen |    87.5 |   95.9 |   99.1 |      0.033 |       0.0 |      1.1 |   19.5 |
| clip:portrait                 |    98 | rtmpose         |    92.7 |   97.2 |   99.7 |      0.021 |       0.0 |      0.1 |   15.7 |
| clip:synchro                  |   266 | vitpose         |    90.0 |   97.4 |   99.0 |      0.032 |       0.8 |      1.2 |   33.3 |
| clip:synchro                  |   266 | vitpose-repogen |    89.3 |   97.4 |   99.2 |      0.032 |       1.1 |      1.0 |   23.6 |
| clip:synchro                  |   266 | rtmpose         |    95.0 |   98.5 |   99.5 |      0.019 |       0.4 |      0.0 |   19.8 |

### Speed, milliseconds per person box (median)

WebGPU from the run above. WebAssembly (CPU, no GPU, as on a phone without WebGPU) on the portrait clip, 1 frame a second, 1 person:

```
make pose-bench CPU=1 RATE=1 BOXES=1 CLIPS=video-sample/portrait.mp4 CACHE=eval/pose-bench-cpu.json
```

| model                                    | file   | WebGPU | WebAssembly |
| ---------------------------------------- | ------ | -----: | ----------: |
| RTMPose-x 384×288, flip test (reference) | 200 MB |   71.4 |       1,321 |
| ViTPose-B                                | 344 MB |   30.5 |         650 |
| ViTPose-S RePoGen                        | 97 MB  |   19.8 |         213 |
| RTMPose-m                                | 56 MB  |   15.8 |          82 |
| person detector YOLOX-s (per frame)      | 36 MB  |   23.1 |         511 |

## What it says

- **RePoGen against ViTPose-B: RePoGen is the better ViTPose.** Same agreement upright (PCK@.1 96.8 vs 97.6 %) and sideways
  (89.8 vs 88.3 %), 1.5× faster on WebGPU, 3× faster on WebAssembly, a file 3.5× smaller. Upside down, it misses far fewer points
  (1.2 vs 7.9 %) and its points are tighter (PCK@.05 69 vs 56 %), as its training on rare poses promises.
- **It does not beat RTMPose-m**, which agrees more with RTMPose-x everywhere and is faster still. Part of that is the bias above.
- **Upside down is thinly sampled**: 26 boxes, because RTMPose-x must itself see both shoulders and hips for a box to count, which leaves
  out the hardest flight frames. RePoGen swapped left and right in 2 of these 26 boxes, ViTPose-B in none: too few to tell.

## Next

To decide on the rare poses: label the flight frames by hand, or compare the engines through the app's own label-free pose check on
exported analyses (`make eval-fusion`).
