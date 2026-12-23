# Ultra mode

A slow, thorough reading of a filmed routine, in the browser, with no server. For computers: several minutes a clip.

## How it works (`src/ultra/`)

1. **Scan** (`scan.ts`, `camera.ts`): in every frame, people and things (YOLOX-s, any class: an athlete upside down is rarely "a person"), the camera's shift, and what moves once that shift is taken out.
2. **Track** (`track.ts`): the one path through the clip that bounces, then worked out again flight by flight: between two contacts it is a parabola, with the same gravity every time. People who stay where they are (judges, coaches, photographers) are noted, to be left out.
3. **Read** (`readPose.ts`): pose models fail on people upside down. So the picture is turned: 8 ways up with RTMPose-m, then the best ones with RTMPose-x in a window that stands the trunk up, mirrored too. A folded body gets a narrower window as well.
4. **Read again** (`refine.ts`), twice: doubtful frames are read where the frames around put the athlete. A reading whose colours are not the athlete's (spotters, judges) is dropped.
5. **Decode** (`decode.ts`):
   - somersaults (`turns.ts`): for each flight, the cost of every number of turns. In the air the rotation never turns back, and it quickens as the body folds;
   - contacts: the lowest points of the path;
   - half twists (`twist.ts`): for each flight, the cost of every count from 0 to 8, with the left/right mix-ups of the model allowed for (`sides.ts`);
   - the whole routine at once: an athlete leaves facing the way they landed, twists the same way round every time, and forward skills mostly carry an odd count of half twists, backward ones an even count;
   - position: hip and knee at the most closed moment that lasts.

This replaces the "third look" of `plan-third-look.md`: turning the picture does more than a model trained on turned people.

## Checking it

The clips and models are not in git (see `video-sample/` and `public/models/`). In Node, on the CPU:

```sh
npx vite-node scripts/ultra/scan.ts video-sample/library/<id>.mp4   # eval/ultra/<id>.scan.json
npx vite-node scripts/ultra/read.ts <id>                            # eval/ultra/<id>.read.json, the slow part
npx vite-node scripts/ultra/decode.ts <id> ...                      # prints the routine, instant
```

`eval/ultra/finals.json` holds the official difficulty (D) and time of flight of the Paris 2024 finals, by clip id: `{"<id>": {"D": 18, "T": 17.59, "name": "…"}}`. The D worked out from the skills read must equal it.

### Results so far

Paris 2024 finals (25 frames a second, television pictures), D worked out from the skills read against the official one. A right total does not prove that each skill is right, but one wrong skill nearly always shows.

| Clip                                     | Skills read          | D read | Official D | Unseen before |
| ---------------------------------------- | -------------------- | ------ | ---------- | ------------- |
| Wang Zisai `v-c09f2b9f8ba9`              | 10                   | 18.0   | 18.0       | no            |
| Zak Perzamanos `v-1bccda2f93d3`          | 10                   | 18.5   | 18.5       | no            |
| Pierre Gouzou `v-0cc170bdab2f`           | 10                   | 17.1   | 17.1       | no            |
| Bryony Page `v-1edac387b5c6`             | 9 (the first is cut) | 13.0   | 15.0       | no            |
| Zhu Xueying `v-88652f62302a`             | 10                   | 14.4   | 14.4       | yes           |
| Yan Langyu `v-7b31b453b215`              | 10                   | 17.8   | 17.8       | yes           |
| Viyaleta Bardzilouskaya `v-cb66f06a592f` | 10                   | 14.4   | 14.4       | yes           |
| Anzhela Bladtceva `v-6f071b1399cc`       | 10                   | 14.4   | 14.4       | yes           |
| Gabriel Albuquerque `v-f1d0967a54ce`     | 10                   | 18.0   | 18.0       | 17.7 at first |
| Maddie Davidson `v-c8d1b4979880`         | 10                   | 14.0   | 14.0       | 13.8 at first |
| Ivan Litvinovich `v-407a4389e911`        | 10                   | 18.4   | 18.4       | 18.2 at first |
| Ángel Hernández `v-0c375b5f5776`         | 10                   | 17.8   | 16.0       | see below     |
| Sophiane Méthot `v-807f8e6e80d4`         | 10                   | 14.8   | 15.0       | yes           |
| Hikaru Mori `v-90adfb9f8b3c`             | 10                   | 15.2   | 15.0       | yes           |

Ángel Hernández falls on the last skill, worth 1.8, which is then not counted: 16.0, as in the official score. The path had first missed a whole skill of his.

"At first": what was wrong was then corrected with these very clips, so they prove less than the ones read right the first time.

- A blurred pike was taken for a tuck: the limit between the two now depends on how closed the hips are (Albuquerque, Davidson).
- A triple nearly tied between two counts of twists was named like another triple of the routine: a triple is not done twice, so the other count is taken (Litvinovich, Hernández). In doubles the same rule made three right clips wrong, since the twists may be shared out otherwise between the two somersaults.

The two that are still 0.2 off have, as far as can be told, one skill with a full twist too many or too few.

Without an official score, checked by eye: Dong Dong 2011 (10 skills, D 17.8), a Tokyo final (`v-556143d52aed`, 10 skills, D 17.8), and two phone clips of ordinary jumps. In `landscape` a pike jump was first read as a somersault, which is now settled and tested.

### What it does not do well

- **The camera at the end of the trampoline.** It should stand on the side, or up to about 60° from it; the decoder finds the angle by itself. From the very end, plain jumps and half twists are read, but a somersault hardly shows in the picture: in `synchro`, a back tuck that shows no twist to the eye is given a full one, with a low confidence.
- **Landings on the seat, the back or the front.** The jump is read, the landing is not named.
- **Two athletes.** One is followed, the one who shows best.

### To do

- Try WebGPU on a real graphics card, and a whole routine in the browser.
- The two finals that are 0.2 off.
