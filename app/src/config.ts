import type { NetConfig } from "@leak-alarm/client";

const env = import.meta.env;

export const CONFIG: NetConfig & { tokenId: string; tokenSymbol: string; friendbotUrl: string } = {
  contractId: env.VITE_CONTRACT_ID || "CCOSLJRKWQ7P5XSVI3BRGRAJGGW5YQJE5QOICN3A3X3ZTMYM3ZGPJVPM",
  rpcUrl: env.VITE_RPC_URL || "https://soroban-testnet.stellar.org",
  networkPassphrase: env.VITE_NETWORK_PASSPHRASE || "Test SDF Network ; September 2015",
  tokenId: env.VITE_TOKEN_ID || "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  tokenSymbol: env.VITE_TOKEN_SYMBOL || "XLM",
  friendbotUrl: env.VITE_FRIENDBOT_URL || "https://friendbot.stellar.org",
};

/** Native XLM SAC on testnet (for labelling amounts). */
export const NATIVE_SAC_TESTNET = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

export function tokenLabel(token: string): string {
  if (token === NATIVE_SAC_TESTNET) return "XLM";
  if (token === CONFIG.tokenId) return CONFIG.tokenSymbol;
  return `units of ${token.slice(0, 4)}…${token.slice(-4)}`;
}
