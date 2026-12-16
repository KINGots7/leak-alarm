# Leak Alarm

**Pay the tip-off, not the leak.**

An on-chain bounty on Stellar (Soroban) that pays the first person who can prove they hold a leaked exam paper, and records which exam centre it leaked from. The questions never go on-chain.

- **Live demo:** https://kingots7.github.io/leak-alarm/
- **Try it in 1 minute (no wallet needed):** https://kingots7.github.io/leak-alarm/#/demo

<p>
  <img src="docs/screenshots/home.png" alt="Home" width="240">
  <img src="docs/screenshots/demo1.png" alt="1-minute demo" width="240">
  <img src="docs/screenshots/board.png" alt="Alarm board" width="240">
</p>

---

## The problem

Exam papers leak, and the people who could report a leak have no reason to.

In Nigeria, NECO questions were reportedly being sold for about ₦3,000 before a recent exam. A 2025 WAEC English paper leak reportedly came to light through one person's tip-off. Tip-offs like that are rare because whistleblowers usually get nothing for the risk they take. Leakers, meanwhile, get paid.

Leak Alarm flips the incentive. Before the exam, the exam body locks a reward. Anyone who gets the leaked paper can claim the reward straight away, without revealing the questions to anyone. The claim is public proof that the paper is out, and it shows which centre's copy leaked.

## Who it's for

- **Universities** running their own exams.
- **Professional exam bodies and certification boards** (accounting, law, medicine, IT).
- **Companies** guarding launch documents, earnings or other "secret until date X" material.

National exams are moving to computer-based testing (CBT), so I'm targeting universities and professional bodies first. They still print papers and run many centres.

## How it works

1. **Issuer (offline).** For each centre's version of the paper, the browser turns 2–3 questions into an ed25519 keypair (normalise → argon2id → seed). Only the **public keys** go on-chain.
2. **`create_alarm`** locks the reward (any Stellar Asset Contract token) together with one public key per centre and a random 16-byte salt.
3. **Leak.** Someone holding the paper types the questions. The browser re-derives the key for each centre and finds the matching one.
4. **Claim.** The browser signs a message that binds the claimant's own address and submits `claim`. The contract checks the signature with `ed25519_verify` and pays the claimant. It also records the leaked centre and emits a `claimed` event.

```mermaid
sequenceDiagram
    autonumber
    actor I as Issuer (exam body)
    participant B as Browser (local only)
    participant C as LeakAlarm contract
    actor W as Whistleblower

    I->>B: questions per centre (2–3 each)
    B->>B: normalise → argon2id(64 MB, t=3, per-centre salt) → ed25519 pubkey
    I->>C: create_alarm(token, amount, label, expiry, [centre, pubkey]…, salt)
    C-->>C: lock reward, store pubkeys (no question text)

    Note over W: paper leaks
    W->>B: types the questions from the leaked copy
    B->>B: argon2id per centre → match a stored pubkey (e.g. Lagos)
    B->>B: msg = sha256(XDR(("leak_alarm_claim_v1", contract, alarm_id, claimant)))
    B->>B: sig = ed25519_sign(derived key, msg)
    B->>C: claim(alarm_id, variant_index, claimant, sig)
    C->>C: ed25519_verify(variants[i].pubkey, msg, sig)
    C->>W: transfer reward to claimant
    C-->>I: status=Claimed, leaked_variant=i, event ["claimed", id] → [claimant, i, centre]
```

Before signing, the app checks the message it computed locally against the contract's `claim_message` view and refuses to sign if they differ.

### Per-centre variants = leak attribution

Each centre gets a slightly different wording of the paper. The key is also salted per centre, using `sha256("leak-alarm-v1" ‖ salt ‖ centre)`. So the leaked copy only matches the key of the centre it came from. A successful claim stores `leaked_variant` on-chain and emits the centre name, which tells the issuer where to look. One alarm can hold up to 20 centres.

## Security notes

| Topic | What I did |
|---|---|
| **Guessability** | The key is only as strong as the question text. Questions are normalised (case, spacing, punctuation, quote style), so the guess space is "the words". The create form shows a strength meter. Anything under 60 normalised characters or 10 words counts as **weak** and is blocked unless you tick an explicit demo override. I recommend 2–3 long, specific questions (names, numbers). |
| **KDF** | argon2id, 64 MB memory, 3 iterations, parallelism 1, 32-byte output. In the browser it runs in a Web Worker. The salt is per centre (`sha256("leak-alarm-v1" ‖ 16-byte random alarm salt ‖ centre)`), so nothing can be precomputed across alarms or centres. |
| **Front-running** | The signed message is `sha256(XDR(("leak_alarm_claim_v1", contract, alarm_id, claimant)))`. Copying a pending claim from the mempool doesn't help: a different `claimant` makes the signature invalid. |
| **Relays / fee payers** | `claim` needs no auth from the claimant, because the signature is the authorisation. Anyone can pay the fee, and the payout can only go to the bound `claimant`. |
| **Privacy** | Questions never leave the device. Only public keys, the salt and centre names are on-chain. |
| **One payout** | The first valid claim wins. After that the alarm is `Claimed` and further claims fail with `NotOpen`. |
| **Refund** | If nobody claims before `expires_at`, the issuer can call `refund`. Claims at or after expiry fail. |

