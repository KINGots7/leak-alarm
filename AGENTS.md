# AGENTS.md — guide for coding agents

Leak Alarm is a Soroban (Stellar) bounty contract with a browser app. An exam body locks a reward against one ed25519 public key per exam centre. Each key is derived from that centre's question wording with argon2id. Whoever holds a leaked paper re-derives the key locally and signs a claim bound to their own address. The contract verifies the signature, pays out and records which centre leaked. Solo hackathon project (Stellar Hacks: Full Orbit) by Mohammed / KINGots7. Write docs in the first person singular ("I", never "we").

## Layout

| Path | What |
|---|---|
| `contracts/leak-alarm/src/lib.rs` | The contract: `create_alarm`, `claim`, `refund`, `get_alarm`, `alarm_count`, `list_alarms`, `claim_message`. The message spec is in the module docs. |
| `contracts/leak-alarm/src/test.rs` | 18 unit tests (soroban-sdk testutils, ed25519-dalek, sha2). |
| `packages/keyderive/` | v2 (current): `normalizeQuestion`, `combineQuestions`, `splitQuestions`, `prepareQuestions`, `centreSalt`, `deriveVariantKeypair` (argon2id via hash-wasm). Legacy v1 (frozen, `src/v1.ts`): `normalizeQuestionV1`, `combineQuestionsV1`, `centreSaltV1`, `deriveVariantKeypairV1`. Also `buildClaimAttempts` (v2, then v2 with typed N/x-between-numbers read as ₦/× via `typedSymbolsToUnicode`, then that plus a spaced ` x ` between single letters/numbers/brackets read as × via `spacedTimesToUnicode` (`n x R x T`), each extra attempt only if its normalised text differs, then v1), `estimateStrength`, `checkCentreWording`/`compareWording` (identical/similar wording). Vitest tests in `test/`. |
| `packages/client/` | TS wrapper around the contract (simulated reads, `invoke`, `createAlarm`, `claim`, `refund`, `claimMessageLocal`/`claimMessageOnChain`), error decoder (`src/errors.ts`), `checkIssuerBalance`, `matchVariants` (`src/matching.ts`). Vitest tests in `test/`. |
| `app/` | Vite + React SPA (HashRouter). KDF runs in `src/lib/kdf.worker.ts`; claim flow in `src/lib/claimFlow.ts`; demo data in `src/demo/demoData.ts`; defaults in `src/config.ts`. |
| `scripts/` | `seed.ts`, `demo-claim.ts`, `claim-legacy.ts`, `refund.ts`, `e2e.ts` (tsx). `seed-output.json` is the public record of the seeded alarms (`legacy` = v1 run, `v2` = current). |
| `.github/workflows/pages.yml` | CI on every push/PR (cargo test, keyderive + client vitest, typecheck, build); deploys `app/dist` to GitHub Pages on push to `main` when both test jobs pass. |

## Commands (from the repo root)

```sh
npm install
npm run dev            # build packages, start the app against the deployed testnet contract
npm test               # keyderive + client vitest + cargo test
npm run typecheck      # packages, app, scripts
npm run build          # app/dist
npm run e2e            # testnet end-to-end, fresh friendbot accounts, no secrets
npm run seed           # needs ISSUER_SECRET in .env (writes scripts/seed-output.json, "v2" section)
npm run demo-claim     # claims seeded v2 alarm A (Lagos); needs seed-output.json
npm run claim-legacy -- <id> [--dry-run]  # claims a legacy v1 demo alarm with the Lagos wording; fresh friendbot claimant
npm run refund -- <id> # refund an expired alarm; needs ISSUER_SECRET
stellar contract build # -> target/wasm32v1-none/release/leak_alarm.wasm
cargo test
```

Toolchain: Node 24, Rust + the `wasm32v1-none` target, Stellar CLI 30.x, soroban-sdk 30.

## Invariants (do not break)

