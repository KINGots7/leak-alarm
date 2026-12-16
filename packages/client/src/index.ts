/**
 * @leak-alarm/client — thin, dependency-light wrapper around the Leak Alarm
 * Soroban contract for browsers and Node (used by the app and the scripts).
 */
import { LeakAlarmError, diagnosticEventsToNative, toLeakAlarmError } from "./errors.js";
import {
  Account,
  Address,
  Asset,
  BASE_FEE,
  Contract,
  Keypair,
  TransactionBuilder,
  hash,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

export interface NetConfig {
  rpcUrl: string;
  networkPassphrase: string;
  contractId: string;
  friendbotUrl?: string;
}

export type AlarmStatus = "Open" | "Claimed" | "Refunded";

export interface Variant {
  centre: string;
  pubkey: Uint8Array;
}

export interface Alarm {
  id: bigint;
  issuer: string;
  token: string;
  amount: bigint;
  examLabel: string;
  /** unix seconds */
  expiresAt: number;
  variants: Variant[];
  kdfSalt: Uint8Array;
  status: AlarmStatus;
  claimant: string | null;
  leakedVariant: number | null;
  claimedAt: number | null;
  createdAt: number;
}

export {
  CONTRACT_ERRORS,
  FRIENDLY,
  LeakAlarmError,
  SAC_ERRORS,
  diagnosticEventsToNative,
  toLeakAlarmError,
  type DiagEvent,
  type ErrorContext,
} from "./errors.js";
export {
  matchVariants,
  matchingIndices,
  type DerivePubkey,
  type MatchAttempt,
  type MatchOutcome,
  type MatchVariant,
} from "./matching.js";

/** Throw a decoded error for a failed simulation, using its diagnostic events. */
function simulationError(cfg: NetConfig, sim: rpc.Api.SimulateTransactionErrorResponse): LeakAlarmError {
  return toLeakAlarmError(sim.error, { leakAlarmContract: cfg.contractId, events: diagnosticEventsToNative(sim.events) });
}

export function server(cfg: NetConfig): rpc.Server {
  return new rpc.Server(cfg.rpcUrl, { allowHttp: cfg.rpcUrl.startsWith("http://") });
}

// ---------- reads (simulation, no wallet) ----------

/** Simulate a call with a random throwaway source; return the native result. */
export async function simulateCall(
  cfg: NetConfig,
  contractId: string,
  method: string,
  args: xdr.ScVal[] = [],
): Promise<xdr.ScVal> {
  const src = new Account(Keypair.random().publicKey(), "0");
  const tx = new TransactionBuilder(src, { fee: BASE_FEE, networkPassphrase: cfg.networkPassphrase })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(60)
    .build();
  const sim = await server(cfg).simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw simulationError(cfg, sim);
  if (!sim.result) throw new LeakAlarmError(`No result from ${method}`);
  return sim.result.retval;
}

const opt = <T>(v: T | null | undefined): T | null => (v === undefined ? null : v);

function toBytes(v: unknown): Uint8Array {
  if (v instanceof Uint8Array) return new Uint8Array(v);
  throw new Error("expected bytes");
}

export function parseAlarm(native: any): Alarm {
  const status = Array.isArray(native.status) ? native.status[0] : native.status;
  return {
    id: BigInt(native.id),
    issuer: native.issuer,
    token: native.token,
    amount: BigInt(native.amount),
    examLabel: native.exam_label,
    expiresAt: Number(native.expires_at),
    variants: (native.variants as any[]).map((v) => ({ centre: v.centre, pubkey: toBytes(v.pubkey) })),
    kdfSalt: toBytes(native.kdf_salt),
    status: status as AlarmStatus,
    claimant: opt(native.claimant),
    leakedVariant: native.leaked_variant == null ? null : Number(native.leaked_variant),
    claimedAt: native.claimed_at == null ? null : Number(native.claimed_at),
    createdAt: Number(native.created_at),
  };
}

const u64 = (n: bigint | number) => nativeToScVal(BigInt(n), { type: "u64" });
const u32 = (n: number) => nativeToScVal(n, { type: "u32" });

export async function getAlarm(cfg: NetConfig, id: bigint | number): Promise<Alarm> {
  return parseAlarm(scValToNative(await simulateCall(cfg, cfg.contractId, "get_alarm", [u64(id)])));
}

export async function alarmCount(cfg: NetConfig): Promise<bigint> {
  return BigInt(scValToNative(await simulateCall(cfg, cfg.contractId, "alarm_count")));
}

/** All alarms, newest first. */
export async function listAllAlarms(cfg: NetConfig): Promise<Alarm[]> {
  const count = await alarmCount(cfg);
  const out: Alarm[] = [];
  for (let start = 0n; start < count; start += 50n) {
    const page = scValToNative(
      await simulateCall(cfg, cfg.contractId, "list_alarms", [u64(start), u32(50)]),
    ) as any[];
    out.push(...page.map(parseAlarm));
  }
  return out.sort((a, b) => (a.id < b.id ? 1 : -1));
}

/** The 32 bytes to sign, as computed by the contract itself. */
export async function claimMessageOnChain(
  cfg: NetConfig,
  alarmId: bigint | number,
  claimant: string,
): Promise<Uint8Array> {
  const v = await simulateCall(cfg, cfg.contractId, "claim_message", [
    u64(alarmId),
    new Address(claimant).toScVal(),
  ]);
  return toBytes(scValToNative(v));
}

/** Claim message v1, computed locally (see contract README). */
export function claimMessageLocal(contractId: string, alarmId: bigint | number, claimant: string): Uint8Array {
  const v = xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol("leak_alarm_claim_v1"),
    new Address(contractId).toScVal(),
    u64(alarmId),
    new Address(claimant).toScVal(),
  ]);
  return new Uint8Array(hash(v.toXDR()));
}

