/**
 * Error decoding. The important rule: `Error(Contract, #n)` means different
 * things in different contracts. The native XLM / Stellar Asset Contract (SAC)
 * uses #10 for "balance too low", and Leak Alarm uses #10 for Expired. So a
 * contract error is only mapped to a Leak Alarm name when the diagnostic
 * events show that the Leak Alarm contract raised it. The oldest `error` event
 * names the contract where the failure started; later ones are re-raises by callers.
 */
import { StrKey, scValToNative } from "@stellar/stellar-sdk";

export const CONTRACT_ERRORS: Record<number, string> = {
  1: "AlarmNotFound",
  2: "InvalidAmount",
  3: "ExpiryInPast",
  4: "NoVariants",
  5: "TooManyVariants",
  6: "DuplicatePubkey",
  7: "InvalidLabel",
  8: "InvalidCentre",
  9: "NotOpen",
  10: "Expired",
  11: "NotExpired",
  12: "InvalidVariant",
};

/** Stellar Asset Contract (token) error codes (soroban-env-host ContractError). */
export const SAC_ERRORS: Record<number, string> = {
  1: "TokenInternalError",
  2: "TokenOperationNotSupported",
  3: "TokenAlreadyInitialized",
  4: "TokenUnauthorized",
  5: "TokenAuthenticationError",
  6: "AccountMissing",
  7: "AccountNotClassic",
  8: "NegativeAmount",
  9: "AllowanceError",
  10: "InsufficientBalance",
  11: "BalanceDeauthorized",
  12: "TokenOverflow",
  13: "TrustlineMissing",
};

export const FRIENDLY: Record<string, string> = {
  AlarmNotFound: "No alarm with this id.",
  InvalidAmount: "The reward must be more than 0.",
  NoVariants: "Add at least one centre.",
  TooManyVariants: "At most 20 centres per alarm.",
  InvalidLabel: "The exam name must be 1–64 bytes.",
  InvalidCentre: "Centre names must be 1–64 bytes.",
  NotOpen: "This alarm is no longer open (already claimed or refunded).",
  Expired: "This alarm has expired.",
  NotExpired: "This alarm has not expired yet.",
  InvalidVariant: "Unknown centre / variant index.",
  DuplicatePubkey: "Two centres produced the same key. Use different wording per centre.",
  ExpiryInPast: "Expiry must be in the future.",
  InsufficientBalance: "Not enough token balance: the token contract refused the transfer (balance too low, after fees and the minimum reserve).",
  TrustlineMissing: "The account has no trustline for this token.",
  AccountMissing: "The account does not exist on this network yet (fund it first).",
  BalanceDeauthorized: "The token issuer has frozen (deauthorised) this account's balance.",
  NegativeAmount: "Negative token amount.",
  TokenOverflow: "Token amount overflow.",
  TokenUnauthorized: "Not authorised to move this token.",
  BadSignature: "Signature rejected: it does not match this claimant / alarm / centre key.",
  AuthFailed: "Authorization failed: a required account did not sign this transaction.",
  ResourceLimit: "The transaction ran out of its resource budget. Try again.",
  FeeBalance: "Not enough XLM in the source account to pay the network fee.",
};

export class LeakAlarmError extends Error {
  constructor(
    message: string,
    public readonly code?: string,
    public readonly raw?: string,
    /** The contract the error originated in, when known. */
    public readonly contract?: string,
  ) {
    super(message);
    this.name = "LeakAlarmError";
  }
}

/** A diagnostic event as plain values. */
export interface DiagEvent {
  contract: string | null;
  topics: unknown[];
  data: unknown;
}

const call = (o: any, k: string) => (typeof o?.[k] === "function" ? o[k]() : o?.[k]);
const toNative = (v: unknown): unknown => {
  try {
    return scValToNative(v as any);
  } catch {
    return null;
  }
};

/**
 * Convert RPC diagnostic events (either the structural XDR objects of
 * stellar-sdk 17 or the older method-style ones) to plain values.
 */
export function diagnosticEventsToNative(events: readonly unknown[] | undefined): DiagEvent[] {
  const out: DiagEvent[] = [];
  for (const ev of events ?? []) {
    try {
      const e = call(ev, "event") ?? ev;
      const cid = call(e, "contractId");
      const raw: Uint8Array | null = cid?.value instanceof Uint8Array ? cid.value : cid instanceof Uint8Array ? cid : null;
      const body = call(e, "body");
      const v0 = call(body, "v0") ?? body;
      const topics = (call(v0, "topics") ?? []) as unknown[];
      out.push({
        contract: raw ? StrKey.encodeContract(raw as any) : null,
        topics: topics.map(toNative),
        data: toNative(call(v0, "data")),
      });
    } catch {
      /* ignore malformed events */
    }
  }
  return out;
}

