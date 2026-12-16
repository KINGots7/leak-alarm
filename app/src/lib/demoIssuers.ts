import { Keypair } from "@stellar/stellar-sdk";

// Demo-issuer secrets are kept in this browser's localStorage so the same
// browser can refund later. TESTNET DEMO ONLY: never do this with real funds.
const KEY = "leakalarm.demoIssuers.v1";

function load(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "{}");
  } catch {
    return {};
  }
}

export function rememberDemoIssuer(kp: Keypair) {
  const m = load();
  m[kp.publicKey()] = kp.secret();
  localStorage.setItem(KEY, JSON.stringify(m));
}

export function demoIssuerFor(address: string): Keypair | null {
  const s = load()[address];
  return s ? Keypair.fromSecret(s) : null;
}