/** Token balance (SAC `balance`) in base units; 0 if the account has no trustline/entry. */
export async function tokenBalance(cfg: NetConfig, token: string, who: string): Promise<bigint> {
  try {
    const v = await simulateCall(cfg, token, "balance", [new Address(who).toScVal()]);
    return BigInt(scValToNative(v));
  } catch {
    return 0n;
  }
}

/** Contract id of the native XLM Stellar Asset Contract on this network. */
export function nativeTokenId(networkPassphrase: string): string {
  return Asset.native().contractId(networkPassphrase);
}

/**
 * Margin kept back when the reward is paid in native XLM: the account's minimum
 * reserve (1 XLM for a plain account) plus a generous allowance for fees/rent.
 */
export const NATIVE_RESERVE_MARGIN = 20_000_000n; // 2 XLM in stroops

export interface BalanceCheck {
  ok: boolean;
  balance: bigint;
  /** amount + margin that must be available */
  required: bigint;
  message?: string;
}

/** Pure check: is `balance` enough to lock `amount` (plus fees and, for XLM, the reserve)? */
export function checkRewardBalance(p: {
  balance: bigint;
  amount: bigint;
  isNative: boolean;
  symbol: string;
  decimals?: number;
}): BalanceCheck {
  const required = p.amount + (p.isNative ? NATIVE_RESERVE_MARGIN : 0n);
  if (p.balance >= required) return { ok: true, balance: p.balance, required };
  const fmt = (v: bigint) => formatUnits(v, p.decimals ?? 7, 7);
  return {
    ok: false,
    balance: p.balance,
    required,
    message:
      `Not enough balance: you have ${fmt(p.balance)} ${p.symbol}, the reward needs ${fmt(p.amount)} ${p.symbol} ` +
      (p.isNative ? "(plus fees and the account's ~1 XLM minimum reserve; keep about 2 XLM spare)." : "(plus XLM for fees)."),
  };
}

/** Read the issuer's token balance (simulated SAC `balance()`) and check it covers the reward. */
export async function checkIssuerBalance(
  cfg: NetConfig,
  token: string,
  issuer: string,
  amount: bigint,
  symbol = "tokens",
): Promise<BalanceCheck> {
  const [balance, decimals] = await Promise.all([tokenBalance(cfg, token, issuer), tokenDecimals(cfg, token)]);
  return checkRewardBalance({ balance, amount, isNative: token === nativeTokenId(cfg.networkPassphrase), symbol, decimals });
}