**Mocked parts and limitations (please read):**

- **Testnet only.** The contract is not audited.
- The demo pays in **XLM** (native SAC) instead of USDC. The contract takes any Stellar Asset Contract token, so USDC works unchanged.
- **Burner/demo accounts** (demo issuer, "fresh account" payout) are friendbot-funded keypairs. Their secrets are kept in browser `localStorage` or shown once. They are for the demo only.
- **No real relay server.** "Pay to a pasted address" creates a throwaway in-browser account that pays the fee.
- **Exact wording is required** (after normalisation). Typos from OCR or retyping must be fixed by hand, and the questions must be entered in paper order.
- **Insiders can claim too.** Anyone who knows the questions can claim, including a printer or an invigilator. That still reveals that the paper is out, and from which centre, which is the point.
- **Short questions can be brute-forced.** That is why the strength meter exists. The issuer must also keep the questions secret off-chain until the exam.

## Testnet deployment

| | |
|---|---|
| Contract | [`CCOSLJRKWQ7P5XSVI3BRGRAJGGW5YQJE5QOICN3A3X3ZTMYM3ZGPJVPM`](https://stellar.expert/explorer/testnet/contract/CCOSLJRKWQ7P5XSVI3BRGRAJGGW5YQJE5QOICN3A3X3ZTMYM3ZGPJVPM) |
| Deploy tx | [`6a685192…f0a66f`](https://stellar.expert/explorer/testnet/tx/6a6851921146efcff0fe390ed0070662d559c94dee1c89d0fd623ac5fcf0a66f) |
| Token (demo) | Native XLM SAC `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |

| Run | Alarm | Transactions |
|---|---|---|
| Seeded demo: "Demo University CHM101 Final" (3 centres, 100 XLM, public demo questions) | #3 | create [`3217c0a8…eb5887`](https://stellar.expert/explorer/testnet/tx/3217c0a8f43f44d454b71f96b980447693b2ea8c1a1c2b3f141a6de3d8eb5887) · claimed with the **Lagos** paper [`718bc87d…5e51bc`](https://stellar.expert/explorer/testnet/tx/718bc87db69d90aa401b09d7d18ba10ba49b918a7f30be540633ba5f245e51bc) |
| Seeded: "Demo Professional Accounting Exam — Paper 2" (2 centres, 75 XLM). **Still open; its questions are private.** | #4 | create [`1cf7faea…605ed88`](https://stellar.expert/explorer/testnet/tx/1cf7faea1570399504205e6b601b98dbc389a75a6b36a13ddbdf4eafe605ed88) |
| `npm run e2e` | #2 | create [`de6262f2…16743e`](https://stellar.expert/explorer/testnet/tx/de6262f2ebc4aac70a191bc81cb5201d8ce3d53b6a8f1d333745e0bbe916743e) · relayed claim [`ee9f14b2…7ee7af`](https://stellar.expert/explorer/testnet/tx/ee9f14b26c6ccda042e20dafe44dfbf7927d32a018b0cb6fb717f1f8af7ee7af) |
| Live-site browser demo (`#/demo`) | #5 | create [`b805b4ce…04340f`](https://stellar.expert/explorer/testnet/tx/b805b4cee9f0556b14b662dee3dc7a3528f4c4710486092d39f41c3d4e04340f) · claim [`2304ee3f…779120`](https://stellar.expert/explorer/testnet/tx/2304ee3f66a3b7f4dfc0713f7b8f3cc44ed41097232f3d02daaaa53502779120) |

## Contract API

| Function | Auth | Notes |
|---|---|---|
| `create_alarm(issuer, token, amount, exam_label, expires_at, variants, kdf_salt) -> u64` | issuer | Locks `amount` of `token`. Requires amount > 0, `expires_at` in the future, 1–20 variants `{centre, pubkey}` with unique pubkeys, label and centre 1–64 bytes, and a 16-byte salt. Ids start at 1. |
| `claim(alarm_id, variant_index, claimant, signature)` | none (the signature is the auth) | The alarm must be Open and `now < expires_at`. Verifies ed25519 over `claim_message` and pays the full amount to `claimant`. |
| `refund(alarm_id)` | issuer | The alarm must be Open and `now >= expires_at`. |
| `get_alarm(id) -> Alarm` | – | Includes `status`, `claimant`, `leaked_variant`, `claimed_at`. |
| `alarm_count() -> u64` | – | |
| `list_alarms(start, limit) -> Vec<Alarm>` | – | 0-based offset; `limit` capped at 50. |
| `claim_message(alarm_id, claimant) -> BytesN<32>` | – | The exact 32 bytes to sign. |

Events: `["created", id]`, `["claimed", id] → [claimant, variant_index, centre]`, `["refunded", id]`. Errors and the full message spec are in [`contracts/leak-alarm/README.md`](contracts/leak-alarm/README.md). An invalid signature traps the host (`ed25519_verify`) rather than returning a contract error.

## Repo layout

```
contracts/leak-alarm/   Soroban contract (Rust) + 18 unit tests (src/test.rs)
packages/keyderive/     question normalisation, argon2id per-centre key derivation, strength estimate (+ vitest)
packages/client/        thin TS wrapper around the contract (reads via simulation, invoke, claim message)
app/                    Vite + React SPA: board, create alarm, claim, 1-minute demo, security page
scripts/                testnet seed, demo claim, end-to-end test (tsx); seed-output.json = public record
docs/screenshots/       README images
.github/workflows/      GitHub Pages deploy
```

## How to run

**Prereqs:** Node 24, Rust with the `wasm32v1-none` target, and Stellar CLI 30.x. Rust and the CLI are only needed to build or test the contract.

```sh
npm install
npm run dev          # the one command: starts the app against the deployed testnet contract
```

Other commands:

```sh
npm test             # keyderive vitest + cargo test (18 contract tests)
npm run e2e          # end-to-end on testnet with fresh friendbot accounts (no secrets needed)
npm run build        # app/dist (static, HashRouter)
npm run seed         # create the 2 demo alarms; needs ISSUER_SECRET in .env
npm run demo-claim   # claim seeded alarm A with the Lagos wording (fresh friendbot claimant; run seed first)
```

**Configuration.** Names only. Every value is optional except `ISSUER_SECRET` for `seed`, and the defaults are the deployed testnet values.

- Root [`.env.example`](.env.example) → copy it to `.env` (gitignored). It is used by `scripts/`: `ISSUER_SECRET`, `STELLAR_RPC_URL`, `STELLAR_NETWORK_PASSPHRASE`, `CONTRACT_ID`, `TOKEN_ID`.
- [`app/.env.example`](app/.env.example) holds the app's settings: `VITE_CONTRACT_ID`, `VITE_RPC_URL`, `VITE_NETWORK_PASSPHRASE`, `VITE_TOKEN_ID`, `VITE_FRIENDBOT_URL` (and optional `VITE_TOKEN_SYMBOL`).

**Deploy your own contract:**

```sh
rustup target add wasm32v1-none
stellar contract build                     # → target/wasm32v1-none/release/leak_alarm.wasm
stellar keys generate me --network testnet --fund
stellar contract deploy \
  --wasm target/wasm32v1-none/release/leak_alarm.wasm \
  --source me --network testnet            # prints the new C... contract id
```

Then set `CONTRACT_ID` (scripts) and `VITE_CONTRACT_ID` (app) to the new id.

## Tests

| Suite | Command | Result |
|---|---|---|
| Contract (Rust, soroban-sdk testutils): auth, validation, valid claim + attribution, front-running, wrong key, replay, expiry, refund, pagination, off-chain message equality | `cargo test` | **18 passed** |
| keyderive (vitest): normalisation, determinism, per-centre/salt separation, order, signing, default 64 MB params, strength policy | `npm run test -w @leak-alarm/keyderive` | **13 passed** |
| Testnet end-to-end: create, no match for a wrong question, local == on-chain message, front-running / wrong claimant / wrong index rejected, relayed claim with exact balance check, attribution, second claim → `NotOpen` | `npm run e2e` | **passed** (alarm #2 above) |

## Deployment

The app is a static SPA on GitHub Pages. [`.github/workflows/pages.yml`](.github/workflows/pages.yml) runs on every push to `main`: `npm ci` → keyderive tests → `npm run build` → publish `app/dist`.

## Roadmap

- USDC as the default reward token
- OCR from a photo of the leaked paper (with a correction step)
- Passkey smart wallets for claimants (no seed phrase)
- A real relayer service for fee-less claims
- Multi-question partial matches (claim with any k of n questions)
- Issuer dashboard and leak notifications

## Built with

[Soroban](https://soroban.stellar.org) smart contracts · [@stellar/stellar-sdk](https://github.com/stellar/js-stellar-sdk) · [hash-wasm](https://github.com/Daninet/hash-wasm) argon2id · React + Vite · built with [Claude Code](https://claude.com/claude-code).

Built solo by Mohammed ([@KINGots7](https://github.com/KINGots7)) for Stellar Hacks: Full Orbit.

## License

[MIT](LICENSE)
