import {
  claim,
  claimMessageLocal,
  claimMessageOnChain,
  tokenBalance,
  type Alarm,
  type TxPhase,
} from "@leak-alarm/client";
import { bytesToHex, equalBytes, type NormalizationVersion } from "@leak-alarm/keyderive";
import { CONFIG } from "../config";
import { deriveAndSign } from "./kdf";
import type { Signer } from "./wallet";

export type ClaimStep = "message" | "sign" | "submit";

export interface ClaimOutcome {
  hash: string;
  delta: bigint;
  messageHex: string;
}

/**
 * 1. claim_message: simulate on-chain AND compute locally; they must agree.
 * 2. re-derive the variant key in the worker and sign the 32 bytes.
 * 3. submit claim() with `submitter` as tx source (claimant itself or a relay).
 */
export async function performClaim(p: {
  alarm: Alarm;
  variantIndex: number;
  /** The exact questions + normalisation version that matched (from findMatchingCentre). */
  version: NormalizationVersion;
  questions: string[];
  claimant: string;
  submitter: Signer;
  onStep?: (s: ClaimStep) => void;
  onPhase?: (phase: TxPhase, hash?: string) => void;
}): Promise<ClaimOutcome> {
  const { alarm, variantIndex, version, questions, claimant, submitter } = p;
  p.onStep?.("message");
  const onChain = await claimMessageOnChain(CONFIG, alarm.id, claimant);
  const local = claimMessageLocal(CONFIG.contractId, alarm.id, claimant);
  if (!equalBytes(onChain, local)) {
    throw new Error("Claim message mismatch between this app and the contract. Refusing to sign.");
  }
  p.onStep?.("sign");
  const variant = alarm.variants[variantIndex]!;
  const { publicKey, signature } = await deriveAndSign(version, questions, alarm.kdfSalt, variant.centre, local);
  if (!equalBytes(publicKey, variant.pubkey)) throw new Error("Derived key no longer matches this centre.");
  p.onStep?.("submit");
  const before = await tokenBalance(CONFIG, alarm.token, claimant);
  const r = await claim(
    CONFIG,
    { alarmId: alarm.id, variantIndex, claimant, signature },
    { source: submitter.address, sign: submitter.sign, onPhase: p.onPhase },
  );
  const after = await tokenBalance(CONFIG, alarm.token, claimant);
  return { hash: r.hash, delta: after - before, messageHex: bytesToHex(local) };
}
