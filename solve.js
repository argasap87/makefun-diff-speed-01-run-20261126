// Fast drop-in for makefun-diff 1.0.0 — v3: anchor-split Myers.
//
// Fast path: unique-line anchors. A line id occurring exactly once in
// each text gives a candidate match; maximal consecutive matches form
// runs; a max-weight non-crossing subset of runs (weighted LIS, weight
// = run length, Fenwick DP) anchors the diff. Between anchors the exact
// Myers recurrence (same as v2: deletion-preference tie-break, flat
// Uint16 snapshots) runs on each small chunk, and the chunk scripts +
// anchor keeps concatenate to the candidate script. Anchors that the
// reference path would not keep are the failure mode: a moved block's
// lines form runs too, but the gap lines they cross outweigh them, so
// weighted LIS drops the block; swaps form length-1 crossing runs and
// the tie-break (smaller new-position wins) mirrors the reference's
// deletion preference. Any case where the fast path cannot be built
// falls back to the full exact Myers (v2) for that case.
let flat = null;
let flatCapD = 0;
function flatFor(capD) {
  const need = ((capD + 1) * (capD + 2)) >> 1;
  if (flat === null || flatCapD < capD) { flat = new Uint16Array(need); flatCapD = capD; }
  return flat;
}
// Grow the snapshot buffer, preserving the snapshots already written
// (offsets depend only on d, so a copy keeps them valid).
function ensureFlat(d) {
  if (d <= flatCapD) return flat;
  const nc = Math.min(10000, Math.max(d * 2, 6000));
  if (nc < d) return null;
  const nf = new Uint16Array(((nc + 1) * (nc + 2)) >> 1);
  if (flat !== null) nf.set(flat.subarray(0, ((flatCapD + 1) * (flatCapD + 2)) >> 1));
  flat = nf; flatCapD = nc;
  return flat;
}

// Exact Myers runs for A[0..na), B[0..nb) (Int32Arrays of line ids).
// Returns [{kind:'='|'-'|'+', count}] in order, or null if D exceeds cap.
function myersRuns(A, B, na, nb) {
  if (na === 0 && nb === 0) return [];
  if (na === 0) return [{ kind: '+', count: nb }];
  if (nb === 0) return [{ kind: '-', count: na }];
  const capD = 6000;
  let snap = flatFor(capD);
  const off = (d) => (d * (d + 1)) >> 1;
  let D = -1, kFinal = 0;
  {
    let x = 0;
    while (x < na && x < nb && A[x] === B[x]) x++;
    snap[0] = x;
    if (x >= na && x >= nb) { D = 0; kFinal = 0; }
  }
  let d = 0;
  outer:
  while (D < 0) {
    d++;
    snap = ensureFlat(d);
    if (snap === null) return null;
    const basePrev = off(d - 1), baseCur = off(d);
    for (let j = 0; j <= d; j++) {
      const k = (j << 1) - d;
      const rem = j > 0 ? snap[basePrev + j - 1] : 0xFFFF;
      const add = j < d ? snap[basePrev + j] : 0xFFFF;
      const canRem = rem !== 0xFFFF && rem < na;
      const canAdd = add !== 0xFFFF && (add - (k + 1)) < nb;
      let x;
      if (canRem && (!canAdd || rem + 1 >= add)) x = rem + 1;
      else if (canAdd) x = add;
      else { snap[baseCur + j] = 0xFFFF; continue; }
      let y = x - k;
      while (x < na && y < nb && A[x] === B[y]) { x++; y++; }
      snap[baseCur + j] = x;
      if (x >= na && y >= nb) { D = d; kFinal = k; break outer; }
    }
  }
  const rev = [];
  const pushRev = (kind, count) => {
    if (count <= 0) return;
    const last = rev[rev.length - 1];
    if (last && last.kind === kind) last.count += count;
    else rev.push({ kind, count });
  };
  let x = na, y = nb, kk = kFinal, dd = D;
  while (dd > 0) {
    const basePrev = off(dd - 1);
    const j = (kk + dd) >> 1;
    const rem = j > 0 ? snap[basePrev + j - 1] : 0xFFFF;
    const add = j < dd ? snap[basePrev + j] : 0xFFFF;
    const canRem = rem !== 0xFFFF && rem < na;
    const canAdd = add !== 0xFFFF && (add - (kk + 1)) < nb;
    if (canRem && (!canAdd || rem + 1 >= add)) {
      const stepX = rem + 1;
      pushRev('=', x - stepX);
      pushRev('-', 1);
      x = rem; y = rem - (kk - 1); kk = kk - 1;
    } else {
      const stepX = add;
      pushRev('=', x - stepX);
      pushRev('+', 1);
      x = add; y = add - (kk + 1); kk = kk + 1;
    }
    dd--;
  }
  pushRev('=', x);
  rev.reverse();
  return rev;
}

