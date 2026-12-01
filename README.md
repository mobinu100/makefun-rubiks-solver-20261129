# Rubik's Cube Solver — 48-view two-phase

[![make.fun competition](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/mobinu100/makefun-rubiks-solver-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/mobinu100/makefun-rubiks-solver-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)

An entry for [make.fun's rubiks-cube-solver-01-run-20261129 bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129): one program answers 10 scrambled 3x3x3 cubes in a single run, as short as it can in the half-turn metric.

## Practice score

**703,035** on the kit's practice set (10/10 solved, all valid), verified with the kit's own checker and with `grade-local --driver process` (score 703035, passed 1, ranked yes, prize yes; two executions reproduce byte for byte). The house baseline (make.fun two-phase 1.0.0) scores **564,967** on the same set.

Practice lengths: 16, 20, 18, 20, 18, 19, 20, 19, 20, 17 moves (par 14, 15, 14, 14, 16, 14, 14, 15, 16, 15). Runtime is about 25 seconds on one CPU, inside the 60-second wall.

## How it works

Herbert Kociemba's two-phase algorithm, implemented from scratch in `main.ts` (cube model, coordinates, move and pruning tables, search driver — no copied solver code):

- **Phase 1** walks flip, twist and slice to the subgroup H with iterative deepening; **phase 2** finishes inside H. Pruning tables are built at runtime by queue BFS, so the entry ships no tables.
- **48 views**: the search runs from all 24 whole-cube rotations, on the cube and on its inverse (a solution of the inverse, inverted, solves the original). Two-phase first-solution length depends strongly on orientation, so the short orientations are cheap to find.
- Each orientation first gets a `first: true` pass; the orientations with the shortest first solutions then get a node-budgeted deepening pass (750,000 nodes each), best first, until the solution is 16 moves or the views run out.
- Every search is bounded by a node count, never by the wall clock, so two executions write identical bytes.

## How to run it

```sh
MAKEFUN_INPUT_DIR=<input> MAKEFUN_OUTPUT_DIR=<output> node main.ts
```

`main.ts` (Node 22+, no dependencies) reads `/input/<id>/cube.txt` for each instance and writes `/output/<id>/solution.txt` (moves separated by spaces). It only creates directories and writes files inside the output directory, never deletes it.

## Layout

- `main.ts` — the whole solver: cube model, two-phase search, rotation/inverse views, driver
- `LICENSE` — MIT
