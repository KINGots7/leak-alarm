# @leak-alarm/client

A small TypeScript wrapper around the Leak Alarm Soroban contract, built on `@stellar/stellar-sdk` v17. The app and the scripts both use it.

- Reads run through simulation with a random source account, so no wallet or funded account is needed: `getAlarm`, `listAllAlarms`, `alarmCount`, `claimMessageOnChain`, `tokenBalance`.
- `claimMessageLocal(contractId, alarmId, claimant)` builds `sha256(XDR(Vec[Symbol("leak_alarm_claim_v1"), contract, u64 id, claimant]))` locally.
- Writes go through `invoke` (build → simulate → assemble → sign → send → poll), with an `onPhase` progress callback: `createAlarm`, `claim`, `refund`. Signing is a pluggable `SignTx` (`keypairSigner(kp)`, Freighter, …).
- Errors (`src/errors.ts`): `toLeakAlarmError(raw, { leakAlarmContract, events })` follows the diagnostic events to the contract where the failure started. `Error(Contract, #n)` gets a Leak Alarm name (e.g. `NotOpen`) only when the Leak Alarm contract raised it; token (SAC) errors map to `InsufficientBalance`, `TrustlineMissing`, `AccountMissing`, … (the SAC's `#10` "balance too low" is not Leak Alarm's `#10` `Expired`). Host errors map to `BadSignature`, `AuthFailed`, `ResourceLimit`.
- `checkIssuerBalance(cfg, token, issuer, amount)` / `checkRewardBalance(...)`: pre-check before `create_alarm` ("Not enough balance: you have X XLM, the reward needs Y XLM (plus fees)").
- `matchVariants(variants, attempts, derive)` (`src/matching.ts`): derives for every variant, compares each stored pubkey byte for byte, returns the matching index (never assumes list order), reports ambiguity, tries attempts in order (v2 then legacy v1).
- Helpers: `friendbotFund`, `explorer.tx/account/contract`, `formatUnits`/`parseUnits` (7 decimals), `displayStatus`.
