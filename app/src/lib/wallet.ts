import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import * as freighter from "@stellar/freighter-api";
import { friendbotFund, keypairSigner, type SignTx } from "@leak-alarm/client";
import { CONFIG } from "../config";

export interface Signer {
  kind: "freighter" | "demo" | "relay";
  address: string;
  sign: SignTx;
  label: string;
}

export async function connectFreighter(): Promise<Signer> {
  const conn = await freighter.isConnected();
  if (!conn.isConnected) throw new Error("Freighter extension not detected. Install it from freighter.app, or use the demo option.");
  const access = await freighter.requestAccess();
  if (access.error || !access.address) throw new Error(access.error?.message ?? "Freighter access was denied.");
  const net = await freighter.getNetworkDetails();
  if (!net.error && net.networkPassphrase && net.networkPassphrase !== CONFIG.networkPassphrase) {
    throw new Error(`Freighter is on "${net.network}". Switch it to Testnet and try again.`);
  }
  const address = access.address;
  return {
    kind: "freighter",
    address,
    label: "Freighter",
    sign: async (xdr, networkPassphrase) => {
      const r = await freighter.signTransaction(xdr, { networkPassphrase, address });
      if (r.error) throw new Error(r.error.message ?? "Freighter refused to sign.");
      // sanity: make sure it parses
      TransactionBuilder.fromXDR(r.signedTxXdr, networkPassphrase);
      return r.signedTxXdr;
    },
  };
}

/** Fund an existing (locally generated) keypair via friendbot. Testnet only. */
export async function fundKeypair(kp: Keypair): Promise<void> {
  await friendbotFund(kp.publicKey(), CONFIG.friendbotUrl);
}

/** Fresh in-browser keypair funded by friendbot. Testnet demo only. */
export async function fundedBurnerKeypair(): Promise<Keypair> {
  const kp = Keypair.random();
  await friendbotFund(kp.publicKey(), CONFIG.friendbotUrl);
  return kp;
}

export function keypairToSigner(kp: Keypair, kind: Signer["kind"], label: string): Signer {
  return { kind, address: kp.publicKey(), label, sign: keypairSigner(kp) };
}
