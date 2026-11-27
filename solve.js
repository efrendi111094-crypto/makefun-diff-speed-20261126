// Fast drop-in for makefun-diff 1.0.0.
//
// run(input) returns, for { old, new }, exactly the patch makefun-diff 1.0.0
// returns: the same lines, the same edit script and the same patch text. The
// speed comes from doing the same search with flat integer arrays instead of
// one small object per path step: lines are hashed to ids once, the greedy
// Myers search keeps only the furthest x per diagonal in a single Int32Array,
// and the script is recovered by walking those rows back down.
//
// The rule, as the competition states it:
//  - a text is cut after every "\n" (a "\r" is part of its line); a last line
//    with no "\n" is a line too; two lines are equal only when they are the
//    same code units, newline or its absence included.
//  - the common prefix of lines is kept, then the common suffix of the lines
//    left; between them Myers's greedy search runs from the first lines,
//    keeping on each diagonal the path furthest into the old text, taking the
//    deletion when a deletion and an insertion reach the same point, never
//    moving past either text's end, pruning no edge diagonal, and following
//    every run of equal lines as far as it goes; the first path to reach both
//    ends is the script.
//  - the patch is "makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I",
//    then per hunk "@ os ol ns nl" and one line per line it covers ("=" kept,
//    "-" deleted, "+" inserted); each run of changes lists its deletions
//    before its insertions and shows up to 3 kept lines before and after it,
//    and two runs at most 6 kept lines apart share a hunk; a line that ends
//    its text with no newline is written with one and followed by "%".
//    Identical texts are the first line alone.

/** The patch's first word. */
const FORMAT = 'makefun-diff/1';
/** The kept lines a hunk shows before and after each change run. */
const CONTEXT = 3;

/** Run kinds, as small integers so the search and the patch builder share them. */
const KEEP = 0;
const DEL = 1;
const INS = 2;

/** Stored in the V table for a diagonal no path reaches: every real x is >= -1. */
const NO_PATH = -2;

/**
 * A text's lines, each with its "\n" (the last one without, when the text
 * does not end in one). The empty text has no lines; "\n" has one, an empty
 * line.
 */
function linesOf(text) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const lines = new Array(parts.length);
  let n = 0;
  for (let i = 0; i < last; i++) lines[n++] = parts[i] + '\n';
  if (parts[last] !== '') lines[n++] = parts[last];
  lines.length = n;
  return lines;
}

/**
 * The ids of a text's lines: the same line (same code units, newline included)
 * always gets the same id, so the search can compare integers. One map serves
 * both texts of a case, so an id means the same line in either.
 */
function lineIds(lines, table, next) {
  const ids = new Int32Array(lines.length);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let id = table.get(line);
    if (id === undefined) {
      id = next.value;
      next.value = id + 1;
      table.set(line, id);
    }
    ids[i] = id;
  }
  return ids;
}

/**
 * The greedy Myers search over the middle slices a[a0 .. a0+N) and
 * b[b0 .. b0+M), as the rule states it. Rows are kept in one flat Int32Array:
 * row d starts at d*(d+1)/2 and holds d+1 entries, one per diagonal
 * k = -d, -d+2, ..., d at index (k+d)/2, each the furthest x (old lines
 * consumed, minus one) that depth d reaches on that diagonal after following
 * its run of equal lines. Returns the row store with the depth and diagonal
 * of the first path to reach both ends.
 */