/** Token decimals (SAC `decimals`), default 7. */
export async function tokenDecimals(cfg: NetConfig, token: string): Promise<number> {
  try {
    return Number(scValToNative(await simulateCall(cfg, token, "decimals")));
  } catch {
    return 7;
  }
}

// ---------- writes ----------

/** Signs a base64 transaction envelope and returns the signed base64 envelope. */
export type SignTx = (txXdr: string, networkPassphrase: string) => Promise<string>;

export function keypairSigner(kp: Keypair): SignTx {
  return async (txXdr, passphrase) => {
    const tx = TransactionBuilder.fromXDR(txXdr, passphrase);
    tx.sign(kp);
    return tx.toXDR();
  };
}

export type TxPhase = "building" | "simulating" | "signing" | "submitting" | "confirming" | "done";

export interface InvokeResult {
  hash: string;
  returnValue: unknown;
  ledger: number;
}

export interface InvokeOpts {
  source: string;
  sign: SignTx;
  onPhase?: (phase: TxPhase, hash?: string) => void;
}

export async function invoke(
  cfg: NetConfig,
  method: string,
  args: xdr.ScVal[],
  { source, sign, onPhase }: InvokeOpts,
): Promise<InvokeResult> {
  const s = server(cfg);
  onPhase?.("building");
  const account = await s.getAccount(source);
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: cfg.networkPassphrase })
    .addOperation(new Contract(cfg.contractId).call(method, ...args))
    .setTimeout(120)
    .build();
  onPhase?.("simulating");
  const sim = await s.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw simulationError(cfg, sim);
  const prepared = rpc.assembleTransaction(tx, sim).build();
  onPhase?.("signing");
  const signedXdr = await sign(prepared.toXDR(), cfg.networkPassphrase);
  const signed = TransactionBuilder.fromXDR(signedXdr, cfg.networkPassphrase);
  onPhase?.("submitting");
  const sent = await s.sendTransaction(signed);
  if (sent.status === "ERROR" || sent.status === "DUPLICATE" || sent.status === "TRY_AGAIN_LATER") {
    const raw = JSON.stringify(sent.errorResult ?? "", (_k, v) => (typeof v === "bigint" ? v.toString() : v));
    const decoded = toLeakAlarmError(raw, { leakAlarmContract: cfg.contractId, events: diagnosticEventsToNative(sent.diagnosticEvents) });
    throw new LeakAlarmError(
      decoded.code ? decoded.message : `Submission failed (${sent.status})`,
      decoded.code ?? sent.status,
      raw,
    );
  }
  onPhase?.("confirming", sent.hash);
  const res = await s.pollTransaction(sent.hash, { attempts: 40, sleepStrategy: () => 1500 });
  if (res.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    const events = res.status === rpc.Api.GetTransactionStatus.FAILED ? diagnosticEventsToNative(res.diagnosticEventsXdr) : [];
    const decoded = toLeakAlarmError(`Transaction ${sent.hash} failed (${res.status})`, { leakAlarmContract: cfg.contractId, events });
    throw new LeakAlarmError(
      decoded.code ? `${decoded.message} (tx ${sent.hash})` : `Transaction ${sent.hash} failed (${res.status})`,
      decoded.code ?? res.status,
    );
  }
  onPhase?.("done", sent.hash);
  return {
    hash: sent.hash,
    returnValue: res.returnValue ? scValToNative(res.returnValue) : undefined,
    ledger: res.ledger,
  };
}

export interface CreateAlarmParams {
  issuer: string;
  token: string;
  amount: bigint;
  examLabel: string;
  expiresAt: number;
  variants: Variant[];
  kdfSalt: Uint8Array;
}

function variantScVal(v: Variant): xdr.ScVal {
  // #[contracttype] structs are maps with symbol keys sorted alphabetically.
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("centre"), val: xdr.ScVal.scvString(v.centre) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("pubkey"), val: xdr.ScVal.scvBytes(v.pubkey) }),
  ]);
}