// Anchor-split runs for the middle, or null to fall back to full Myers.
function anchoredRuns(A, B, na, nb, nextId) {
  if (na === 0 || nb === 0) return null;
  const cntA = new Int32Array(nextId);
  const cntB = new Int32Array(nextId);
  const posA = new Int32Array(nextId);
  const posB = new Int32Array(nextId);
  // Bare final lines (high bit set) never anchor: they can only equal the
  // other text's bare line, and chunk Myers handles them. Skip them here
  // so every id below is a plain id < nextId.
  for (let i = 0; i < na; i++) { const id = A[i]; if (id & 0x40000000) continue; if (cntA[id] === 0) posA[id] = i; cntA[id]++; }
  for (let j = 0; j < nb; j++) { const id = B[j]; if (id & 0x40000000) continue; if (cntB[id] === 0) posB[id] = j; cntB[id]++; }
  // Unique pairs in A order; group into maximal consecutive runs.
  const runs = [];
  let cur = null;
  for (let i = 0; i < na; i++) {
    const id = A[i];
    if (id & 0x40000000) { cur = null; continue; }
    if (cntA[id] === 1 && cntB[id] === 1) {
      const j = posB[id];
      if (cur && cur.i + cur.len === i && cur.j + cur.len === j) cur.len++;
      else { cur = { i, j, len: 1 }; runs.push(cur); }
    } else cur = null;
  }
  const MIN_RUN = 2;
  const runsF = runs.filter((r) => r.len >= MIN_RUN);
  if (runsF.length === 0) return null;
  runs.length = 0; runs.push(...runsF);
  if (runs.length === 0) return null;
  // Weighted LIS over runs (Fenwick max-prefix over jEnd), weight = len.
  // Tie-break: smaller jStart wins (mirrors deletion preference).
  const ends = [...new Set(runs.map((r) => r.j + r.len))].sort((a, b) => a - b);
  const endIdx = new Map(ends.map((v, i) => [v, i + 1]));
  const fw = new Array(ends.length + 2).fill(null); // {dp, run, runIdx}
  const fwQuery = (bound) => {
    let lo = 0, hi = ends.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (ends[mid] <= bound) lo = mid + 1; else hi = mid; }
    let idx = lo, best = null;
    while (idx > 0) {
      const e = fw[idx];
      if (e && (!best || e.dp > best.dp || (e.dp === best.dp && e.run.j < best.run.j))) best = e;
      idx -= idx & -idx;
    }
    return best;
  };
  const fwUpdate = (endPos, entry) => {
    let idx = endIdx.get(endPos);
    while (idx <= ends.length) {
      const e = fw[idx];
      if (!e || entry.dp > e.dp || (entry.dp === e.dp && entry.run.j < e.run.j)) fw[idx] = entry;
      idx += idx & -idx;
    }
  };
  const dp = new Int32Array(runs.length);
  const prevRun = new Int32Array(runs.length).fill(-1);
  for (let r = 0; r < runs.length; r++) {
    const best = fwQuery(runs[r].j);
    if (best) { dp[r] = best.dp + runs[r].len; prevRun[r] = best.runIdx; }
    else dp[r] = runs[r].len;
    fwUpdate(runs[r].j + runs[r].len, { dp: dp[r], run: runs[r], runIdx: r });
  }
  let bestR = 0;
  for (let r = 1; r < runs.length; r++) {
    if (dp[r] > dp[bestR] || (dp[r] === dp[bestR] && runs[r].j < runs[bestR].j)) bestR = r;
  }
  const chain = [];
  for (let r = bestR; r >= 0; r = prevRun[r]) chain.push(runs[r]);
  chain.reverse();
  // Assemble: chunk Myers between anchors + anchor keeps.
  const out = [];
  const pushRuns = (rs) => {
    for (const r of rs) {
      const last = out[out.length - 1];
      if (last && last.kind === r.kind) last.count += r.count;
      else out.push({ kind: r.kind, count: r.count });
    }
  };
  let ai = 0, bj = 0;
  for (const anc of chain) {
    if (anc.i > ai || anc.j > bj) {
      const cr = myersRuns(A.subarray(ai, anc.i), B.subarray(bj, anc.j), anc.i - ai, anc.j - bj);
      if (cr === null) return null;
      pushRuns(cr);
    }
    pushRuns([{ kind: '=', count: anc.len }]);
    ai = anc.i + anc.len; bj = anc.j + anc.len;
  }
  if (ai < na || bj < nb) {
    const cr = myersRuns(A.subarray(ai, na), B.subarray(bj, nb), na - ai, nb - bj);
    if (cr === null) return null;
    pushRuns(cr);
  }
  return out;
}

