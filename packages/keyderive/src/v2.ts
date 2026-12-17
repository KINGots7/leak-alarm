/**
 * Normalisation v2 ("leak-alarm-v2"). FROZEN once alarms exist with it: any
 * change here changes every v2 public key. Bump to v3 instead of editing.
 *
 * Policy: a paper is identified by its FIRST TWO questions, in order.
 *
 * normalizeQuestion(text):
 *   1. NFKC (³→3, ⁻→−, full-width → ASCII, ① → 1, ligatures …) and lowercase
 *   2. remove mark tags anywhere: "[10 marks]", "(5 marks)", "[1 mark]", "(10 mks)", "[Total: 20 marks]", "(4 pts)"
 *   3. strip LEADING question labels, repeatedly (so "1. (a)" goes too):
 *        "1." "1:" "2)" "(2)" "1a)" "(1a)"    numbers (but "25.0 …" is kept: a dot followed by a digit is a decimal)
 *        "Q1" "Q1:" "Q1." "Q.1" "Question 1:" (a digit is required after Q / Question)
 *        "(a)" "a)" "(iv)" "iv)"              letters / roman numerals i–x with a closing bracket
 *        "i." "ii." "iv." … "x."              roman numerals i–x with a dot, only when followed by whitespace
 *      NOT stripped: a bare letter with a dot ("a.", "b."), because "a" is a word and the rule
 *      has to be unambiguous. "A student …" keeps its "A".
 *   4. drop every character that is not a letter, digit or combining mark (\p{L}\p{N}\p{M}):
 *      punctuation, symbols, ^, -, quotes and ALL whitespace. What is left is concatenated:
 *      "cm^3" / "cm³" / "cm 3" → "cm3", "dm⁻³" / "dm^-3" / "dm-3" → "dm3", "25.0 cm" → "250cm".
 *   Every letter and digit inside the question is kept, so a changed word or number gives another key.
 *
 * combineQuestions(list): normalise each, drop empties, join with "|" (ORDER MATTERS).
 * argon2 salt: sha256("leak-alarm-v2" || salt16 || normalizeCentre(centre)).
 */
import { centreSaltWithTag, deriveFromCombined, type DeriveInput, type VariantKeypair } from "./derive.js";

export const DOMAIN_TAG_V2 = "leak-alarm-v2";
/** The policy: claimants and issuers always use the first two questions of the paper. */
export const QUESTIONS_PER_PAPER = 2;

const MARK_TAG_RE =
  /[[(]\s*(?:total\s*[:\-]?\s*)?\d+(?:[.,]\d+)?\s*(?:marks?|mks?|pts?|points?)\s*[\])]/gu;

const ROMAN = "(?:viii|vii|iii|ix|iv|vi|ii|x|v|i)";
const LEADING_LABELS: RegExp[] = [
  /^question\s*\d+[a-z]?\s*[.:)]?/u,
  /^q\s*\.?\s*\d+[a-z]?\s*[.:)]?/u,
  new RegExp(`^\\(\\s*(?:\\d+[a-z]?|[a-z]|${ROMAN})\\s*\\)`, "u"),
  new RegExp(`^(?:\\d+[a-z]?|[a-z]|${ROMAN})\\)`, "u"),
  /^\d+[a-z]?\s*[.:](?!\d)/u,
  new RegExp(`^${ROMAN}\\.(?=\\s)`, "u"),
];

/** Remove mark tags ("[10 marks]", "(5 mks)" …) from raw text, keeping everything else as typed. */
export function removeMarkTags(text: string): string {
  return text.replace(new RegExp(MARK_TAG_RE.source, "giu"), " ").trim();
}

/** NFKC + lowercase + mark tags removed + leading labels stripped (punctuation still present). */
export function stripLabels(text: string): string {
  let s = text.normalize("NFKC").toLowerCase().replace(MARK_TAG_RE, " ").trimStart();
  for (let guard = 0; guard < 8; guard++) {
    const re = LEADING_LABELS.find((r) => r.test(s));
    if (!re) break;
    s = s.replace(re, "").trimStart();
  }
  return s;
}

/** Word-level tokens of one question after v2 cleanup (used for strength and similarity). */
export function tokenizeQuestion(text: string): string[] {
  return stripLabels(text)
    .split(/[^\p{L}\p{N}\p{M}]+/u)
    .filter((t) => t.length > 0);
}

/** v2 canonical form: only letters, digits and combining marks, concatenated. */
export function normalizeQuestion(text: string): string {
  return tokenizeQuestion(text).join("");
}

/** v2: normalise each question, drop empties, join with "|" (ORDER MATTERS). */
export function combineQuestions(list: string[]): string {
  return list.map(normalizeQuestion).filter((q) => q.length > 0).join("|");
}

export function centreSalt(salt: Uint8Array, centre: string): Promise<Uint8Array> {
  return centreSaltWithTag(DOMAIN_TAG_V2, salt, centre);
}

/** v2 derivation. Pass exactly the first two questions of the paper. */
export function deriveVariantKeypair(input: DeriveInput): Promise<VariantKeypair> {
  return deriveFromCombined(combineQuestions(input.questions), DOMAIN_TAG_V2, input.salt, input.centre, input.params);
}

// ---------------------------------------------------------------------------
// Splitting a pasted block into questions
// ---------------------------------------------------------------------------

/** A top-level question number at the start of a line: "1." "2)" "(3)" "Q2:" "Question 2". Not "(a)". */
const LINE_LABEL_RE = /^\s*(?:question\s*\d+[a-z]?\b|q\s*\.?\s*\d+[a-z]?\b|\(\s*\d+[a-z]?\s*\)|\d+[a-z]?\s*[.:)](?!\d))/iu;

