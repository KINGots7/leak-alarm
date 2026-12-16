import { describe, expect, it } from "vitest";
import { checkRewardBalance, nativeTokenId, toLeakAlarmError, type DiagEvent } from "../src/index.js";

const LEAK = "CCOSLJRKWQ7P5XSVI3BRGRAJGGW5YQJE5QOICN3A3X3ZTMYM3ZGPJVPM";
const XLM = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const G = "GDSFLT3PPQXHP3FTUVPKFJLLUM4ZF3LZMTJYJV7CUGRBKCROCDOX4MSS";

// Captured from testnet: create_alarm with a 10,000 XLM reward from a fresh friendbot account.
const balanceEvents: DiagEvent[] = [
  { contract: null, topics: ["fn_call", new Uint8Array(32), "create_alarm"], data: [G, XLM, 100000000000n, "probe"] },
  { contract: LEAK, topics: ["fn_call", new Uint8Array(32), "transfer"], data: [G, LEAK, 100000000000n] },
  { contract: XLM, topics: ["error", { type: "contract", code: 10 }], data: ["resulting balance is not within the allowed range", 10000000n, 0n, 9223372036854775807n] },
  { contract: LEAK, topics: ["error", { type: "contract", code: 10 }], data: ["contract call failed", "transfer", [G, LEAK, 100000000000n]] },
  { contract: LEAK, topics: ["error", { type: "contract", code: 10 }], data: "escalating error to VM trap from failed host function call: call" },
  { contract: LEAK, topics: ["log"], data: ["VM call trapped with HostError", "create_alarm", { type: "contract", code: 10 }] },
];
// Captured from testnet: claim on an already-claimed alarm (#3).
const notOpenEvents: DiagEvent[] = [
  { contract: null, topics: ["fn_call", new Uint8Array(32), "claim"], data: [3n, 0, G, new Uint8Array(64)] },
  { contract: LEAK, topics: ["error", { type: "contract", code: 9 }], data: "escalating Ok(ScErrorType::Contract) frame-exit to Err" },
];
const expiredEvents: DiagEvent[] = [
  { contract: LEAK, topics: ["error", { type: "contract", code: 10 }], data: "escalating Ok(ScErrorType::Contract) frame-exit to Err" },
];
const cryptoEvents: DiagEvent[] = [
  { contract: LEAK, topics: ["error", { type: "system", errorType: "sceCrypto", code: 2, value: "scecInvalidInput" }], data: "failed ED25519 verification" },
];

describe("toLeakAlarmError", () => {
  it("token #10 (balance too low) is InsufficientBalance, not Expired", () => {
    const e = toLeakAlarmError("HostError: Error(Contract, #10)", { leakAlarmContract: LEAK, events: balanceEvents });
    expect(e.code).toBe("InsufficientBalance");
    expect(e.contract).toBe(XLM);
    expect(e.message).not.toMatch(/expired/i);
  });
  it("Leak Alarm's own #10 is Expired and #9 is NotOpen", () => {
    expect(toLeakAlarmError("HostError: Error(Contract, #10)", { leakAlarmContract: LEAK, events: expiredEvents }).code).toBe("Expired");
    expect(toLeakAlarmError("HostError: Error(Contract, #9)", { leakAlarmContract: LEAK, events: notOpenEvents }).code).toBe("NotOpen");
  });
  it("other token errors are mapped by the SAC table", () => {
    const ev = (code: number): DiagEvent[] => [{ contract: XLM, topics: ["error", { type: "contract", code }], data: "x" }];
    expect(toLeakAlarmError("HostError: Error(Contract, #13)", { leakAlarmContract: LEAK, events: ev(13) }).code).toBe("TrustlineMissing");
    expect(toLeakAlarmError("HostError: Error(Contract, #6)", { leakAlarmContract: LEAK, events: ev(6) }).code).toBe("AccountMissing");
  });
  it("text event log (older RPCs, newest first) is attributed to the oldest error", () => {
    const raw = [
      "HostError: Error(Contract, #10)",
      "",
      "Event log (newest first):",
      `   0: [Diagnostic Event] contract:${LEAK}, topics:[error, Error(Contract, #10)], data:"escalating error to VM trap from failed host function call: call"`,
      `   1: [Diagnostic Event] contract:${LEAK}, topics:[error, Error(Contract, #10)], data:["contract call failed", transfer, [${G}, ${LEAK}, 100000000000]]`,
      `   2: [Diagnostic Event] contract:${XLM}, topics:[error, Error(Contract, #10)], data:["resulting balance is not within the allowed range", 10000000, 0, 9223372036854775807]`,
      `   3: [Diagnostic Event] topics:[fn_call, ${XLM}, transfer], data:[${G}, ${LEAK}, 100000000000]`,
    ].join("\n");
    expect(toLeakAlarmError(raw, { leakAlarmContract: LEAK }).code).toBe("InsufficientBalance");
    const own = `HostError: Error(Contract, #10)\n\nEvent log (newest first):\n   0: [Diagnostic Event] contract:${LEAK}, topics:[error, Error(Contract, #10)], data:"escalating Ok(ScErrorType::Contract) frame-exit to Err"`;
    expect(toLeakAlarmError(own, { leakAlarmContract: LEAK }).code).toBe("Expired");
  });
  it("without any attribution a bare contract error is not guessed", () => {
    const e = toLeakAlarmError("HostError: Error(Contract, #10)", { leakAlarmContract: LEAK });
    expect(e.code).toBe("UnknownContract#10");
    expect(e.message).not.toMatch(/expired/i);
    expect(toLeakAlarmError("HostError: Error(Contract, #10)\nbalance is not sufficient to spend").code).toBe("InsufficientBalance");
  });
  it("host errors", () => {
    expect(toLeakAlarmError("HostError: Error(Crypto, InvalidInput)", { leakAlarmContract: LEAK, events: cryptoEvents }).code).toBe("BadSignature");
    expect(toLeakAlarmError("HostError: Error(Auth, InvalidAction)").code).toBe("AuthFailed");
    expect(toLeakAlarmError("HostError: Error(Budget, ExceededLimit)").code).toBe("ResourceLimit");
  });
});

describe("checkRewardBalance", () => {
  it("a 10,000 XLM reward from a 10,000 XLM friendbot account is not enough", () => {
    const r = checkRewardBalance({ balance: 100000000000n, amount: 100000000000n, isNative: true, symbol: "XLM" });
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/^Not enough balance: you have 10,000 XLM, the reward needs 10,000 XLM \(plus fees/);
  });
  it("ok with room for fees and reserve", () => {
    expect(checkRewardBalance({ balance: 100000000000n, amount: 9990_0000000n, isNative: true, symbol: "XLM" }).ok).toBe(true);
    expect(checkRewardBalance({ balance: 5n, amount: 5n, isNative: false, symbol: "USDC" }).ok).toBe(true);
  });
  it("knows the testnet native SAC id", () => {
    expect(nativeTokenId("Test SDF Network ; September 2015")).toBe(XLM);
  });
});