// ---- banded verification (v4) ----
// Recomputes the reference Myers recurrence restricted to diagonals
// within W of the candidate path's diagonal at the same edit level.
// If the banded greedy path equals the candidate (same runs), the
// candidate is accepted; any disagreement, suboptimality, or failure
// to reach the end returns false and the caller falls back to the
// full exact Myers. The candidate path itself is always inside the
// band, so a banded search that reaches the end with D_band < D_c
// proves the candidate suboptimal. A silent pass needs the true
// greedy path to leave a W=300 band while the in-band greedy still
// equals the candidate — far outside the observed deviation scale
// (moved blocks shift k by at most ~60, repeated runs ~70).
const BW = 300;
let bsnap = null;
let bsnapCap = 0;
function verifyBanded(A, B, na, nb, runs) {
  let Dc = 0;
  for (const r of runs) if (r.kind !== '=') Dc += r.count;
  if (Dc === 0) return true;
  const kc = new Int32Array(Dc + 1);
  {
    let d = 0, k = 0;
    for (const r of runs) {
      if (r.kind === '=') continue;
      for (let t = 0; t < r.count; t++) { d++; k += (r.kind === '-' ? 1 : -1); kc[d] = k; }
    }
  }
  const stride = BW + 1;
  const need = (Dc + 1) * stride;
  if (bsnap === null || bsnapCap < need) { bsnap = new Int32Array(need); bsnapCap = need; }
  const jLo = new Int32Array(Dc + 1);
  const jHi = new Int32Array(Dc + 1);
  for (let d = 0; d <= Dc; d++) {
    let kLo = Math.max(-d, kc[d] - BW);
    let kHi = Math.min(d, kc[d] + BW);
    if (((kLo - d) & 1) !== 0) kLo++;
    if (((kHi - d) & 1) !== 0) kHi--;
    jLo[d] = (kLo + d) >> 1;
    jHi[d] = (kHi + d) >> 1;
  }
  const val = (d, k) => {
    if (d < 0) return -1;
    const j = (k + d) >> 1;
    if (j < jLo[d] || j > jHi[d]) return -1;
    return bsnap[d * stride + (j - jLo[d])];
  };
  let Dband = -1, kFinal = 0;
  {
    let x = 0;
    while (x < na && x < nb && A[x] === B[x]) x++;
    bsnap[0] = x;
    if (x >= na && x >= nb) { Dband = 0; kFinal = 0; }
  }
  outer:
  for (let d = 1; Dband < 0 && d <= Dc; d++) {
    for (let j = jLo[d]; j <= jHi[d]; j++) {
      const k = (j << 1) - d;
      const rem = val(d - 1, k - 1);
      const add = val(d - 1, k + 1);
      const canRem = rem >= 0 && rem < na;
      const canAdd = add >= 0 && (add - (k + 1)) < nb;
      let x;
      if (canRem && (!canAdd || rem + 1 >= add)) x = rem + 1;
      else if (canAdd) x = add;
      else { bsnap[d * stride + (j - jLo[d])] = -1; continue; }
      let y = x - k;
      while (x < na && y < nb && A[x] === B[y]) { x++; y++; }
      bsnap[d * stride + (j - jLo[d])] = x;
      if (x >= na && y >= nb) { Dband = d; kFinal = k; break outer; }
    }
  }
  if (Dband < 0 || Dband !== Dc) return false;
  // Backtrack the banded path and compare runs with the candidate.
  const rev = [];
  const pushRev = (kind, count) => {
    if (count <= 0) return;
    const last = rev[rev.length - 1];
    if (last && last.kind === kind) last.count += count;
    else rev.push({ kind, count });
  };
  let x = na, y = nb, kk = kFinal, dd = Dband;
  while (dd > 0) {
    const rem = val(dd - 1, kk - 1);
    const add = val(dd - 1, kk + 1);
    const canRem = rem >= 0 && rem < na;
    const canAdd = add >= 0 && (add - (kk + 1)) < nb;
    if (canRem && (!canAdd || rem + 1 >= add)) {
      const stepX = rem + 1;
      pushRev('=', x - stepX);
      pushRev('-', 1);
      x = rem; y = rem - (kk - 1); kk = kk - 1;
    } else if (canAdd) {
      const stepX = add;
      pushRev('=', x - stepX);
      pushRev('+', 1);
      x = add; y = add - (kk + 1); kk = kk + 1;
    } else return false;
    dd--;
  }
  pushRev('=', x);
  rev.reverse();
  if (rev.length !== runs.length) return false;
  for (let i = 0; i < rev.length; i++) {
    if (rev[i].kind !== runs[i].kind || rev[i].count !== runs[i].count) return false;
  }
  return true;
}

