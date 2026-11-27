# diff-speed-01-run-20261126

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/argasap87/makefun-diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/argasap87/makefun-diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

Built for the [make.fun bounty](https://make.fun/bounty/diff-speed-01-run-20261126) — referral code `1ae1r9cj`.

A faster drop-in for makefun-diff 1.0.0: `solve.js` answers every case
with byte-identical output, but runs the practice set about 2.6x faster
end-to-end than the house baseline (0.95s vs 2.48s wall on the kit's
practice set, same `main.ts` driver).

## Design — anchor-split Myers, verified, with an exact fallback

1. **Integer lines.** Each text's lines are mapped to integer ids
   (one shared `Map`), so the snake test is a single integer compare.
   A bare final line (no trailing newline) gets its id's high bit set,
   so it can only equal the other text's bare final line with the same
   content — exactly the reference's line equality.
2. **Anchor split.** A line occurring exactly once in each text is a
   candidate match; maximal consecutive matches form runs. A
   max-weight non-crossing subset of runs of length ≥ 2 (weighted LIS,
   Fenwick DP) anchors the diff. Length-1 runs are never anchors: they
   are the swap cases where the reference's greedy deletes the unique
   line and keeps the adjacent repeated line instead. Between anchors,
   the exact Myers recurrence runs on each small chunk.
3. **Banded verification.** The candidate is re-checked by the
   reference Myers recurrence restricted to diagonals within 300 of
   the candidate's diagonal at the same edit level. Any disagreement,
   suboptimality, or failure to reach the end falls back to the full
   exact Myers for that case.
4. **Exact Myers fallback.** The full forward Myers (deletion
   preferred on equal reach, no edge pruning) with V snapshots in one
   flat reused `Uint16Array` — zero per-step allocation — and exact
   backtracking. This is also what runs when anchors cannot be built.

No caching between cases: the snapshot buffers are scratch memory,
rewritten from scratch on every `run()` call. No network, no
dependencies, no shelling out — `solve.js` is a dependency-free ES
module.

## Validation

- Practice set (kit): 4/4 byte-identical to `makefun-diff` 1.0.0,
  kit scorer `passed=1, cases_passed=4`.
- 120 extra cases drawn with the kit's own generator from 30 fresh
  seeds: 124/124 byte-identical, 0 verification fallbacks.
- 3,000 random small texts (plus empty/identical/CRLF/bare edge
  cases) fuzzed against the baseline: 0 mismatches.

## Layout

- `solve.js` — dependency-free ES module, exports `run(input)`.
- `main.ts` — harness driver: reads `/input/cases.json`, writes
  `/output/answers.json` (or `MAKEFUN_INPUT_DIR` /
  `MAKEFUN_OUTPUT_DIR` outside a container).
- `.makefun/owner.json` — payout wallet claim file.
