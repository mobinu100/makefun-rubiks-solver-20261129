// rubiks-cube-solver: Herbert Kociemba's two-phase algorithm, written from scratch
// in this session (cube model, coordinates, move/pruning tables, search driver).
// Deterministic: every search is bounded by a node count, never by the clock.
// One run solves every /input/<id>/cube.txt and writes /output/<id>/solution.txt.
//
// Strategy: the two-phase search is run from many whole-cube orientations
// (all 24 rotations, on the cube and on its inverse), because the length of the
// first solution a two-phase search finds depends strongly on the orientation.
// A short first solution per orientation is cheap; the orientations with the
// shortest first solutions then get a node-budgeted deepening pass.

import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
// Corners: 0 URF, 1 UFL, 2 ULB, 3 UBR, 4 DFR, 5 DLF, 6 DBL, 7 DRB.
// Edges:   0 UR, 1 UF, 2 UL, 3 UB, 4 DR, 5 DF, 6 DL, 7 DB, 8 FR, 9 FL, 10 BL, 11 BR.
// A quarter turn of face f sends the cubie at position TURN[f].p[i] to position i
// and twists it by TURN[f].o[i] (corners, mod 3) / flips it by TURN[f].e[i] (edges, mod 2).
const TURN = [
  { p: [3, 0, 1, 2, 4, 5, 6, 7], o: [0, 0, 0, 0, 0, 0, 0, 0], q: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], e: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { p: [4, 1, 2, 0, 7, 5, 6, 3], o: [2, 0, 0, 1, 1, 0, 0, 2], q: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], e: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { p: [1, 5, 2, 3, 0, 4, 6, 7], o: [1, 2, 0, 0, 2, 1, 0, 0], q: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], e: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { p: [0, 1, 2, 3, 5, 6, 7, 4], o: [0, 0, 0, 0, 0, 0, 0, 0], q: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], e: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { p: [0, 2, 6, 3, 4, 1, 5, 7], o: [0, 1, 2, 0, 0, 2, 1, 0], q: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], e: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { p: [0, 1, 3, 7, 4, 5, 2, 6], o: [0, 0, 1, 2, 0, 0, 2, 1], q: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], e: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];
const FACE_LETTERS = 'URFDLB';

