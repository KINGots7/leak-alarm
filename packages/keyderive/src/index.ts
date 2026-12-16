/**
 * @leak-alarm/keyderive
 *
 * Turns the text of exam questions into an ed25519 keypair, in the browser or
 * in Node. Whoever can type the same questions (modulo case, spacing,
 * punctuation and quote style) derives the same key.
 *
 *   text --normalizeQuestion--> canonical text
 *   [q1, q2, q3] --combineQuestions--> "q1 | q2 | q3"   (ORDER MATTERS)
 *   argon2id(password = combined, salt = sha256("leak-alarm-v1" || salt16 || centre))
 *     --> 32-byte seed --> ed25519 keypair
 */
import { argon2id, createSHA256 } from "hash-wasm";
import { Keypair } from "@stellar/stellar-base";
import { Buffer } from "buffer";

export const DOMAIN_TAG = "leak-alarm-v1";

export interface KdfParams {
  /** Memory in KiB. Default 65536 (64 MB). */
  memorySize: number;
  iterations: number;
  parallelism: number;
  hashLength: number;
}

export const DEFAULT_KDF_PARAMS: Readonly<KdfParams> = Object.freeze({
  memorySize: 65536,
  iterations: 3,
  parallelism: 1,
  hashLength: 32,
});

const enc = new TextEncoder();

// Curly quotes, primes and dash look-alikes that people (or word processors /
// OCR) substitute for each other. Mapped first so behaviour is explicit even
// though they are punctuation and get stripped anyway.
const QUOTE_MAP: Record<string, string> = {
  "‘": "'", "’": "'", "‚": "'", "‛": "'", "′": "'", "`": "'", "´": "'",
  "“": '"', "”": '"', "„": '"', "‟": '"', "″": '"', "«": '"', "»": '"',
  "‐": "-", "‑": "-", "‒": "-", "–": "-", "—": "-", "―": "-", "−": "-",
};
const QUOTE_RE = new RegExp(`[${Object.keys(QUOTE_MAP).join("")}]`, "gu");

/**
 * Canonical form of one question:
 * NFKC → lowercase → unify quotes/dashes → drop apostrophes (so "don't" ==
 * "dont") → every other punctuation/symbol char becomes a space → collapse
 * whitespace → trim. Letters, digits and combining marks of every script are
 * kept.
 */
