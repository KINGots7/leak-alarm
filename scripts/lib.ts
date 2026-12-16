import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadDotenv } from "dotenv";
import { type NetConfig, type Variant, tokenDecimals } from "@leak-alarm/client";
import { deriveVariantKeypair, equalBytes, type VariantKeypair } from "@leak-alarm/keyderive";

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

export async function deriveVariants(
  salt: Uint8Array,
  centres: { centre: string; questions: string[] }[],
): Promise<Variant[]> {
  const out: Variant[] = [];
  for (const c of centres) {
    const t = Date.now();
    const kp = await deriveVariantKeypair({ questions: c.questions, salt, centre: c.centre });
    console.log(`  derived ${c.centre.padEnd(10)} ${kp.publicKeyStrkey.slice(0, 10)}… (${Date.now() - t} ms)`);
    out.push({ centre: c.centre, pubkey: kp.publicKey });
  }
  return out;
}

/** Try the leaked questions against every centre (each has its own salt). */
export async function findMatchingVariant(
  salt: Uint8Array,
  variants: Variant[],
  questions: string[],
): Promise<{ index: number; kp: VariantKeypair } | null> {
  for (let i = 0; i < variants.length; i++) {
    const kp = await deriveVariantKeypair({ questions, salt, centre: variants[i]!.centre });
    if (equalBytes(kp.publicKey, variants[i]!.pubkey)) return { index: i, kp };
  }
  return null;
}

export function readOutput(): any {
  return existsSync(OUTPUT_FILE) ? JSON.parse(readFileSync(OUTPUT_FILE, "utf8")) : {};
}

export function writeOutput(o: unknown) {
  writeFileSync(OUTPUT_FILE, JSON.stringify(o, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
}

export function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}
