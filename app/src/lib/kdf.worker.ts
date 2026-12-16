/// <reference lib="webworker" />
// Runs argon2id off the main thread so the UI stays responsive.
import { deriveVariantKeypair } from "@leak-alarm/keyderive";

export type KdfRequest = {
  id: number;
  questions: string[];
  salt: Uint8Array;
  centre: string;
  /** If set, also sign this message with the derived key. */
  msg?: Uint8Array;
};
export type KdfResponse =
  | { id: number; ok: true; publicKey: Uint8Array; signature?: Uint8Array }
  | { id: number; ok: false; error: string };

self.onmessage = async (ev: MessageEvent<KdfRequest>) => {
  const { id, questions, salt, centre, msg } = ev.data;
  try {
    const kp = await deriveVariantKeypair({ questions, salt, centre });
    const res: KdfResponse = { id, ok: true, publicKey: kp.publicKey, signature: msg ? kp.sign(msg) : undefined };
    (self as unknown as Worker).postMessage(res);
  } catch (e) {
    (self as unknown as Worker).postMessage({ id, ok: false, error: String((e as Error)?.message ?? e) });
  }
};