const hasText = (s: string) => normalizeQuestion(s).length > 0;

/** The question number of a numbered line ("1." "Q1" "Question 1" "(1)" → 1). */
function firstNumber(line: string): number | undefined {
  const m = LINE_LABEL_RE.exec(line);
  const d = m ? /\d+/u.exec(m[0]) : null;
  return d ? Number(d[0]) : undefined;
}

/** "Page 1 of 4 · DO NOT TURN OVER …" / "Page 2/4". */
const PAGE_FOOTER_RE = /^\s*page\s+\d+\s*(?:of|\/)\s*\d+\b/iu;

/**
 * Remove page-footer lines from a chunk. In the last chunk everything from the
 * footer on (e.g. a centre stamp printed under it) is dropped too.
 */
function stripPageFooter(chunk: string, last: boolean): string {
  const lines = chunk.split("\n");
  const at = lines.findIndex((l) => PAGE_FOOTER_RE.test(l));
  if (at < 0) return chunk;
  if (last) return lines.slice(0, at).join("\n");
  return lines.filter((l) => !PAGE_FOOTER_RE.test(l)).join("\n");
}

function splitInline(text: string): string[] {
  // "…dm⁻³. 2. A 15.0 g sample…" (line breaks lost when copying from a PDF).
  // Only the NEXT expected number counts, and only right after the end of a sentence.
  const out: string[] = [];
  let rest = text;
  for (let n = 2; n < 50; n++) {
    const re = new RegExp(
      `[.?!)\\]]\\s+((?:question\\s*${n}|q\\s*\\.?\\s*${n}|\\(\\s*${n}\\s*\\)|${n}\\s*[.)])(?!\\d)\\s*(?=\\p{L}))`,
      "iu",
    );
    const m = re.exec(rest);
    if (!m) break;
    const at = m.index + m[0].length - m[1]!.length;
    out.push(rest.slice(0, at));
    rest = rest.slice(at);
  }
  out.push(rest);
  return out;
}

/**
 * Split a pasted block (e.g. the whole paper) into questions, in order.
 * 1. Lines starting with a top-level number ("1." "2)" "(2)" "Q2:" "Question 2") start a new question.
 *    If the first numbered line is Question 1, everything above it (the paper header: university,
 *    course, instructions, "SECTION A" …) is ignored; otherwise text before it is its own question.
 *    Page-footer lines ("Page 1 of 4 · …") are dropped; in the last question, so is anything below one.
 * 2. Otherwise blank lines separate questions.
 * 3. Otherwise "… end of sentence. 2. Next question" inside one line.
 * Chunks with no letters/digits (e.g. a lone "[10 marks]") are dropped. Returns trimmed original text.
 */
export function splitQuestions(text: string): string[] {
  const lines = text.normalize("NFKC").split(/\r\n|\r|\n/);
  const starts = lines.flatMap((l, i) => (LINE_LABEL_RE.test(l) ? [i] : []));
  let chunks: string[] = [];
  if (starts.length > 0) {
    // Paper header (university, course, instructions, "SECTION A" …) above Question 1 is not a question.
    const firstIsQ1 = firstNumber(lines[starts[0]!]!) === 1;
    const bounds = starts[0] === 0 || firstIsQ1 ? starts : [0, ...starts];
    chunks = bounds.map((b, k) => lines.slice(b, bounds[k + 1] ?? lines.length).join("\n"));
    chunks = chunks.map((c, k) => stripPageFooter(c, k === chunks.length - 1));
  }
  if (chunks.filter(hasText).length < 2) chunks = text.normalize("NFKC").split(/(?:\r\n|\r|\n)\s*(?:\r\n|\r|\n)/);
  if (chunks.filter(hasText).length < 2) chunks = splitInline(text.normalize("NFKC").replace(/\s+/gu, " "));
  return chunks.map((c) => c.trim()).filter(hasText);
}

export interface PreparedQuestions {
  /** Exactly QUESTIONS_PER_PAPER questions when `error` is unset. */
  questions: string[];
  /** How many questions were found in the input. */
  found: number;
  /** True when one box was split into several questions. */
  autoSplit: boolean;
  note?: string;
  error?: string;
}

/**
 * Claim-side input handling. Accepts either layout:
 *  - one box holding the pasted paper (or both questions): split it with splitQuestions;
 *  - two (or more) boxes: used as-is, in order.
 * Always returns the FIRST TWO questions; extra ones are ignored with a note.
 */
export function prepareQuestions(boxes: string[]): PreparedQuestions {
  const filled = boxes.filter(hasText);
  if (filled.length === 0) return { questions: [], found: 0, autoSplit: false, error: "Type the first two questions of the paper." };
  let list = filled;
  let autoSplit = false;
  if (filled.length === 1) {
    list = splitQuestions(filled[0]!);
    autoSplit = list.length > 1;
  }
  const found = list.length;
  if (found < QUESTIONS_PER_PAPER) {
    return {
      questions: list,
      found,
      autoSplit,
      error: "Only one question found. Type the first two questions of the paper (Question 1 and Question 2), in order.",
    };
  }
  const questions = list.slice(0, QUESTIONS_PER_PAPER);
  let note: string | undefined;
  if (found > QUESTIONS_PER_PAPER) {
    note = `Found ${found} questions; using the first two (the rule is always Question 1 and Question 2).`;
  } else if (autoSplit) {
    note = "Split your text into Question 1 and Question 2.";
  }
  return { questions, found, autoSplit, note };
}
