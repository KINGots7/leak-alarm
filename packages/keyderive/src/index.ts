/**
 * @leak-alarm/keyderive
 *
 * Turns the text of exam questions into an ed25519 keypair, in the browser or
 * in Node. Whoever can type the same first two questions (modulo numbering,
 * case, spacing, punctuation, symbols and mark tags) derives the same key.
 *
 * v2 (current, "leak-alarm-v2"):
 *   [q1, q2] --normalizeQuestion each--> letters+digits only --join "|"--> combined
 *   argon2id(password = combined, salt = sha256("leak-alarm-v2" || salt16 || centre))
 *     --> 32-byte seed --> ed25519 keypair
 *
 * v1 (legacy, "leak-alarm-v1") is exported with a V1 suffix for alarms created
 * before the v2 update. See src/v1.ts and src/v2.ts for the exact rules.
 */
export {
  DEFAULT_KDF_PARAMS,
  centreSaltWithTag,
  type DeriveInput,
  type KdfParams,
  type VariantKeypair,
} from "./derive.js";
export {
  DOMAIN_TAG_V2,
  DOMAIN_TAG_V2 as DOMAIN_TAG,
  QUESTIONS_PER_PAPER,
  centreSalt,
  combineQuestions,
  deriveVariantKeypair,
  normalizeQuestion,
  prepareQuestions,
  removeMarkTags,
  splitQuestions,
  stripLabels,
  tokenizeQuestion,
  type PreparedQuestions,
} from "./v2.js";
export { DOMAIN_TAG_V1, centreSaltV1, combineQuestionsV1, deriveVariantKeypairV1, normalizeQuestionV1 } from "./v1.js";
export {
  FRAMING_WARNING,
  SHORT_TOKEN_LEN,
  SIMILAR_EDIT_DISTANCE,
  SIMILAR_MAX_TOKENS,
  boundedLevenshtein,
  checkCentreWording,
  compareWording,
  tokenDiff,
  type WordingComparison,
  type WordingIssue,
} from "./similarity.js";
export { bytesToHex, equalBytes, hexToBytes, normalizeCentre, randomSalt, sha256 } from "./util.js";

import { QUESTIONS_PER_PAPER, tokenizeQuestion } from "./v2.js";
import { deriveVariantKeypair } from "./v2.js";
import { deriveVariantKeypairV1 } from "./v1.js";
import type { DeriveInput, VariantKeypair } from "./derive.js";

export type NormalizationVersion = 1 | 2;

/** Derive with an explicit normalisation version (2 = current, 1 = legacy). */
export function deriveVariantKeypairVersioned(version: NormalizationVersion, input: DeriveInput): Promise<VariantKeypair> {
  return version === 1 ? deriveVariantKeypairV1(input) : deriveVariantKeypair(input);
}

export type StrengthLevel = "weak" | "ok" | "strong";
export interface Strength {
  bits: number;
  level: StrengthLevel;
  reasons: string[];
  chars: number;
  words: number;
  distinctWords: number;
}

export const MIN_CHARS = 60;
export const MIN_WORDS = 10;

/**
 * Very rough guessability estimate of the questions, measured on the v2 text:
 * `chars` = letters+digits after v2 normalisation, `words` = v2 tokens.
 * Model: each distinct word is ~ one pick from a ~2^7 subject vocabulary
 * (attackers know the syllabus, so we stay conservative), repeated words add
 * ~1 bit, numbers add ~3.3 bits per digit; capped by ~1.5 bits/char.
 * It is a UI hint, not a proof.
 * Policy: < 60 chars or < 10 words is always "weak". Use the first two questions.
 */
export function estimateStrength(questions: string[]): Strength {
  const parts = questions.map(tokenizeQuestion).filter((t) => t.length > 0);
  const words = parts.flat();
  const combined = words.join("");
  const distinct = new Set(words);
  const digits = (combined.match(/\p{Nd}/gu) ?? []).length;
  const raw = distinct.size * 7 + (words.length - distinct.size) * 1 + digits * 3.3;
  const bits = Math.round(Math.min(raw, combined.length * 1.5));

  const reasons: string[] = [];
  let level: StrengthLevel;
  if (combined.length < MIN_CHARS) reasons.push(`Too short: ${combined.length}/${MIN_CHARS} letters and digits.`);
  if (words.length < MIN_WORDS) reasons.push(`Too few words: ${words.length}/${MIN_WORDS}.`);
  if (reasons.length > 0) {
    level = "weak";
  } else if (bits >= 160 && parts.length >= QUESTIONS_PER_PAPER) {
    level = "strong";
  } else {
    level = "ok";
  }
  if (parts.length < QUESTIONS_PER_PAPER) reasons.push("Enter both Question 1 and Question 2 of the paper.");
  if (distinct.size > 0 && distinct.size / words.length < 0.5) reasons.push("Lots of repeated words.");
  if (level !== "weak" && bits < 160) reasons.push("Longer, more specific questions (names, numbers) raise the bar.");
  return { bits, level, reasons, chars: combined.length, words: words.length, distinctWords: distinct.size };
}

import { combineQuestionsV1 } from "./v1.js";
import { combineQuestions, prepareQuestions, removeMarkTags, splitQuestions, normalizeQuestion as normalizeV2, type PreparedQuestions } from "./v2.js";

