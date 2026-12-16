# @leak-alarm/client

A small TypeScript wrapper around the Leak Alarm Soroban contract, built on `@stellar/stellar-sdk` v17. The app and the scripts both use it.

- Reads run through simulation with a random source account, so no wallet or funded account is needed: `getAlarm`, `listAllAlarms`, `alarmCount`, `claimMessageOnChain`, `tokenBalance`.
- `claimMessageLocal(contractId, alarmId, claimant)` builds `sha256(XDR(Vec[Symbol("leak_alarm_claim_v1"), contract, u64 id, claimant]))` locally.
- Writes go through `invoke` (build → `prepareTransaction` → sign → send → poll), with an `onPhase` progress callback: `createAlarm`, `claim`, `refund`. Signing is a pluggable `SignTx` (`keypairSigner(kp)`, Freighter, …).
- Contract errors such as `Error(Contract, #9)` are mapped to `LeakAlarmError` with `code: "NotOpen"`, etc.
- Helpers: `friendbotFund`, `explorer.tx/account/contract`, `formatUnits`/`parseUnits` (7 decimals), `displayStatus`.
