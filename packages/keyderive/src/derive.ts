import { argon2id } from "hash-wasm";
import { Keypair } from "@stellar/stellar-base";
import { Buffer } from "buffer";
import { concat, enc, normalizeCentre, sha256 } from "./util.js";

export interface KdfParams {
  /** Memory in KiB. Default 65536 (64 MB). */
  memorySize: number;
  iterations: number;
  parallelism: number;
  hashLength: number;
}

/** Frozen (see AGENTS.md invariant 2). Shared by v1 and v2. */
export const DEFAULT_KDF_PARAMS: Readonly<KdfParams> = Object.freeze({
  memorySize: 65536,
  iterations: 3,
  parallelism: 1,
  hashLength: 32,
});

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

/** argon2 salt = sha256(utf8(tag) || salt16 || utf8(normalizeCentre(centre))). */
export async function centreSaltWithTag(tag: string, salt: Uint8Array, centre: string): Promise<Uint8Array> {
  if (salt.length !== 16) throw new Error("kdf salt must be exactly 16 bytes");
  return sha256(concat(enc.encode(tag), salt, enc.encode(normalizeCentre(centre))));
}

/** argon2id(combined, centre salt) -> ed25519 keypair. The seed lives only inside the returned closure. */
export async function deriveFromCombined(
  combined: string,
  tag: string,
  salt: Uint8Array,
  centre: string,
  p?: Partial<KdfParams>,
): Promise<VariantKeypair> {
  const params: KdfParams = { ...DEFAULT_KDF_PARAMS, ...p };
  if (params.hashLength !== 32) throw new Error("hashLength must be 32 (ed25519 seed)");
  if (combined.length === 0) throw new Error("no question text");
  const argonSalt = await centreSaltWithTag(tag, salt, centre);
  const seed = await argon2id({
    password: enc.encode(combined),
    salt: argonSalt,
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