/**
 * Read keyboard stand-ins as the symbols printed on the paper, so a claimant who types
 * "N3,000" or "6 x 10^23" matches a paper that printed "₦3,000" / "6 × 10²³" (v2 drops
 * symbols like ₦ and × but keeps the letters N and x):
 *  - "N"/"n" right before a number (optionally after spaces), not inside a word → "₦";
 *  - a standalone "x"/"X" between two numbers ("6 x 10", "6x10") → "×".
 * Applied to the raw text before normalisation; the v2 normalisation itself is unchanged.
 */
export function typedSymbolsToUnicode(text: string): string {
  return text
    .replace(/(^|[^\p{L}\p{N}\p{M}])[Nn]\s*(?=\d)/gu, "$1₦")
    .replace(/(\d)\s*[xX]\s*(?=\d)/gu, "$1 × ");
}

/**
 * Spaced "x" between operands, as typed for a printed "×" in a formula ("n x R x T",
 * "(a + b) x (c + d)"). A standalone "x"/"X" with horizontal whitespace on BOTH sides
 * becomes "×" only when
 *  - the text just before the spaces is a closing bracket ")", "]", "}", a token ending
 *    in a digit ("10", "R1", "10²"), or a single letter (optionally followed by digits:
 *    "n", "R", "x2"), and
 *  - the text just after the spaces is an opening bracket "(", "[", "{", a token starting
 *    with a digit, or a single letter (optionally followed by digits).
 * Multi-letter words on either side block it, so "find x and y", "the x axis", "2 x + 3",
 * "x = 4", "solve for x", "find x." stay as typed; words containing x ("max", "box",
 * "x-ray", "explain") are never touched because the x must stand alone between spaces.
 * Used only for an extra claim attempt; the v2 normalisation is unchanged.
 */
const OPERAND_BEFORE = /(?:[)\]}]|\p{N}|(?:^|[^\p{L}\p{N}\p{M}])\p{L}\p{M}*\p{N}*)[^\S\r\n]+$/u;
const OPERAND_AFTER = /^[^\S\r\n]+(?:[(\[{]|\p{N}|\p{L}\p{M}*\p{N}*(?![\p{L}\p{N}\p{M}]))/u;
export function spacedTimesToUnicode(text: string): string {
  return text.replace(/[xX]/g, (x, at: number) =>
    OPERAND_BEFORE.test(text.slice(0, at)) && OPERAND_AFTER.test(text.slice(at + 1)) ? "×" : x);
}

export interface ClaimAttempt {
  version: NormalizationVersion;
  questions: string[];
  label: string;
}

/**
 * Everything the claim page tries, in order:
 *  1. v2: the first two questions (one pasted box is auto-split);
 *     then, only if it changes anything, the same text with keyboard stand-ins read as the
 *     printed symbols (see typedSymbolsToUnicode) before the unchanged v2 normalisation;
 *     then, only if its normalised text differs from both earlier v2 attempts, that text
 *     with a spaced " x " between letters/digits/brackets also read as "×"
 *     (see spacedTimesToUnicode), so "n x R x T" matches a printed "n × R × T";
 *  2. legacy v1: the boxes exactly as typed (v1 alarms used 1-3 boxes);
 *  3. legacy v1: a single pasted box split into its first 2 and first 3 questions
 *     (as pasted, and with mark tags such as "[10 marks]" removed, which v1 did not ignore).
 * Duplicate v1 inputs (same v1 combined text) are skipped.
 */
export function buildClaimAttempts(boxes: string[]): { prepared: PreparedQuestions; attempts: ClaimAttempt[] } {
  const prepared = prepareQuestions(boxes);
  const attempts: ClaimAttempt[] = [];
  if (!prepared.error) {
    attempts.push({ version: 2, questions: prepared.questions, label: "v2" });
    const typed = prepared.questions.map(typedSymbolsToUnicode);
    if (combineQuestions(typed) !== combineQuestions(prepared.questions)) {
      attempts.push({ version: 2, questions: typed, label: "v2 (N→₦, x→×)" });
    }
    const spaced = typed.map(spacedTimesToUnicode);
    const spacedKey = combineQuestions(spaced);
    if (attempts.every((a) => combineQuestions(a.questions) !== spacedKey)) {
      attempts.push({ version: 2, questions: spaced, label: "v2 (N→₦, x→×, spaced x→×)" });
    }
  }
  const seen = new Set<string>();
  const addV1 = (questions: string[], label: string) => {
    const key = combineQuestionsV1(questions);
    if (!key || seen.has(key) || questions.length > 3) return;
    seen.add(key);
    attempts.push({ version: 1, questions, label });
  };
  const filled = boxes.filter((b) => normalizeV2(b).length > 0);
  addV1(filled, "legacy v1 (boxes as typed)");
  if (filled.length === 1) {
    const parts = splitQuestions(filled[0]!);
    const clean = parts.map(removeMarkTags);
    if (parts.length >= 2) {
      addV1(parts.slice(0, 2), "legacy v1 (first two pasted questions)");
      addV1(clean.slice(0, 2), "legacy v1 (first two pasted questions, no mark tags)");
    }
    if (parts.length >= 3) {
      addV1(parts.slice(0, 3), "legacy v1 (first three pasted questions)");
      addV1(clean.slice(0, 3), "legacy v1 (first three pasted questions, no mark tags)");
    }
  }
  return { prepared, attempts };
}