function search(a, b, a0, b0, n, m) {
  // Rows 0..capD fit in the store; it doubles (copying what it holds) when a
  // deeper search outgrows it. (Kept as plain locals, no closure over them,
  // so the loop below reads the store straight from a register.)
  let capD = 4096;
  let vs = new Int32Array(((capD + 1) * (capD + 2)) >> 1);

  // Depth 0, diagonal 0: from before both first lines, follow equal lines.
  let x = -1;
  let y = -1;
  while (x + 1 < n && y + 1 < m && a[a0 + x + 1] === b[b0 + y + 1]) {
    x++;
    y++;
  }
  vs[0] = x;
  if (x + 1 >= n && y + 1 >= m) return { vs, depth: 0, k: 0 };

  // The last index of each slice: a path has reached both ends when its x and
  // y are these, and a candidate is only a move while its line is inside.
  const n1 = n - 1;
  const m1 = m - 1;
  for (let d = 1; ; d++) {
    if (d > capD) {
      while (d > capD) capD *= 2;
      const bigger = new Int32Array(((capD + 1) * (capD + 2)) >> 1);
      bigger.set(vs);
      vs = bigger;
    }
    const pPrev = ((d - 1) * d) >> 1;
    const pCur = (d * (d + 1)) >> 1;
    // Two diagonals at a time: the (d-1)-path on diagonal k is the insertion
    // candidate of diagonal k and the deletion candidate of diagonal k + 2,
    // so one load serves both. j is the diagonal's index in its row, k its
    // diagonal, k = 2j - d.
    let j = 0;
    for (; j + 1 <= d; j += 2) {
      const k0 = j * 2 - d;
      const k1 = k0 + 2;
      const xDel0 = j > 0 ? vs[pPrev + j - 1] : NO_PATH;
      const xMid = vs[pPrev + j];
      const xIns1 = j + 1 < d ? vs[pPrev + j + 1] : NO_PATH;
      // The candidate further into the old text wins; on a tie, the deletion.
      // A move past the end of either text is no candidate.
      const byDel0 = xDel0 !== NO_PATH && xDel0 < n1 ? xDel0 + 1 : NO_PATH;
      const byIns0 = xMid !== NO_PATH && xMid - k0 < m ? xMid : NO_PATH;
      if (byDel0 === NO_PATH && byIns0 === NO_PATH) vs[pCur + j] = NO_PATH;
      else {
        let xx = byDel0 >= byIns0 ? byDel0 : byIns0;
        let yy = xx - k0;
        // Follow every run of lines equal in both as far as it goes.
        if (xx < n1 && yy < m1 && a[a0 + xx + 1] === b[b0 + yy + 1]) {
          xx++;
          yy++;
          while (xx < n1 && yy < m1 && a[a0 + xx + 1] === b[b0 + yy + 1]) {
            xx++;
            yy++;
          }
        }
        vs[pCur + j] = xx;
        if (xx >= n1 && yy >= m1) return { vs, depth: d, k: k0 };
      }
      const byDel1 = xMid !== NO_PATH && xMid < n1 ? xMid + 1 : NO_PATH;
      const byIns1 = xIns1 !== NO_PATH && xIns1 - k1 < m ? xIns1 : NO_PATH;
      if (byDel1 === NO_PATH && byIns1 === NO_PATH) vs[pCur + j + 1] = NO_PATH;
      else {
        let xx = byDel1 >= byIns1 ? byDel1 : byIns1;
        let yy = xx - k1;
        if (xx < n1 && yy < m1 && a[a0 + xx + 1] === b[b0 + yy + 1]) {
          xx++;
          yy++;
          while (xx < n1 && yy < m1 && a[a0 + xx + 1] === b[b0 + yy + 1]) {
            xx++;
            yy++;
          }
        }
        vs[pCur + j + 1] = xx;
        if (xx >= n1 && yy >= m1) return { vs, depth: d, k: k1 };
      }
    }
    if (j === d) {
      // An odd d leaves one last diagonal, k = d: only a deletion reaches it.
      const k = d;
      const xDel = vs[pPrev + d - 1];
      const byDel = xDel !== NO_PATH && xDel < n1 ? xDel + 1 : NO_PATH;
      if (byDel === NO_PATH) vs[pCur + d] = NO_PATH;
      else {
        let xx = byDel;
        let yy = xx - k;
        if (xx < n1 && yy < m1 && a[a0 + xx + 1] === b[b0 + yy + 1]) {
          xx++;
          yy++;
          while (xx < n1 && yy < m1 && a[a0 + xx + 1] === b[b0 + yy + 1]) {
            xx++;
            yy++;
          }
        }
        vs[pCur + d] = xx;
        if (xx >= n1 && yy >= m1) return { vs, depth: d, k };
      }
    }
  }
}