class Cube {
  cp: number[]; co: number[]; ep: number[]; eo: number[];
  constructor() {
    this.cp = [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  clone(): Cube {
    const c = new Cube();
    c.cp = this.cp.slice(); c.co = this.co.slice();
    c.ep = this.ep.slice(); c.eo = this.eo.slice();
    return c;
  }
  // Apply one quarter turn of face f (0..5).
  quarter(f: number): void {
    const t = TURN[f];
    const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
    for (let i = 0; i < 8; i++) { ncp[i] = this.cp[t.p[i]]; nco[i] = (this.co[t.p[i]] + t.o[i]) % 3; }
    for (let i = 0; i < 12; i++) { nep[i] = this.ep[t.q[i]]; neo[i] = (this.eo[t.q[i]] + t.e[i]) % 2; }
    this.cp = ncp; this.co = nco; this.ep = nep; this.eo = neo;
  }
  // Apply move m = face*3 + power (0 = quarter, 1 = half, 2 = prime).
  apply(m: number): void {
    const f = (m / 3) | 0, pw = m % 3;
    const n = pw === 1 ? 2 : pw === 0 ? 1 : 3;
    for (let k = 0; k < n; k++) this.quarter(f);
  }
  isSolved(): boolean {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
}

// Facelet layout (Kociemba order U,R,F,D,L,B, 9 stickers each). For corner i,
// CORNER_AT[i] lists its three facelet indices in the order of CORNER_COL[i];
// same for edges. The U/D colour of a corner decides its orientation.
const CORNER_AT = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const CORNER_COL = [
  'URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB',
];
const EDGE_AT = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const EDGE_COL = [
  'UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR',
];

function cubeFromFacelets(s: string): Cube {
  const c = new Cube();
  for (let i = 0; i < 8; i++) {
    const f = CORNER_AT[i];
    let ori = 0;
    for (let j = 0; j < 3; j++) if (s[f[j]] === 'U' || s[f[j]] === 'D') { ori = j; break; }
    const c1 = s[f[(ori + 1) % 3]], c2 = s[f[(ori + 2) % 3]];
    for (let k = 0; k < 8; k++) {
      if (CORNER_COL[k][0] === s[f[ori]] && CORNER_COL[k][1] === c1 && CORNER_COL[k][2] === c2) {
        c.cp[i] = k; c.co[i] = ori; break;
      }
    }
  }
  for (let i = 0; i < 12; i++) {
    const f = EDGE_AT[i];
    const a = s[f[0]], b = s[f[1]];
    let k = EDGE_COL.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (k < 0) {
      k = EDGE_COL.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    c.ep[i] = k; c.eo[i] = o;
  }
  return c;
}

function cubeToFacelets(c: Cube): string {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACE_LETTERS[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_AT[i][(n + c.co[i]) % 3]] = CORNER_COL[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_AT[i][(n + c.eo[i]) % 2]] = EDGE_COL[c.ep[i]][n];
  return out.join('');
}

function moveName(m: number): string {
  return FACE_LETTERS[(m / 3) | 0] + ['', '2', "'"][m % 3];
}

function parseMoves(text: string): number[] {
  const out: number[] = [];
  for (const tok of text.split(/\s+/)) {
    if (!tok) continue;
    const mm = /^([URFDLB])([2']?)$/.exec(tok);
    if (!mm) throw new Error('bad move token ' + tok);
    out.push(FACE_LETTERS.indexOf(mm[1]) * 3 + (mm[2] === '' ? 0 : mm[2] === '2' ? 1 : 2));
  }
  return out;
}

// ---------------------------------------------------------------- coordinates
// Kociemba coordinates: twist (corner orientation, 2187), flip (edge orientation,
// 2048), FRtoBR (where the four slice edges sit + their order, 11880; slice =
// FRtoBR / 24, 495), URFtoDLF (corner permutation of the first six corners,
// 20160), URtoUL / UBtoDF (edge permutation of three edges each, 1320 each),
// URtoDF (merged edge permutation of six edges, 20160 valid values).
const N_TWIST = 2187, N_FLIP = 2048, N_FRTOBR = 11880, N_SLICE = 495;
const N_URFTODLF = 20160, N_URTODF = 20160, N_URTOUL = 1320, N_UBTODF = 1320;

function cnk(n: number, k: number): number {
  if (n < k) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) { s *= i; s /= j; }
  return s;
}
function fact(n: number): number { let r = 1; for (let i = 2; i <= n; i++) r *= i; return r; }
function rotL(a: number[], l: number, r: number): void { const t = a[l]; for (let i = l; i < r; i++) a[i] = a[i + 1]; a[r] = t; }
function rotR(a: number[], l: number, r: number): void { const t = a[r]; for (let i = r; i > l; i--) a[i] = a[i - 1]; a[l] = t; }

// Permutation index for the cubies start..end of the corners (corners=true) or
// edges. get() returns a * (end-start+1)! + b where a picks which positions hold
// them and b orders them; set() writes the inverse. fromEnd flips the scan order
// (used for FRtoBR, whose positions are counted from the back).
function permIndex(corners: boolean, start: number, end: number, fromEnd = false) {
  const nOur = end - start;
  const maxB = fact(nOur + 1);
  const maxAll = corners ? 7 : 11;
  const name = corners ? 'cp' : 'ep';
  return {
    set(cube: Cube, index: number): Cube {
      const our = new Array(nOur + 1);
      for (let i = 0; i <= nOur; i++) our[i] = i + start;
      let b = index % maxB;
      let a = (index / maxB) | 0;
      const perm = (cube as any)[name] as number[];
      for (let i = 0; i <= maxAll; i++) perm[i] = -1;
      for (let j = 1; j <= nOur; j++) {
        let k = b % (j + 1);
        b = (b / (j + 1)) | 0;
        while (k > 0) { rotR(our, 0, j); k--; }
      }
      let x = nOur;
      if (fromEnd) {
        for (let j = 0; j <= maxAll; j++) {
          const c = cnk(maxAll - j, x + 1);
          if (a - c >= 0) { perm[j] = our[nOur - x]; a -= c; x--; }
        }
      } else {
        for (let j = maxAll; j >= 0; j--) {
          const c = cnk(j, x + 1);
          if (a - c >= 0) { perm[j] = our[x]; a -= c; x--; }
        }
      }
      return cube;
    },
    get(cube: Cube): number {
      const perm = (cube as any)[name] as number[];
      const our = new Array(nOur + 1).fill(-1);
      let a = 0, b = 0, x = 0;
      if (fromEnd) {
        for (let j = maxAll; j >= 0; j--) {
          if (start <= perm[j] && perm[j] <= end) { a += cnk(maxAll - j, x + 1); our[nOur - x] = perm[j]; x++; }
        }
      } else {
        for (let j = 0; j <= maxAll; j++) {
          if (start <= perm[j] && perm[j] <= end) { a += cnk(j, x + 1); our[x] = perm[j]; x++; }
        }
      }
      for (let j = nOur; j >= 0; j--) {
        let k = 0;
        while (our[j] !== start + j) { rotL(our, 0, j); k++; }
        b = (j + 1) * b + k;
      }
      return a * maxB + b;
    },
  };
}

const COORD = {
  twist: {
    set(cube: Cube, v: number): Cube {
      let parity = 0;
      for (let i = 6; i >= 0; i--) { const o = v % 3; v = (v / 3) | 0; cube.co[i] = o; parity += o; }
      cube.co[7] = (3 - (parity % 3)) % 3;
      return cube;
    },
    get(cube: Cube): number { let v = 0; for (let i = 0; i <= 6; i++) v = 3 * v + cube.co[i]; return v; },
  },
  flip: {
    set(cube: Cube, v: number): Cube {
      let parity = 0;
      for (let i = 10; i >= 0; i--) { const o = v % 2; v = (v / 2) | 0; cube.eo[i] = o; parity += o; }
      cube.eo[11] = (2 - (parity % 2)) % 2;
      return cube;
    },
    get(cube: Cube): number { let v = 0; for (let i = 0; i <= 10; i++) v = 2 * v + cube.eo[i]; return v; },
  },
  urfToDlf: permIndex(true, 0, 5),
  urToUl: permIndex(false, 0, 2),
  ubToDf: permIndex(false, 3, 5),
  urToDf: permIndex(false, 0, 5),
  frToBr: permIndex(false, 8, 11, true),
};

function cornerParity(cube: Cube): number {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cube.cp[j] > cube.cp[i]) s++;
  return s % 2;
}

// ---------------------------------------------------------------- tables
// Phase 2 moves only: U, U2, U' (0,1,2), R2 (4), F2 (7), D, D2, D' (9,10,11),
// L2 (13), B2 (16). A move flips corner parity unless it is a half turn.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const PARITY_MOVE = [
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
  [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];
// Moves allowed after a move of face f: no face twice in a row, and opposite
// faces only in the order U before D, R before L, F before B.
const NEXT1: number[][] = [];
const NEXT2: number[][] = [];
for (let last = 0; last <= 6; last++) {
  const n1: number[] = [], n2: number[] = [];
  for (let face = 0; face < 6; face++) {
    if (last === 6 || (face !== last && face !== last - 3)) {
      for (let p = 0; p < 3; p++) n1.push(face * 3 + p);
    }
  }
  for (const m of MOVES2) {
    const f = (m / 3) | 0;
    if (last === 6 || (f !== last && f !== last - 3)) n2.push(m);
  }
  NEXT1.push(n1); NEXT2.push(n2);
}
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

const TB: any = {};

function buildMoveTable(corners: boolean, coord: any, size: number): Int32Array {
  const table = new Int32Array(size * 18);
  const cube = new Cube();
  for (let i = 0; i < size; i++) {
    coord.set(cube, i);
    for (let f = 0; f < 6; f++) {
      for (let k = 0; k < 3; k++) {
        cube.quarter(f);
        table[i * 18 + f * 3 + k] = coord.get(cube);
      }
      cube.quarter(f);
    }
  }
  return table;
}

// Queue BFS pruning table: dist[i] = exact distance from state 0, 255 = unseen.
function buildPruning(size: number, moves: number[], next: (i: number, m: number) => number): Uint8Array {
  const dist = new Uint8Array(size).fill(255);
  dist[0] = 0;
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  queue[tail++] = 0;
  let done = 1;
  while (head < tail) {
    const cur = queue[head++];
    const d = dist[cur];
    for (const m of moves) {
      const j = next(cur, m);
      if (dist[j] === 255) { dist[j] = d + 1; queue[tail++] = j; done++; }
    }
  }
  if (done !== size) throw new Error('pruning table incomplete: ' + done + '/' + size);
  return dist;
}

function initTables(): void {
  if (TB.ready) return;
  TB.twist = buildMoveTable(true, COORD.twist, N_TWIST);
  TB.flip = buildMoveTable(false, COORD.flip, N_FLIP);
  TB.frToBr = buildMoveTable(false, COORD.frToBr, N_FRTOBR);
  TB.urfToDlf = buildMoveTable(true, COORD.urfToDlf, N_URFTODLF);
  TB.urToDf = buildMoveTable(false, COORD.urToDf, N_URTODF);
  TB.urToUl = buildMoveTable(false, COORD.urToUl, N_URTOUL);
  TB.ubToDf = buildMoveTable(false, COORD.ubToDf, N_UBTODF);
  // Merge URtoUL (336 values that occur inside the subgroup) with UBtoDF into URtoDF.
  TB.merge = new Int32Array(336 * 336);
  const a = new Cube(), b = new Cube();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      COORD.urToUl.set(a, x);
      COORD.ubToDf.set(b, y);
      let bad = false;
      for (let i = 0; i < 8; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) { bad = true; break; }
          b.ep[i] = a.ep[i];
        }
      }
      TB.merge[x * 336 + y] = bad ? -1 : COORD.urToDf.get(b);
    }
  }
  const all18 = Array.from({ length: 18 }, (_, m) => m);
  TB.sliceTwist = buildPruning(N_SLICE * N_TWIST, all18, (i, m) => {
    const slice = i % N_SLICE, twist = (i / N_SLICE) | 0;
    return TB.twist[twist * 18 + m] * N_SLICE + ((TB.frToBr[slice * 24 * 18 + m] / 24) | 0);
  });
  TB.sliceFlip = buildPruning(N_SLICE * N_FLIP, all18, (i, m) => {
    const slice = i % N_SLICE, flip = (i / N_SLICE) | 0;
    return TB.flip[flip * 18 + m] * N_SLICE + ((TB.frToBr[slice * 24 * 18 + m] / 24) | 0);
  });
  TB.sliceUrfParity = buildPruning(24 * N_URFTODLF * 2, MOVES2, (i, m) => {
    const parity = i % 2, slice = ((i / 2) | 0) % 24, c = ((i / 2 / 24) | 0);
    return (TB.urfToDlf[c * 18 + m] * 24 + TB.frToBr[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  TB.sliceUrParity = buildPruning(24 * N_URTODF * 2, MOVES2, (i, m) => {
    const parity = i % 2, slice = ((i / 2) | 0) % 24, c = ((i / 2 / 24) | 0);
    return (TB.urToDf[c * 18 + m] * 24 + TB.frToBr[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  TB.ready = true;
}

// ---------------------------------------------------------------- two-phase search
// Phase 1 walks (flip, twist, slice) to the subgroup H = <U, D, R2, F2, L2, B2>
// by iterative deepening; every phase-1 endpoint is finished by a phase-2 search
// inside H. `first` stops at the first solution; otherwise the search keeps
// going for shorter ones until the node budget is spent. Returns the move list
// (face*3+power) or null, plus nodes spent.
function twoPhase(cube: Cube, opts: { maxLength?: number; nodes?: number; first?: boolean } = {}): { moves: number[] | null; nodes: number } {
  initTables();
  const maxLength = opts.maxLength ?? 22;
  const budget = opts.nodes ?? Infinity;
  const first = opts.first ?? false;
  const flip0 = COORD.flip.get(cube);
  const twist0 = COORD.twist.get(cube);
  const frToBr0 = COORD.frToBr.get(cube);
  const slice0 = (frToBr0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const urf0 = COORD.urfToDlf.get(cube);
  const urToUl0 = COORD.urToUl.get(cube);
  const ubToDf0 = COORD.ubToDf.get(cube);

  const path = new Int8Array(64);
  let best: number[] | null = null;
  let bestLen = maxLength + 1;
  let spent = 0;
  let stop = false;

  const dist1 = (flip: number, twist: number, slice: number): number =>
    Math.max(TB.sliceFlip[N_SLICE * flip + slice], TB.sliceTwist[N_SLICE * twist + slice]);
  const dist2 = (urToDf: number, urf: number, frToBr: number, parity: number): number =>
    Math.max(
      TB.sliceUrParity[(24 * urToDf + frToBr) * 2 + parity],
      TB.sliceUrfParity[(24 * urf + frToBr) * 2 + parity],
    );

  function phase2(depth: number, togo: number, urToDf: number, urf: number, frToBr: number, parity: number, last: number): boolean {
    if (++spent > budget) { stop = true; return false; }
    if (togo === 0) return dist2(urToDf, urf, frToBr, parity) === 0;
    if (dist2(urToDf, urf, frToBr, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, TB.urToDf[urToDf * 18 + m], TB.urfToDlf[urf * 18 + m], TB.frToBr[frToBr * 18 + m], PARITY_MOVE[parity][m], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1: number): void {
    let urf = urf0, frToBr = frToBr0, parity = parity0, urToUl = urToUl0, ubToDf = ubToDf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urf = TB.urfToDlf[urf * 18 + m];
      frToBr = TB.frToBr[frToBr * 18 + m];
      parity = PARITY_MOVE[parity][m];
      urToUl = TB.urToUl[urToUl * 18 + m];
      ubToDf = TB.ubToDf[ubToDf * 18 + m];
    }
    const urToDf = TB.merge[urToUl * 336 + ubToDf];
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urToDf, urf, frToBr, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urToDf, urf, frToBr, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (first) stop = true;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth: number, togo: number, flip: number, twist: number, slice: number, last: number): void {
    if (++spent > budget) { stop = true; return; }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, TB.flip[flip * 18 + m], TB.twist[twist * 18 + m], (TB.frToBr[slice * 24 * 18 + m] / 24) | 0, (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: Math.min(spent, budget) };
}

// ---------------------------------------------------------------- rotations
// The 24 orientation-preserving rotations of the cube, as 3x3 matrices whose
// rows are the images of the x, y, z axes. A rotated cube is the conjugation:
// move each facelet to its rotated position and relabel its colour by the face
// its normal rotates to. Solving the rotated cube and mapping the moves back
// through the inverse rotation solves the original.
const FACE_N: Record<string, number[]> = {
  U: [0, 1, 0], R: [1, 0, 0], F: [0, 0, 1], D: [0, -1, 0], L: [-1, 0, 0], B: [0, 0, -1],
};
function faceletPos(face: string, r: number, c: number): number[] {
  const x = c - 1, y = 1 - r;
  if (face === 'U') return [x, 1, r - 1];
  if (face === 'D') return [x, -1, 1 - r];
  if (face === 'F') return [x, y, 1];
  if (face === 'B') return [1 - c, y, -1];
  if (face === 'R') return [1, y, 1 - c];
  return [-1, y, c - 1]; // L
}
const IDX_POS: { p: number[]; n: number[]; face: string }[] = [];
const POS_KEY = new Map<string, number>();
for (let f = 0; f < 6; f++) {
  const face = FACE_LETTERS[f];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    const p = faceletPos(face, r, c), n = FACE_N[face], i = f * 9 + r * 3 + c;
    IDX_POS[i] = { p, n, face };
    POS_KEY.set(p + ',' + n, i);
  }
}
function matVec(m: number[][], v: number[]): number[] {
  return [
    m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
  ];
}
const ROT_MATS: number[][][] = [];
{
  const axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [-1, 0, 0], [0, -1, 0], [0, 0, -1]];
  for (const px of axes) for (const py of axes) {
    if (px[0] * py[0] + px[1] * py[1] + px[2] * py[2] !== 0) continue;
    const pz = [px[1] * py[2] - px[2] * py[1], px[2] * py[0] - px[0] * py[2], px[0] * py[1] - px[1] * py[0]];
    ROT_MATS.push([px, py, pz]);
  }
}
function rotFaceMap(m: number[][]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const f of FACE_LETTERS) {
    const nn = matVec(m, FACE_N[f]);
    map[f] = FACE_LETTERS.split('').find((g) => FACE_N[g].join() === nn.join())!;
  }
  return map;
}
function invMat(m: number[][]): number[][] {
  return [[m[0][0], m[1][0], m[2][0]], [m[0][1], m[1][1], m[2][1]], [m[0][2], m[1][2], m[2][2]]];
}
function conjRotate(s: string, m: number[][]): string {
  const fm = rotFaceMap(m);
  const out = new Array(54);
  for (let i = 0; i < 54; i++) {
    const { p, n } = IDX_POS[i];
    const j = POS_KEY.get(matVec(m, p) + ',' + matVec(m, n))!;
    out[j] = fm[s[i]];
  }
  return out.join('');
}
// Map a move list found on the rotated cube back to the original orientation.
function mapMovesBack(moves: number[], m: number[][]): number[] {
  const fm = rotFaceMap(invMat(m));
  return moves.map((mm) => {
    const name = moveName(mm);
    return FACE_LETTERS.indexOf(fm[name[0]]) * 3 + (name.length === 1 ? 0 : name[1] === '2' ? 1 : 2);
  });
}

function inverseCube(c: Cube): Cube {
  const inv = new Cube();
  for (let i = 0; i < 8; i++) { inv.cp[c.cp[i]] = i; inv.co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { inv.ep[c.ep[i]] = i; inv.eo[c.ep[i]] = c.eo[i]; }
  return inv;
}
function invertMoves(moves: number[]): number[] {
  return moves.slice().reverse().map((m) => {
    const f = (m / 3) | 0, pw = m % 3;
    return f * 3 + (pw === 0 ? 2 : pw === 2 ? 0 : 1);
  });
}

// ---------------------------------------------------------------- driver
const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR || '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const VIEW_NODES = 750_000; // node budget per orientation in the deepening pass
const STOP_AT = 16; // stop deepening a cube once a solution this short is found

function solveOne(facelets: string): number[] {
  const orig = cubeFromFacelets(facelets);
  const inv = inverseCube(orig);
  // Phase A: first solution from every orientation (24 rotations x original/inverse).
  const ranked: { len: number; tag: string; vi: number }[] = [];
  let best: number[] | null = null;
  for (const [tag, base] of [['orig', orig], ['inv', inv]] as const) {
    const baseStr = cubeToFacelets(base);
    for (let vi = 0; vi < 24; vi++) {
      const rc = cubeFromFacelets(conjRotate(baseStr, ROT_MATS[vi]));
      const r = twoPhase(rc, { maxLength: 22, first: true });
      if (r.moves) {
        let mapped = mapMovesBack(r.moves, ROT_MATS[vi]);
        if (tag === 'inv') mapped = invertMoves(mapped);
        // Safety: never trust a mapped solution without checking it.
        const chk = orig.clone();
        for (const m of mapped) chk.apply(m);
        if (!chk.isSolved()) continue;
        ranked.push({ len: mapped.length, tag, vi });
        if (!best || mapped.length < best.length) best = mapped;
      }
    }
  }
  if (!best) return [];
  // Phase B: deepen the most promising orientations, best first, until the
  // budget per cube is spent or the solution is short enough.
  ranked.sort((a, b) => a.len - b.len);
  for (const { tag, vi } of ranked) {
    if (best.length <= STOP_AT) break;
    const base = tag === 'orig' ? orig : inv;
    const rc = cubeFromFacelets(conjRotate(cubeToFacelets(base), ROT_MATS[vi]));
    const r = twoPhase(rc, { maxLength: 22, nodes: VIEW_NODES });
    if (r.moves) {
      let mapped = mapMovesBack(r.moves, ROT_MATS[vi]);
      if (tag === 'inv') mapped = invertMoves(mapped);
      const chk = orig.clone();
      for (const m of mapped) chk.apply(m);
      if (chk.isSolved() && mapped.length < best.length) best = mapped;
    }
  }
  return best;
}

function main(): void {
  const ids = readdirSync(INPUT_DIR)
    .filter((n) => /^[a-zA-Z0-9_-]+$/.test(n))
    .sort();
  for (const id of ids) {
    const facelets = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim();
    const moves = solveOne(facelets);
    const dir = join(OUTPUT_DIR, id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'solution.txt'), moves.map(moveName).join(' ') + '\n', 'utf8');
  }
}

main();