1. **Claim message v1 is frozen.** It is `sha256(XDR(ScVal::Vec[Symbol("leak_alarm_claim_v1"), Address(contract), U64(alarm_id), Address(claimant)]))`. The contract (`CLAIM_DOMAIN`, `message_hash`) and `packages/client` (`claimMessageLocal`) must agree. `test::claim_message_matches_offchain_computation` and the app's local-vs-on-chain check enforce this. Any change needs a new tag (`..._v2`), a new contract deployment and matching client changes together.
2. **KDF is frozen.** The current scheme is **v2**: `DOMAIN_TAG = "leak-alarm-v2"`, the v2 normalisation in `packages/keyderive/src/v2.ts` (NFKC, lowercase, mark tags and leading labels removed, only `\p{L}\p{N}\p{M}` kept, questions joined with `"|"`), the per-centre salt `sha256(tag ‖ salt16 ‖ normalizeCentre(centre))` and `DEFAULT_KDF_PARAMS` (argon2id m=65536 KiB, t=3, p=1, 32 bytes). These determine the on-chain public keys. Legacy **v1** (`src/v1.ts`, tag `"leak-alarm-v1"`) must stay byte-for-byte as is: alarms #1–#8 use it, and the claim page falls back to it. The test "reproduces the on-chain Lagos key of legacy alarm #3" guards that. Never edit either in place; add a v3 with a new tag instead.
3. **Two-question rule.** An alarm is keyed on the **first two questions** of each centre's paper (`QUESTIONS_PER_PAPER = 2`). The create UI has exactly two boxes per centre; the claim UI accepts two boxes or one pasted block (auto-split, first two used). Keep the create-side wording checks: identical wording (after v2 normalisation) is blocked, and similar wording needs a per-pair "I understand".
4. **The signature binds the claimant.** `claim` must not require claimant auth, and it must never pay anyone other than the `claimant` that was signed over (relay and front-running safety).
5. **Questions never leave the device.** Never send question text, derived seeds or signatures-in-progress to any server, log, analytics or storage. Only public keys, the salt and centre names go on-chain.
6. **Never commit secrets.** Leave `.env`, `scripts/.private-questions*.json` and any `S...` key alone. Don't print or cat them. `.env.example` files list names only, and `ISSUER_SECRET` stays empty.
7. **Tests must pass.** Run `cargo test` (18 tests) and the keyderive and client vitest suites (`npm test` runs all three) before you finish. When you change contract behaviour, add a test.
8. **Testnet only.** The contract is unaudited. Don't add mainnet defaults.
9. **Error decoding is attribution-based.** Only map `Error(Contract, #n)` to Leak Alarm names when the diagnostic events say the Leak Alarm contract raised it (token SAC `#10` = balance too low, not `Expired`).
10. **Tipster safety.** A "no wallet" payout account's secret is shown, with a required "I saved this secret key" tick, *before* the claim is sent. Never pre-tick it.
11. Keep `strength` policy behaviour (weak = < 60 normalised chars or < 10 words) blocking in the create flow unless the user ticks the explicit demo override.

## Deploying

- **App:** push to `main` and GitHub Actions (`pages.yml`) runs cargo + vitest + typecheck, builds and publishes to https://kingots7.github.io/leak-alarm/. For a local static build, run `npm run build` → `app/dist`.
- **Contract:**
  ```sh
  stellar contract build
  stellar contract deploy --wasm target/wasm32v1-none/release/leak_alarm.wasm --source <key-alias> --network testnet
  ```
  Then update `CONTRACT_ID` (root `.env`), `VITE_CONTRACT_ID` (or the default in `app/src/config.ts`) and `TESTNET.contractId` in `scripts/lib.ts`. Re-seed with `npm run seed -- --force` if needed.
- The current deployment is `CCOSLJRKWQ7P5XSVI3BRGRAJGGW5YQJE5QOICN3A3X3ZTMYM3ZGPJVPM` on testnet.