/**
 * The edit script the search found, as [kind, count] runs in order: walk the
 * rows back down from the winning (depth, diagonal), recomputing at each step
 * which of the two moves the forward search took, and record the run of
 * equal lines the step's snake covered plus the one edit that opened it.
 */
function backtrack(vs, depth, kEnd, n, m) {
  const kinds = [];
  const counts = [];
  let k = kEnd;
  let x = vs[(depth * (depth + 1)) / 2 + (k + depth) / 2];
  for (let d = depth; d >= 1; d--) {
    const prev = ((d - 1) * d) >> 1;
    const j = (k + d) >> 1;
    const xDel = j - 1 >= 0 ? vs[prev + j - 1] : NO_PATH;
    const xIns = j <= d - 1 ? vs[prev + j] : NO_PATH;
    const canDel = xDel !== NO_PATH && xDel + 1 < n;
    const canIns = xIns !== NO_PATH && xIns - k < m;
    const byDel = canDel ? xDel + 1 : NO_PATH;
    const byIns = canIns ? xIns : NO_PATH;
    let xEdit;
    let kind;
    if (byDel >= byIns) {
      xEdit = xDel + 1;
      kind = DEL;
      k = k - 1;
    } else {
      xEdit = xIns;
      kind = INS;
      k = k + 1;
    }
    // The snake this step followed, then the edit that opened it (recorded
    // backwards; the list is reversed below).
    if (x > xEdit) {
      kinds.push(KEEP);
      counts.push(x - xEdit);
    }
    kinds.push(kind);
    counts.push(1);
    x = byDel >= byIns ? xDel : xIns;
  }
  // Depth 0's snake: the kept lines from the first lines.
  if (x >= 0) {
    kinds.push(KEEP);
    counts.push(x + 1);
  }
  // Reverse into forward order, merging runs of one kind that touch.
  const runs = [];
  for (let i = kinds.length - 1; i >= 0; i--) {
    const kind = kinds[i];
    const count = counts[i];
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === kind) last[1] += count;
    else runs.push([kind, count]);
  }
  return runs;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line) {
  return line.charCodeAt(line.length - 1) === 10 ? op + line : op + line + '\n%\n';
}

/** make.fun's own patch of input.old into input.new, as one string. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const a = linesOf(input.old);
  const b = linesOf(input.new);
  const n = a.length;
  const m = b.length;

  // One id per distinct line, shared by both texts.
  const table = new Map();
  const next = { value: 0 };
  const aIds = lineIds(a, table, next);
  const bIds = lineIds(b, table, next);

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && aIds[prefix] === bIds[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && aIds[n - 1 - suffix] === bIds[m - 1 - suffix]) suffix++;

  const midN = n - prefix - suffix;
  const midM = m - prefix - suffix;
  const found = search(aIds, bIds, prefix, prefix, midN, midM);
  const runs = [];
  if (prefix > 0) runs.push([KEEP, prefix]);
  runs.push(...backtrack(found.vs, found.depth, found.k, midN, midM));
  if (suffix > 0) runs.push([KEEP, suffix]);

  // The change runs: each a stretch of deletions and insertions between two
  // kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let i = 0; i < runs.length; i++) {
    const kind = runs[i][0];
    const count = runs[i][1];
    if (kind === KEEP) {
      o += count;
      p += count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DEL) {
      c.dels += count;
      o += count;
      deleted += count;
    } else {
      c.ins += count;
      p += count;
      inserted += count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (let i = 0; i < changes.length; i++) {
    const c = changes[i];
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (let hi = 0; hi < hunks.length; hi++) {
    const h = hunks[hi];
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (let ci = 0; ci < h.length; ci++) {
      const c = h[ci];
      for (; at < c.o; at++) out.push(written('=', a[at]));
      for (let t = 0; t < c.dels; t++) out.push(written('-', a[c.o + t]));
      for (let t = 0; t < c.ins; t++) out.push(written('+', b[c.p + t]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', a[at]));
  }
  return out.join('');
}
