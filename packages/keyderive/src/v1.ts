/**
 * LEGACY normalisation v1 ("leak-alarm-v1"). FROZEN: alarms created before the
 * v2 update (e.g. testnet alarms #1-#5) were derived with exactly this code.
 * Do not edit; it only exists so the claim page can still match old alarms.
 *
 *   normalizeQuestionV1: NFKC → lowercase → unify quotes/dashes → drop apostrophes
 *                        → \p{P}\p{S} become spaces → collapse whitespace → trim
 *   combineQuestionsV1:  normalise each, drop empties, join with " | "
 *   argon2 salt:         sha256("leak-alarm-v1" || salt16 || centre)
 */
import { centreSaltWithTag, deriveFromCombined, type DeriveInput, type VariantKeypair } from "./derive.js";

export const DOMAIN_TAG_V1 = "leak-alarm-v1";

// Curly quotes, primes and dash look-alikes that people (or word processors /
// OCR) substitute for each other.
const QUOTE_MAP: Record<string, string> = {
  "‘": "'", "’": "'", "‚": "'", "‛": "'", "′": "'", "`": "'", "´": "'",
  "“": '"', "”": '"', "„": '"', "‟": '"', "″": '"', "«": '"', "»": '"',
  "‐": "-", "‑": "-", "‒": "-", "–": "-", "—": "-", "―": "-", "−": "-",
};
const QUOTE_RE = new RegExp(`[${Object.keys(QUOTE_MAP).join("")}]`, "gu");

export function normalizeQuestionV1(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(QUOTE_RE, (c) => QUOTE_MAP[c] ?? c)
    .replace(/'/g, "")
    .replace(/[\p{P}\p{S}]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

/** v1: normalise each question, drop empty ones and join with " | " (order matters). */
export function combineQuestionsV1(list: string[]): string {
  return list.map(normalizeQuestionV1).filter((q) => q.length > 0).join(" | ");
}

export function centreSaltV1(salt: Uint8Array, centre: string): Promise<Uint8Array> {
  return centreSaltWithTag(DOMAIN_TAG_V1, salt, centre);
}

/** v1 derivation: the user's boxes as-is (1-3 of them), v1 normalisation, " | " join, v1 tag. */
export function deriveVariantKeypairV1(input: DeriveInput): Promise<VariantKeypair> {
  return deriveFromCombined(combineQuestionsV1(input.questions), DOMAIN_TAG_V1, input.salt, input.centre, input.params);
}