export async function createAlarm(
  cfg: NetConfig,
  p: CreateAlarmParams,
  opts: InvokeOpts,
): Promise<InvokeResult & { alarmId: bigint }> {
  if (p.kdfSalt.length !== 16) throw new Error("kdfSalt must be 16 bytes");
  const r = await invoke(
    cfg,
    "create_alarm",
    [
      new Address(p.issuer).toScVal(),
      new Address(p.token).toScVal(),
      nativeToScVal(p.amount, { type: "i128" }),
      xdr.ScVal.scvString(p.examLabel),
      u64(p.expiresAt),
      xdr.ScVal.scvVec(p.variants.map(variantScVal)),
      xdr.ScVal.scvBytes(p.kdfSalt),
    ],
    opts,
  );
  return { ...r, alarmId: BigInt(r.returnValue as bigint) };
}

export async function claim(
  cfg: NetConfig,
  p: { alarmId: bigint | number; variantIndex: number; claimant: string; signature: Uint8Array },
  opts: InvokeOpts,
): Promise<InvokeResult> {
  if (p.signature.length !== 64) throw new Error("signature must be 64 bytes");
  return invoke(
    cfg,
    "claim",
    [u64(p.alarmId), u32(p.variantIndex), new Address(p.claimant).toScVal(), xdr.ScVal.scvBytes(p.signature)],
    opts,
  );
}

export async function refund(cfg: NetConfig, alarmId: bigint | number, opts: InvokeOpts): Promise<InvokeResult> {
  return invoke(cfg, "refund", [u64(alarmId)], opts);
}

// ---------- helpers ----------

export const DEFAULT_FRIENDBOT = "https://friendbot.stellar.org";

/** Fund a testnet account with friendbot. Already-funded accounts are fine. */
export async function friendbotFund(address: string, friendbotUrl = DEFAULT_FRIENDBOT): Promise<void> {
  let lastErr = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch(`${friendbotUrl}/?addr=${encodeURIComponent(address)}`);
    if (r.ok) return;
    const body = await r.text();
    if (/already exist|createAccountAlreadyExist|op_already_exists/i.test(body)) return;
    lastErr = `${r.status} ${body.slice(0, 200)}`;
    await new Promise((res) => setTimeout(res, 1500 * (attempt + 1)));
  }
  throw new LeakAlarmError(`Friendbot funding failed: ${lastErr}`, "Friendbot");
}

export const explorer = {
  tx: (h: string) => `https://stellar.expert/explorer/testnet/tx/${h}`,
  account: (a: string) => `https://stellar.expert/explorer/testnet/account/${a}`,
  contract: (c: string) => `https://stellar.expert/explorer/testnet/contract/${c}`,
};

export function formatUnits(v: bigint, decimals = 7, maxFrac = 2): string {
  const neg = v < 0n;
  const a = neg ? -v : v;
  const base = 10n ** BigInt(decimals);
  const whole = a / base;
  let frac = (a % base).toString().padStart(decimals, "0").slice(0, maxFrac).replace(/0+$/, "");
  const w = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${neg ? "-" : ""}${w}${frac ? "." + frac : ""}`;
}

export function parseUnits(s: string, decimals = 7): bigint {
  const t = s.trim();
  if (!/^\d+(\.\d+)?$/.test(t)) throw new Error("invalid amount");
  const [w, f = ""] = t.split(".");
  if (f.length > decimals) throw new Error(`max ${decimals} decimals`);
  return BigInt(w!) * 10n ** BigInt(decimals) + BigInt(f.padEnd(decimals, "0") || "0");
}

export function shortAddr(a: string | null | undefined, n = 4): string {
  if (!a) return "—";
  return a.length > 2 * n + 1 ? `${a.slice(0, n)}…${a.slice(-n)}` : a;
}

export function isValidAccount(a: string): boolean {
  try {
    Keypair.fromPublicKey(a.trim());
    return true;
  } catch {
    return false;
  }
}

/** Status for display: an Open alarm past expiry is "Expired". */
export function displayStatus(a: Alarm, nowSec = Date.now() / 1000): AlarmStatus | "Expired" {
  return a.status === "Open" && nowSec >= a.expiresAt ? "Expired" : a.status;
}

export { Keypair };