interface Origin {
  contract: string | null;
  code: number;
  messages: string[];
}

const strings = (v: unknown): string[] =>
  typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(strings) : [];

function originFromEvents(events: DiagEvent[]): Origin | null {
  for (const e of events) {
    const [t0, t1] = e.topics as [unknown, any];
    if (t0 === "error" && t1 && typeof t1 === "object" && t1.type === "contract") {
      return { contract: e.contract, code: Number(t1.code), messages: strings(e.data) };
    }
  }
  return null;
}

/**
 * Older RPCs append a text event log to the error ("Event log (newest first):
 *   0: [Diagnostic Event] contract:C…, topics:[error, Error(Contract, #10)], data:[…]").
 * The oldest error line is the origin.
 */
function originFromText(raw: string): Origin | null {
  const re = /contract:\s*(C[A-Z2-7]{55})[^\n]*?topics:\s*\[\s*error,\s*Error\(Contract,\s*#(\d+)\)\s*\][^\n]*/g;
  const hits = [...raw.matchAll(re)];
  if (hits.length === 0) return null;
  const newestFirst = /newest first/i.test(raw);
  const h = newestFirst ? hits[hits.length - 1]! : hits[0]!;
  return { contract: h[1]!, code: Number(h[2]), messages: [h[0]] };
}

export interface ErrorContext {
  /** The Leak Alarm contract id (C…). Contract errors are only named as Leak Alarm errors when they come from it. */
  leakAlarmContract?: string;
  /** Diagnostic events from the failed simulation / transaction. */
  events?: DiagEvent[];
}

const err = (code: string, raw: string, contract?: string | null, extra = "") =>
  new LeakAlarmError((FRIENDLY[code] ?? code) + extra, code, raw, contract ?? undefined);

/** Map a raw simulation / host error (plus its diagnostic events) to a readable error. */
export function toLeakAlarmError(raw: string, ctx: ErrorContext = {}): LeakAlarmError {
  const origin = originFromEvents(ctx.events ?? []) ?? originFromText(raw);
  const text = [raw, ...(origin?.messages ?? []), ...(ctx.events ?? []).flatMap((e) => strings(e.data))].join("\n");

  if (origin) {
    if (ctx.leakAlarmContract && origin.contract === ctx.leakAlarmContract) {
      const code = CONTRACT_ERRORS[origin.code] ?? `Contract#${origin.code}`;
      return err(code, raw, origin.contract);
    }
    if (origin.contract && origin.contract !== ctx.leakAlarmContract) {
      const code = SAC_ERRORS[origin.code];
      if (code) return err(code, raw, origin.contract);
      return new LeakAlarmError(
        `Contract ${origin.contract.slice(0, 6)}…${origin.contract.slice(-4)} (not Leak Alarm) failed with error #${origin.code}.`,
        `ForeignContract#${origin.code}`,
        raw,
        origin.contract,
      );
    }
  }
  // No contract attribution: fall back to well-known host / token messages.
  if (/balance is not sufficient|resulting balance is not within the allowed range/i.test(text)) return err("InsufficientBalance", raw);
  if (/trustline entry is missing|trustline (?:is )?missing/i.test(text)) return err("TrustlineMissing", raw);
  if (/account entry is missing|account (?:is )?missing/i.test(text)) return err("AccountMissing", raw);
  if (/Error\(Crypto,|failed ED25519 verification/i.test(text)) return err("BadSignature", raw);
  if (/Error\(Auth,/i.test(text)) return err("AuthFailed", raw);
  if (/Error\(Budget,|ExceededLimit/i.test(text)) return err("ResourceLimit", raw);
  if (/txInsufficientBalance/i.test(text)) return err("FeeBalance", raw);
  const m = /Error\(Contract, #(\d+)\)/.exec(raw);
  if (m) {
    return new LeakAlarmError(
      `Contract error #${m[1]} (could not tell which contract raised it).`,
      `UnknownContract#${m[1]}`,
      raw,
    );
  }
  const first = raw.split("\n")[0] ?? raw;
  return new LeakAlarmError(first.slice(0, 300), undefined, raw);
}