export function normalizeQuestion(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(QUOTE_RE, (c) => QUOTE_MAP[c] ?? c)
    .replace(/'/g, "")
    .replace(/[\p{P}\p{S}]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

/**
 * Normalise each question, drop empty ones and join with " | ".
 * ORDER MATTERS: questions must be entered in the order they appear on the
 * paper; ["a", "b"] and ["b", "a"] derive different keys.
 */
export function combineQuestions(list: string[]): string {
  return list.map(normalizeQuestion).filter((q) => q.length > 0).join(" | ");
}

/** Lowercased, NFKC-normalised, trimmed centre name (used in the salt). */
export function normalizeCentre(centre: string): string {
  return centre.normalize("NFKC").toLowerCase().trim();
}

export async function sha256(data: Uint8Array): Promise<Uint8Array> {
  const h = await createSHA256();
  h.init();
  h.update(data);
  return h.digest("binary");
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** argon2 salt = sha256(utf8("leak-alarm-v1") || salt16 || utf8(normalizeCentre(centre))). */
export async function centreSalt(salt: Uint8Array, centre: string): Promise<Uint8Array> {
  if (salt.length !== 16) throw new Error("kdf salt must be exactly 16 bytes");
  return sha256(concat(enc.encode(DOMAIN_TAG), salt, enc.encode(normalizeCentre(centre))));
}

export interface DeriveInput {
  questions: string[];
  salt: Uint8Array;
  centre: string;
  params?: Partial<KdfParams>;
}

export interface VariantKeypair {
  /** Raw 32-byte ed25519 public key (what goes on-chain). */
  publicKey: Uint8Array;
  /** Same key as a Stellar G... strkey (handy for display only). */
  publicKeyStrkey: string;
  /** ed25519 signature (64 bytes) over `msg`. */
  sign(msg: Uint8Array): Uint8Array;
}

/**
 * Derive the variant keypair for one centre. The seed lives only inside the
 * returned closure.
 */
export async function deriveVariantKeypair(input: DeriveInput): Promise<VariantKeypair> {
  const params: KdfParams = { ...DEFAULT_KDF_PARAMS, ...input.params };
  if (params.hashLength !== 32) throw new Error("hashLength must be 32 (ed25519 seed)");
  const combined = combineQuestions(input.questions);
  if (combined.length === 0) throw new Error("no question text");
  const salt = await centreSalt(input.salt, input.centre);
  const seed = await argon2id({
    password: enc.encode(combined),
    salt,
    memorySize: params.memorySize,
    iterations: params.iterations,
    parallelism: params.parallelism,
    hashLength: params.hashLength,
    outputType: "binary",
  });
  const kp = Keypair.fromRawEd25519Seed(Buffer.from(seed));
  seed.fill(0);
  return {
    publicKey: new Uint8Array(kp.rawPublicKey()),
    publicKeyStrkey: kp.publicKey(),
    sign: (msg: Uint8Array) => new Uint8Array(kp.sign(Buffer.from(msg))),
  };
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
 * Very rough guessability estimate of the combined, normalised text.
 * Model: each distinct word is ~ one pick from a ~2^7 subject vocabulary
 * (attackers know the syllabus, so we stay conservative), repeated words add
 * ~1 bit, numbers add ~3.3 bits per digit; capped by ~1.5 bits/char.
 * It is a UI hint, not a proof.
 * Policy: < 60 chars or < 10 words is always "weak". 2-3 questions recommended.
 */
export function estimateStrength(questions: string[]): Strength {
  const nonEmpty = questions.map(normalizeQuestion).filter((q) => q.length > 0);
  const combined = nonEmpty.join(" ");
  const words = combined.length ? combined.split(" ") : [];
  const distinct = new Set(words);
  const digits = (combined.match(/\p{Nd}/gu) ?? []).length;
  const raw = distinct.size * 7 + (words.length - distinct.size) * 1 + digits * 3.3;
  const bits = Math.round(Math.min(raw, combined.length * 1.5));

  const reasons: string[] = [];
  let level: StrengthLevel;
  if (combined.length < MIN_CHARS) reasons.push(`Too short: ${combined.length}/${MIN_CHARS} characters.`);
  if (words.length < MIN_WORDS) reasons.push(`Too few words: ${words.length}/${MIN_WORDS}.`);
  if (reasons.length > 0) {
    level = "weak";
  } else if (bits >= 160 && nonEmpty.length >= 2) {
    level = "strong";
  } else {
    level = "ok";
  }
  if (nonEmpty.length < 2) reasons.push("Use 2-3 questions; one question alone is easier to guess.");
  if (distinct.size > 0 && distinct.size / words.length < 0.5) reasons.push("Lots of repeated words.");
  if (level !== "weak" && bits < 160) reasons.push("Longer, more specific questions (names, numbers) raise the bar.");
  return { bits, level, reasons, chars: combined.length, words: words.length, distinctWords: distinct.size };
}

export function randomSalt(): Uint8Array {
  const s = new Uint8Array(16);
  globalThis.crypto.getRandomValues(s);
  return s;
}

export function bytesToHex(b: Uint8Array): string {
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

export function hexToBytes(hex: string): Uint8Array {
  const h = hex.trim().replace(/^0x/, "");
  if (h.length % 2 !== 0 || /[^0-9a-fA-F]/.test(h)) throw new Error("invalid hex");
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i]! ^ b[i]!;
  return d === 0;
}
