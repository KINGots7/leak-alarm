import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadDotenv } from "dotenv";
import { matchVariants, tokenDecimals, type MatchAttempt, type NetConfig, type Variant } from "@leak-alarm/client";
import {
  QUESTIONS_PER_PAPER,
  checkCentreWording,
  deriveVariantKeypairVersioned,
  estimateStrength,
  normalizeQuestion,
  type NormalizationVersion,
  type VariantKeypair,
} from "@leak-alarm/keyderive";

export const HERE = dirname(fileURLToPath(import.meta.url));
export const OUTPUT_FILE = resolve(HERE, "seed-output.json");
export const PRIVATE_FILE = resolve(HERE, ".private-questions.json");

export const TESTNET = {
  rpcUrl: "https://soroban-testnet.stellar.org",
  networkPassphrase: "Test SDF Network ; September 2015",
  contractId: "CCOSLJRKWQ7P5XSVI3BRGRAJGGW5YQJE5QOICN3A3X3ZTMYM3ZGPJVPM",
  tokenId: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
};

/** Network config from ../.env (if present) with testnet defaults. Never logs secrets. */
export function loadConfig(): NetConfig & { tokenId: string } {
  loadDotenv({ path: resolve(HERE, "../.env"), quiet: true });
  return {
    rpcUrl: process.env.STELLAR_RPC_URL || TESTNET.rpcUrl,
    networkPassphrase: process.env.STELLAR_NETWORK_PASSPHRASE || TESTNET.networkPassphrase,
    contractId: process.env.CONTRACT_ID || TESTNET.contractId,
    tokenId: process.env.TOKEN_ID || TESTNET.tokenId,
  };
}

export async function decimalsOf(cfg: NetConfig, token: string) {
  return tokenDecimals(cfg, token);
}

export type CentreQs = { centre: string; questions: string[] };

/** Derive one pubkey per centre (v2 by default: first two questions). */
export async function deriveVariants(salt: Uint8Array, centres: CentreQs[], version: NormalizationVersion = 2): Promise<Variant[]> {
  const out: Variant[] = [];
  for (const c of centres) {
    const t = Date.now();
    const kp = await deriveVariantKeypairVersioned(version, { questions: c.questions, salt, centre: c.centre });
    console.log(`  derived ${c.centre.padEnd(14)} ${kp.publicKeyStrkey.slice(0, 10)}… (${Date.now() - t} ms, v${version})`);
    out.push({ centre: c.centre, pubkey: kp.publicKey });
  }
  return out;
}

/**
 * Try questions against EVERY centre (each has its own salt) and return the
 * single variant whose stored pubkey equals the derived one. Throws if more
 * than one matches. `attempts` default: v2 with the questions as given.
 */
export async function findMatchingVariant(
  salt: Uint8Array,
  variants: Variant[],
  questions: string[],
  attempts: MatchAttempt<NormalizationVersion>[] = [{ version: 2, questions }],
): Promise<{ index: number; kp: VariantKeypair; version: NormalizationVersion } | null> {
  const kps = new Map<string, VariantKeypair>();
  const r = await matchVariants(variants, attempts, async (a, centre, i) => {
    const kp = await deriveVariantKeypairVersioned(a.version, { questions: a.questions, salt, centre });
    kps.set(`${a.version}:${i}:${a.questions.join("\u0000")}`, kp);
    return kp.publicKey;
  });
  if (r.status === "ambiguous") throw new Error(`questions matched several centres: ${r.indices.join(", ")}`);
  if (r.status === "none") return null;
  const kp = kps.get(`${r.attempt.version}:${r.index}:${r.attempt.questions.join("\u0000")}`)!;
  return { index: r.index, kp, version: r.attempt.version };
}

/**
 * Create-side validation (same rules as the app): exactly two questions per
 * centre, not weak, no identical wording, no similar wording. Returns problems.
 */
export function validateCentres(centres: CentreQs[], opts: { allowWeak?: boolean } = {}): string[] {
  const problems: string[] = [];
  for (const c of centres) {
    if (c.questions.filter((q) => normalizeQuestion(q)).length !== QUESTIONS_PER_PAPER)
      problems.push(`${c.centre}: needs exactly Question 1 and Question 2`);
    if (!opts.allowWeak && estimateStrength(c.questions).level === "weak") problems.push(`${c.centre}: weak (guessable) wording`);
  }
  for (const x of checkCentreWording(centres))
    problems.push(`${centres[x.a]!.centre} vs ${centres[x.b]!.centre}: ${x.kind} wording`);
  return problems;
}

/** Parse a positional alarm id argument (`npm run x -- 7`). */
export function alarmIdArg(): bigint {
  const a = process.argv.slice(2).find((x) => /^\d+$/.test(x));
  if (!a) throw new Error("usage: <alarmId>");
  return BigInt(a);
}

export function readOutput(): any {
  return existsSync(OUTPUT_FILE) ? JSON.parse(readFileSync(OUTPUT_FILE, "utf8")) : {};
}

/** Move the old top-level (v1) layout of seed-output.json under "legacy". */
export function migrateOutput(prev: any): any {
  if (prev.legacy || !prev.alarms) return prev;
  const { alarms, issuer, createdAt, demoClaim, ...rest } = prev;
  return { ...rest, legacy: { issuer, createdAt, normalization: "v1", alarms, demoClaim } };
}

export function writeOutput(o: unknown) {
  writeFileSync(OUTPUT_FILE, JSON.stringify(o, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
}

export function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}