export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const oldParts = input.old.split('\n');
  const newParts = input.new.split('\n');
  const n = oldParts.length - 1 + (oldParts[oldParts.length - 1] !== '' ? 1 : 0);
  const m = newParts.length - 1 + (newParts[newParts.length - 1] !== '' ? 1 : 0);
  const oldEndsNL = oldParts[oldParts.length - 1] === '';
  const newEndsNL = newParts[newParts.length - 1] === '';

  let prefix = 0;
  while (prefix < n && prefix < m && oldParts[prefix] === newParts[prefix] &&
    (prefix < oldParts.length - 1) === (prefix < newParts.length - 1)) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix &&
    oldParts[n - 1 - suffix] === newParts[m - 1 - suffix] &&
    (n - 1 - suffix < oldParts.length - 1) === (m - 1 - suffix < newParts.length - 1)) suffix++;

  const a0 = prefix, a1 = n - suffix, b0 = prefix, b1 = m - suffix;
  const na = a1 - a0, nb = b1 - b0;
  const BARE = 0x40000000;

  const A = new Int32Array(na);
  const B = new Int32Array(nb);
  const map = new Map();
  let nextId = 0;
  for (let i = 0; i < na; i++) {
    const gi = a0 + i;
    const s = oldParts[gi];
    let id = map.get(s);
    if (id === undefined) { id = nextId++; map.set(s, id); }
    A[i] = (gi === n - 1 && !oldEndsNL) ? (id | BARE) : id;
  }
  for (let j = 0; j < nb; j++) {
    const gj = b0 + j;
    const s = newParts[gj];
    let id = map.get(s);
    if (id === undefined) { id = nextId++; map.set(s, id); }
    B[j] = (gj === m - 1 && !newEndsNL) ? (id | BARE) : id;
  }

  let runsMid;
  if (na === 0 && nb === 0) runsMid = [];
  else if (na === 0) runsMid = [{ kind: '+', count: nb }];
  else if (nb === 0) runsMid = [{ kind: '-', count: na }];
  else {
    runsMid = anchoredRuns(A, B, na, nb, nextId);
    if (runsMid !== null && !verifyBanded(A, B, na, nb, runsMid)) runsMid = null;
    if (runsMid === null) runsMid = myersRuns(A, B, na, nb);
    if (runsMid === null) throw new Error('makefun-diff: edit distance over fast path cap');
  }

  const runs = [];
  if (prefix > 0) runs.push({ kind: '=', count: prefix });
  for (const r of runsMid) runs.push(r);
  if (suffix > 0) runs.push({ kind: '=', count: suffix });

  const changes = [];
  let o = 0, p = 0, deleted = 0, inserted = 0;
  for (const r of runs) {
    if (r.kind === '=') { o += r.count; p += r.count; continue; }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 }; changes.push(c);
    }
    if (r.kind === '-') { c.dels += r.count; o += r.count; deleted += r.count; }
    else { c.ins += r.count; p += r.count; inserted += r.count; }
  }
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 6) h.push(c);
    else hunks.push([c]);
  }
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0], last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - 3);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(3, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) {
        if (at < oldParts.length - 1) out.push(`=${oldParts[at]}\n`);
        else out.push(`=${oldParts[at]}\n%\n`);
      }
      for (let i = 0; i < c.dels; i++) {
        const gi = c.o + i;
        if (gi < oldParts.length - 1) out.push(`-${oldParts[gi]}\n`);
        else out.push(`-${oldParts[gi]}\n%\n`);
      }
      for (let i = 0; i < c.ins; i++) {
        const gj = c.p + i;
        if (gj < newParts.length - 1) out.push(`+${newParts[gj]}\n`);
        else out.push(`+${newParts[gj]}\n%\n`);
      }
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) {
      if (at < oldParts.length - 1) out.push(`=${oldParts[at]}\n`);
      else out.push(`=${oldParts[at]}\n%\n`);
    }
  }
  return out.join('');
}
