/**
 * Wording checks between centres (create flow). Pure functions, no KDF.
 *
 * Identical wording (after v2 normalisation) means two centres share a key:
 * a leak can't be attributed, so it is always blocked.
 *
 * Similar wording is a framing risk: a leaker holding centre A's paper could
 * try about a thousand small edits of A's text, derive keys for centre B and
 * claim as B. The check flags a pair as "similar" when
 *   - the v2-normalised combined texts are fewer than SIMILAR_EDIT_DISTANCE characters apart, or
 *   - a word-level diff shows at most SIMILAR_MAX_TOKENS differing tokens on each side,
 *     each at most SHORT_TOKEN_LEN characters long (e.g. only one number changed).
 */
import { combineQuestions, tokenizeQuestion } from "./v2.js";

export const SIMILAR_EDIT_DISTANCE = 8;
export const SIMILAR_MAX_TOKENS = 2;
export const SHORT_TOKEN_LEN = 8;

export const FRAMING_WARNING =
  "A leaker holding centre A's paper could try about a thousand small edits to produce centre B's key and frame centre B. " +
  "Make each centre's wording differ in several places (different numbers AND rephrased sentences).";

/** Levenshtein distance over code points, computed only up to `max`; returns max + 1 when larger. */
export function boundedLevenshtein(a: string, b: string, max: number): number {
  const A = Array.from(a);
  const B = Array.from(b);
  const n = A.length;
  const m = B.length;
  const BIG = max + 1;
  if (Math.abs(n - m) > max) return BIG;
  let prev = new Array<number>(m + 2).fill(BIG);
  let cur = new Array<number>(m + 2).fill(BIG);
  for (let j = 0; j <= Math.min(m, max); j++) prev[j] = j;
  for (let i = 1; i <= n; i++) {
    const lo = Math.max(1, i - max);
    const hi = Math.min(m, i + max);
    cur[lo - 1] = lo - 1 === 0 ? (i <= max ? i : BIG) : BIG;
    let rowMin = cur[lo - 1]!;
    for (let j = lo; j <= hi; j++) {
      const cost = A[i - 1] === B[j - 1] ? 0 : 1;
      const v = Math.min(prev[j - 1]! + cost, prev[j]! + 1, cur[j - 1]! + 1, BIG);
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (hi + 1 <= m + 1) cur[hi + 1] = BIG;
    if (rowMin > max) return BIG;
    [prev, cur] = [cur, prev];
  }
  return Math.min(prev[m]!, BIG);
}

/** Tokens that differ between two token lists (LCS diff), grouped into runs. */
export function tokenDiff(a: string[], b: string[]): { onlyA: string[]; onlyB: string[]; runs: number } {
  const n = a.length;
  const m = b.length;
  const L: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) L[i]![j] = a[i] === b[j] ? L[i + 1]![j + 1]! + 1 : Math.max(L[i + 1]![j]!, L[i]![j + 1]!);
  const onlyA: string[] = [];
  const onlyB: string[] = [];
  let runs = 0;
  let inRun = false;
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      i++;
      j++;
      inRun = false;
      continue;
    }
    if (!inRun) runs++;
    inRun = true;
    if (j < m && (i >= n || L[i]![j + 1]! >= L[i + 1]![j]!)) onlyB.push(b[j++]!);
    else onlyA.push(a[i++]!);
  }
  return { onlyA, onlyB, runs };
}

export interface WordingComparison {
  identical: boolean;
  similar: boolean;
  /** Character edit distance of the combined v2 text, capped at SIMILAR_EDIT_DISTANCE + 1. */
  editDistance: number;
  onlyA: string[];
  onlyB: string[];
  runs: number;
}

const paperTokens = (qs: string[]) =>
  qs.map(tokenizeQuestion).filter((t) => t.length > 0).flatMap((t, k) => (k === 0 ? t : ["|", ...t]));

export function compareWording(a: string[], b: string[]): WordingComparison {
  const ca = combineQuestions(a);
  const cb = combineQuestions(b);
  const identical = ca.length > 0 && ca === cb;
  const editDistance = boundedLevenshtein(ca, cb, SIMILAR_EDIT_DISTANCE);
  const { onlyA, onlyB, runs } = tokenDiff(paperTokens(a), paperTokens(b));
  const fewShortTokens =
    onlyA.length <= SIMILAR_MAX_TOKENS &&
    onlyB.length <= SIMILAR_MAX_TOKENS &&
    [...onlyA, ...onlyB].every((t) => t.length <= SHORT_TOKEN_LEN);
  const similar = !identical && ca.length > 0 && cb.length > 0 && (editDistance < SIMILAR_EDIT_DISTANCE || fewShortTokens);
  return { identical, similar, editDistance, onlyA, onlyB, runs };
}

export interface WordingIssue {
  kind: "identical" | "similar";
  /** Indexes into the centres list, a < b. */
  a: number;
  b: number;
  comparison: WordingComparison;
}

/** Pairwise check of every centre's (first two) questions. */
export function checkCentreWording(centres: { questions: string[] }[]): WordingIssue[] {
  const out: WordingIssue[] = [];
  for (let a = 0; a < centres.length; a++)
    for (let b = a + 1; b < centres.length; b++) {
      const c = compareWording(centres[a]!.questions, centres[b]!.questions);
      if (c.identical) out.push({ kind: "identical", a, b, comparison: c });
      else if (c.similar) out.push({ kind: "similar", a, b, comparison: c });
    }
  return out;
}
