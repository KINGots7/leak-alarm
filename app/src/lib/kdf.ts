import type { Variant } from "@leak-alarm/client";
import { equalBytes } from "@leak-alarm/keyderive";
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

/** Derive the public key for one centre (argon2id, 64 MB, in a worker). */
export async function derivePublicKey(questions: string[], salt: Uint8Array, centre: string): Promise<Uint8Array> {
  return (await run({ questions, salt, centre })).publicKey;
}

/** Re-derive the key and sign `msg`; returns the signature and the pubkey it came from. */
export async function deriveAndSign(questions: string[], salt: Uint8Array, centre: string, msg: Uint8Array) {
  const r = await run({ questions, salt, centre, msg });
  return { publicKey: r.publicKey, signature: r.signature! };
}

/**
 * The claimant doesn't know which centre's wording they hold, and each centre
 * has its own salt, so derive once per centre and compare.
 */
export async function findMatchingCentre(
  questions: string[],
  salt: Uint8Array,
  variants: Variant[],
  onProgress?: (index: number) => void,
): Promise<number | null> {
  for (let i = 0; i < variants.length; i++) {
    onProgress?.(i);
    const pk = await derivePublicKey(questions, salt, variants[i]!.centre);
    if (equalBytes(pk, variants[i]!.pubkey)) return i;
  }
  return null;
}
