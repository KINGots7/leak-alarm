import { matchVariants, type MatchOutcome, type Variant } from "@leak-alarm/client";
import { buildClaimAttempts, type ClaimAttempt, type NormalizationVersion, type PreparedQuestions } from "@leak-alarm/keyderive";
import type { KdfRequest, KdfResponse } from "./kdf.worker";

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, { resolve: (r: KdfResponse) => void }>();

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL("./kdf.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (ev: MessageEvent<KdfResponse>) => {
      pending.get(ev.data.id)?.resolve(ev.data);
      pending.delete(ev.data.id);
    };
  }
  return worker;
}

async function run(req: Omit<KdfRequest, "id">): Promise<{ publicKey: Uint8Array; signature?: Uint8Array }> {
  const id = nextId++;
  const res = await new Promise<KdfResponse>((resolve) => {
    pending.set(id, { resolve });
    getWorker().postMessage({ ...req, id });
  });
  if (!res.ok) throw new Error(res.error);
  return res;
}

/** Derive the public key for one centre (argon2id, 64 MB, in a worker). New alarms always use v2. */
export async function derivePublicKey(
  questions: string[],
  salt: Uint8Array,
  centre: string,
  version: NormalizationVersion = 2,
): Promise<Uint8Array> {
  return (await run({ version, questions, salt, centre })).publicKey;
}

/** Re-derive the key and sign `msg`; returns the signature and the pubkey it came from. */
export async function deriveAndSign(
  version: NormalizationVersion,
  questions: string[],
  salt: Uint8Array,
  centre: string,
  msg: Uint8Array,
) {
  const r = await run({ version, questions, salt, centre, msg });
  return { publicKey: r.publicKey, signature: r.signature! };
}

export interface ClaimMatch {
  prepared: PreparedQuestions;
  attempts: ClaimAttempt[];
  outcome: MatchOutcome<NormalizationVersion>;
}

/**
 * The claimant doesn't know which centre's wording they hold, and each centre
 * has its own salt, so derive once per centre (for every centre) and compare
 * with each stored pubkey. v2 first; legacy v1 layouts only if v2 finds nothing.
 */
export async function findMatchingCentre(
  boxes: string[],
  salt: Uint8Array,
  variants: Variant[],
  onProgress?: (attempt: ClaimAttempt, attemptIndex: number, variantIndex: number) => void,
): Promise<ClaimMatch> {
  const { prepared, attempts } = buildClaimAttempts(boxes);
  const outcome = await matchVariants(
    variants,
    attempts,
    (a, centre) => derivePublicKey(a.questions, salt, centre, a.version),
    (a, i) => onProgress?.(attempts[a]!, a, i),
  );
  return { prepared, attempts, outcome };
}
