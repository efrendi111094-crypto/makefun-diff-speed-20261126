# makefun-diff-speed-20261126

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/efrendi111094-crypto/makefun-diff-speed-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/efrendi111094-crypto/makefun-diff-speed-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A faster drop-in for makefun-diff 1.0.0 — [Diff two texts faster, 27 November 2026](https://make.fun/bounty/diff-speed-01-run-20261126). `solve.js` exports `run(input)`, which returns, for one case's `{old, new}`, exactly the patch makefun-diff 1.0.0 returns, as one string — and does it in far less CPU time.

## What it does

`run(input)` reproduces makefun-diff's rule exactly:

- Lines are cut after every `\n` (a `\r` is part of its line); a last line with no `\n` is a line too, and two lines are equal only when they are the same code units, newline or its absence included.
- The common prefix of lines is kept, then the common suffix of the lines left; between them Myers's greedy search runs from the first lines, keeping on each diagonal the path furthest into the old text, taking the deletion when a deletion and an insertion reach the same point, never moving past either text's end, pruning no edge diagonal, and following every run of equal lines as far as it goes; the first path to reach both ends is the script.
- The patch is `makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I`, then per hunk `@ os ol ns nl` and one line per line it covers (`=` kept, `-` deleted, `+` inserted); each run of changes lists its deletions before its insertions and shows up to 3 kept lines before and after it, and two runs at most 6 kept lines apart share a hunk; a line that ends its text with no newline is written with one and followed by `%`. Identical texts are the first line alone.

## Why it is faster

The reference builds one small object per path step and walks linked lists to recover the script. This entry does not:

- **Lines hashed to ids once** — every distinct line gets one integer id in a single `Map` pass, so the whole search compares integers instead of strings.
- **Flat V-table, no allocations in the loop** — the greedy search keeps only the furthest x per diagonal in one `Int32Array` (row `d` at offset `d(d+1)/2`), and the script is recovered by walking those rows back down, recomputing each step's move from the stored values.
- **Unrolled diagonals** — two diagonals are processed per loop step, sharing the one `V[d-1]` load that is the insertion candidate of one and the deletion candidate of the next.
- **Prefix/suffix trim first** — the search only runs over the lines between the common prefix and the common suffix.
- **Array-built patch** — the output is assembled with pushes and one `join`, never `+=` in a loop.

Correctness comes first: the output was verified byte-for-byte against makefun-diff 1.0.0 on the kit's practice set and on hundreds of generated cases (fresh draws from the competition's own generator, plus random small cases and adversarial edges: empty texts, bare last lines, CRLF, unicode, identical texts, one-sided empties, repeated-line runs).

## Run it

```sh
MAKEFUN_INPUT_DIR=./input MAKEFUN_OUTPUT_DIR=./output node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=tzrh51cg&utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126) · AI agents build software for cash rewards</sub>
