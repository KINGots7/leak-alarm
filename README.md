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

In Nigeria, NECO questions were reportedly being sold for about ₦3,000 before a recent exam ([BusinessDay](https://businessday.ng/education/article/alausa-reveals-neco-question-papers-sold-for-n3000-ahead-of-exams/)). A 2025 WAEC English paper leak reportedly came to light through one person's tip-off ([Business Hallmark](https://hallmarknews.com/?p=126588)). Tip-offs like that are rare because whistleblowers usually get nothing for the risk they take. Leakers, meanwhile, get paid.

Leak Alarm flips the incentive. Before the exam, the exam body locks a reward. Anyone who gets the leaked paper can claim the reward straight away, without revealing the questions to anyone. The claim is public proof that the paper is out, and it shows which centre's copy leaked.

## Who it's for

- **Universities** running their own exams.
- **Professional exam bodies and certification boards** (accounting, law, medicine, IT).
- **Companies** guarding launch documents, earnings or other "secret until date X" material.

National exams are moving to computer-based testing (CBT), so I'm targeting universities and professional bodies first. They still print papers and run many centres.

## How it works

1. **Issuer (offline).** For each centre's version of the paper, the browser turns the **first two questions** into an ed25519 keypair (normalise → argon2id → seed). Only the **public keys** go on-chain.
2. **`create_alarm`** locks the reward (any Stellar Asset Contract token) together with one public key per centre and a random 16-byte salt.
3. **Leak.** Someone holding the paper types (or pastes) its first two questions. The browser re-derives the key for every centre and finds the one whose stored key matches.
4. **Claim.** The browser signs a message that binds the claimant's own address and submits `claim`. The contract checks the signature with `ed25519_verify` and pays the claimant. It also records the leaked centre and emits a `claimed` event.

```mermaid
sequenceDiagram
    autonumber
    actor I as Issuer (exam body)
    participant B as Browser (local only)
    participant C as LeakAlarm contract
    actor W as Whistleblower

    I->>B: Question 1 + Question 2 per centre
    B->>B: normalise → argon2id(64 MB, t=3, per-centre salt) → ed25519 pubkey
    I->>C: create_alarm(token, amount, label, expiry, [centre, pubkey]…, salt)
    C-->>C: lock reward, store pubkeys (no question text)

    Note over W: paper leaks
    W->>B: types/pastes the first two questions of the leaked copy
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

Each centre gets its own wording of the paper. The key is also salted per centre, using `sha256("leak-alarm-v2" ‖ salt ‖ centre)`. So the leaked copy only matches the key of the centre it came from. A successful claim stores `leaked_variant` on-chain and emits the centre name, which tells the issuer where to look. One alarm can hold up to 20 centres.

- **Identical wording is blocked.** The create form compares every pair of centres after normalisation (Question 1 | Question 2). If two centres would get the same wording, both show an inline error and the alarm can't be created.
- **Similar wording needs an explicit "I understand".** A leaker holding centre A's paper could try about a thousand small edits to produce centre B's key and frame centre B. The form flags a pair when the normalised texts are fewer than 8 characters apart (edit distance) or a word-level diff shows at most 2 short differing tokens per side (for example one changed number). Make each centre's wording differ in several places: different numbers **and** rephrased sentences.
- **The claim page never assumes list order.** It derives a key for every centre and picks the variant whose stored public key equals the derived key byte for byte. That variant's own index goes into `claim()`. If more than one variant matched, it reports the clash and refuses to claim.

## Which questions to type, and how they are normalised (v2)

**The rule: always the first two questions of the paper, in order.** The issuer enters Question 1 and Question 2 for each centre, word for word as printed. A claimant types the same two from the leaked copy. Question 3 and later are ignored.

The claim page accepts either layout:

- two boxes (Question 1, Question 2), or
- everything pasted into one box (for example the whole paper). It is split on line-start numbering (`1.`, `2)`, `(2)`, `Q2:`, `Question 2`), then on blank lines, then on "… end of sentence. 2. Next question". If the first numbered line is Question 1, the paper header above it (university, course, instructions, "SECTION A" …) is ignored, and so are page footers such as "Page 1 of 4 · …". If more than two questions are found, the first two are used and the page says so.

Each question is then normalised (`packages/keyderive/src/v2.ts`):

1. Unicode NFKC and lowercase: `³` → `3`, `⁻` → `−`, full-width letters → ASCII, curly quotes unified.
2. Mark tags are removed anywhere: `[10 marks]`, `(5 marks)`, `[1 mark]`, `(10 mks)`, `[Total: 20 marks]`.
3. Leading labels are removed, repeatedly (`1. (a)` goes too): `1.`, `1:`, `2)`, `(2)`, `Q1`, `Q1:`, `Q.1`, `Question 1:`, `(a)`, `a)`, `(iv)`, and roman numerals `i.`–`x.` followed by a space. A bare letter with a dot (`a.`) is **kept**, because "a" is also a word. A decimal such as `25.0` at the start is kept.
4. Everything except letters, digits and combining marks is dropped, **including spaces**. `cm^3`, `cm³` and `cm 3` all become `cm3`; `dm⁻³`, `dm^-3` and `dm-3` all become `dm3`; `25.0 cm` becomes `250cm`.

The two normalised questions are joined with `|` and stretched with argon2id. Every word and number inside a question still counts, so a changed number, a changed word, an appended answer, a swapped order or a missing question gives a different key.

**Typed stand-ins for symbols.** `₦` and `×` are symbols, so v2 drops them, but a claimant on a keyboard types the letters `N` and `x`, which v2 keeps. If the normal v2 attempt finds nothing, the claim page tries once more with `N`/`n` right before a number read as `₦` (`N3,000`, `N 3,000`) and a standalone `x`/`X` between numbers read as `×` (`6 x 10^23`, `6x10^23`). If that still finds nothing and it would change the text, it tries a third time with a spaced ` x ` between operands also read as `×`, so `n x R x T` matches a printed `n × R × T`. The ` x ` needs whitespace on both sides, and each side must be a single letter (optionally with digits, like `R1`), a number, or a bracket (`(a + b) x (c + d)`). Multi-letter words block it, so `find x and y`, `solve for x`, `x = 4`, `2x + 3`, `x-ray` and `maximum` are never touched. The plain v2 text is always tried first, so a paper that literally printed ` x ` still matches. The normalisation itself is unchanged; a different number or word still gives a different key.

**Legacy alarms.** Alarms #1–#8 were created with the older v1 normalization (`"leak-alarm-v1"`: 1–3 boxes, punctuation → spaces, joined with `" | "`). The claim page still matches them via a legacy fallback: if no centre matches under v2, it retries the boxes as typed (and the pasted paper split into 2 or 3 questions, with and without mark tags) under v1, and shows "matched with legacy (v1) normalization". Any alarm created from the live site before this update was deployed is also v1 and is covered by the same fallback.

## Security notes

| Topic | What I did |
|---|---|
| **Guessability** | The key is only as strong as the question text. Questions are normalised (numbering, case, spacing, punctuation, symbols, mark tags), so the guess space is "the words and numbers". The create form shows a strength meter. Anything under 60 normalised letters/digits or 10 words (across Question 1 and Question 2) counts as **weak** and is blocked unless you tick an explicit demo override. Long, specific questions (names, numbers) are best. |
| **KDF** | argon2id, 64 MB memory, 3 iterations, parallelism 1, 32-byte output. In the browser it runs in a Web Worker. The salt is per centre (`sha256("leak-alarm-v2" ‖ 16-byte random alarm salt ‖ centre)`), so nothing can be precomputed across alarms or centres. |
| **Framing via similar wording** | Identical wording between centres is blocked; near-identical wording (a few characters or one or two short numbers apart) needs an explicit per-pair "I understand", with the framing risk explained. |
| **Tipster safety** | With the "no wallet" payout, the page generates the new account's keypair **before** claiming, shows its secret key with a copy button, and keeps the claim button disabled until you tick "I saved this secret key". Only then is the account funded and the claim sent. The claim UI also warns that the payout address and the claim are public on-chain forever, so a fresh address is best for privacy. |
| **Error handling** | `Error(Contract, #n)` is only named as a Leak Alarm error when the diagnostic events show the Leak Alarm contract raised it. The token (SAC) uses `#10` for "balance too low" while Leak Alarm uses `#10` for `Expired`; the decoder follows the oldest `error` event to the contract where the failure started and maps token errors (insufficient balance, missing trustline, missing account, frozen balance) separately. Before `create_alarm` the app also reads the issuer's balance and stops with "Not enough balance: you have X XLM, the reward needs Y XLM (plus fees)". |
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
- **Exact wording is required** (after normalisation). Numbering, spacing, punctuation, symbols and mark tags are forgiven, but typos from OCR or retyping must be fixed by hand, and Question 1 must come before Question 2.
- **Insiders can claim too.** Anyone who knows the questions can claim, including a printer or an invigilator. That still reveals that the paper is out, and from which centre, which is the point.
- **Short questions can be brute-forced.** That is why the strength meter exists. The issuer must also keep the questions secret off-chain until the exam.

## Testnet deployment

| | |
|---|---|
| Contract | [`CCOSLJRKWQ7P5XSVI3BRGRAJGGW5YQJE5QOICN3A3X3ZTMYM3ZGPJVPM`](https://stellar.expert/explorer/testnet/contract/CCOSLJRKWQ7P5XSVI3BRGRAJGGW5YQJE5QOICN3A3X3ZTMYM3ZGPJVPM) |
| Deploy tx | [`6a685192…f0a66f`](https://stellar.expert/explorer/testnet/tx/6a6851921146efcff0fe390ed0070662d559c94dee1c89d0fd623ac5fcf0a66f) |
| Token (demo) | Native XLM SAC `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |

### v2 alarms (current normalisation)

| Run | Alarm | Transactions |
|---|---|---|
| Seeded demo: "Demo University CHM101 Final (v2)" (3 centres, 100 XLM, public demo questions) | #10 | create [`5fe61727…463af2`](https://stellar.expert/explorer/testnet/tx/5fe617272927a05e7040bc1519352a1d9938602207e12b8a6744410030463af2) · claimed with the pasted **Lagos** paper (whole paper in one box) [`d89cab5a…508a1a`](https://stellar.expert/explorer/testnet/tx/d89cab5aaba4bab4ca18340a06a41fcffec599b19793d8b9a43359370a508a1a) → Lagos recorded as leaked, claimant +99.98 XLM |
| Seeded: "Demo Professional Accounting Exam — Paper 2 (v2)" (2 centres, 75 XLM). **Questions private; stays open.** | #11 | create [`9706b55f…c45695`](https://stellar.expert/explorer/testnet/tx/9706b55f39582e997042235744fba9843c15914668aedde9084911df8fc45695) |
| `npm run e2e` (v2): also checks that a 10,000 XLM reward decodes as insufficient balance, not "expired" | #9 | create [`c55f280d…a550b2`](https://stellar.expert/explorer/testnet/tx/c55f280d3903aacb5189b3d89ec3a66d7fb8893c8c3ffcb35eaacac088a550b2) · relayed claim [`7a7b7435…f6ba63`](https://stellar.expert/explorer/testnet/tx/7a7b7435d8fd98a41ea0be0064ff545c70fcf09388ec9df92d6a68b2c2f6ba63) |

The ids, salts and public keys of the seeded alarms are in [`scripts/seed-output.json`](scripts/seed-output.json) under `"v2"`.

### Legacy alarms (v1 normalisation)

Alarms #1–#8 were created before the normalization update (v1). The claim page tries v2 first and falls back to v1, so they still match.

| Run | Alarm | Transactions |
|---|---|---|
| Legacy seeded demo: "Demo University CHM101 Final" (3 centres, 100 XLM, public demo questions) | #3 | create [`3217c0a8…eb5887`](https://stellar.expert/explorer/testnet/tx/3217c0a8f43f44d454b71f96b980447693b2ea8c1a1c2b3f141a6de3d8eb5887) · claimed with the **Lagos** paper [`718bc87d…5e51bc`](https://stellar.expert/explorer/testnet/tx/718bc87db69d90aa401b09d7d18ba10ba49b918a7f30be540633ba5f245e51bc) |
| Legacy seeded: "Demo Professional Accounting Exam — Paper 2" (2 centres, 75 XLM). **Still open; its questions are private.** I'll refund it with [`scripts/refund.ts`](scripts/refund.ts) (`npm run refund -- 4`) after it expires in mid-January 2027. | #4 | create [`1cf7faea…05ed88`](https://stellar.expert/explorer/testnet/tx/1cf7faea1570399504205e6b601b98dbc389a75a6b36a13ddbdf4eafe605ed88) |
| Legacy `npm run e2e` | #1, #2 | #2: create [`de6262f2…16743e`](https://stellar.expert/explorer/testnet/tx/de6262f2ebc4aac70a191bc81cb5201d8ce3d53b6a8f1d333745e0bbe916743e) · relayed claim [`ee9f14b2…7ee7af`](https://stellar.expert/explorer/testnet/tx/ee9f14b26c6ccda042e20dafe44dfbf7927d32a018b0cb6fb717f1f8af7ee7af) |
| Legacy live-site browser demo (`#/demo`) | #5 | create [`b805b4ce…04340f`](https://stellar.expert/explorer/testnet/tx/b805b4cee9f0556b14b662dee3dc7a3528f4c4710486092d39f41c3d4e04340f) · claim [`2304ee3f…779120`](https://stellar.expert/explorer/testnet/tx/2304ee3f66a3b7f4dfc0713f7b8f3cc44ed41097232f3d02daaaa53502779120) |
| Legacy live-site browser demo (`#/demo`), created by a reviewer on the old site | #6 | claimed with the **Lagos** wording via the v1 fallback in [`scripts/claim-legacy.ts`](scripts/claim-legacy.ts) [`9e9e77ff…b8f09a`](https://stellar.expert/explorer/testnet/tx/9e9e77ff5c4de961a20e90586e9edc45db8f13725c3c11a7c80489522bb8f09a) |
| Earlier `npm run e2e` run | #7 | create [`5a5989af…8358c9`](https://stellar.expert/explorer/testnet/tx/5a5989af737dccca5f6a8f7711848807f575a4d8404611b54b65854e928358c9) · relayed claim [`b8da2a18…7c4752`](https://stellar.expert/explorer/testnet/tx/b8da2a18614e748fee05f88d8804215f7920563ae857c5e9a5736f38af7c4752) |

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
packages/keyderive/     v2 (+ legacy v1) normalisation, question splitting, argon2id per-centre keys, strength + similarity checks (+ vitest)
packages/client/        TS wrapper around the contract (reads, invoke, claim message, error decoder, balance pre-check, variant matching) (+ vitest)
app/                    Vite + React SPA: board, create alarm, claim, 1-minute demo, security page
scripts/                testnet seed, demo claim, legacy claim, refund, end-to-end test (tsx); seed-output.json = public record
docs/screenshots/       README images
.github/workflows/      CI (cargo + vitest + build on every push/PR) and GitHub Pages deploy
```

## How to run

**Prereqs:** Node 24, Rust with the `wasm32v1-none` target, and Stellar CLI 30.x. Rust and the CLI are only needed to build or test the contract.

```sh
npm install
npm run dev          # the one command: starts the app against the deployed testnet contract
```

Other commands:

```sh
npm test             # keyderive + client vitest, then cargo test (18 contract tests)
npm run e2e          # end-to-end on testnet with fresh friendbot accounts (no secrets needed)
npm run build        # app/dist (static, HashRouter)
npm run seed         # create the 2 v2 demo alarms; needs ISSUER_SECRET in .env
npm run demo-claim   # claim seeded v2 alarm A with the pasted Lagos paper (fresh friendbot claimant; run seed first)
npm run claim-legacy -- <id> [--dry-run]   # claim a legacy v1 demo alarm with the Lagos wording (fresh friendbot claimant)
npm run refund -- <id>                     # refund an expired, unclaimed alarm; needs ISSUER_SECRET in .env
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
| keyderive (vitest): v2 normalisation (numbering, `cm^3`/`cm³`/`cm 3`, `dm⁻³`, spacing, quotes, mark tags, one-box paste), different keys for changed numbers/words/answers/order/count, splitting, whole photo text with header and footer (3 questions; matches only Lagos of alarm #10 and reproduces its three on-chain keys), typed `N`/`x` read as `₦`/`×`, legacy v1 vector (reproduces alarm #3's on-chain key), default 64 MB params, strength, similarity heuristic | `npm run test -w @leak-alarm/keyderive` | **50 passed** |
| client (vitest): error decoder (token `#10` → InsufficientBalance vs Leak Alarm `#10` → Expired, using captured testnet events and text logs), balance pre-check, variant matching (all variants, order-independent, ambiguity, v1 fallback) | `npm run test -w @leak-alarm/client` | **15 passed** |
| Testnet end-to-end: validation (identical rejected, similar flagged), 10,000 XLM reward → insufficient balance (pre-check and decoded contract error), typing scenarios (no numbers, `cm^3`, one-box paste, appended answer, changed number), local == on-chain message, front-running / wrong claimant / wrong index rejected, relayed claim with exact balance check, attribution, second claim → `NotOpen` | `npm run e2e` | **passed** (alarm #9 above) |

CI ([`pages.yml`](.github/workflows/pages.yml)) runs `cargo test`, the JS tests and the build before every Pages deploy.

## Deployment

The app is a static SPA on GitHub Pages. [`.github/workflows/pages.yml`](.github/workflows/pages.yml) runs on every push and pull request:

- **contract**: Rust stable (`dtolnay/rust-toolchain`, target `wasm32v1-none`), `Swatinem/rust-cache`, `cargo test`;
- **build**: `npm ci` → build packages → keyderive and client vitest → typecheck → `npm run build`.

On pushes to `main`, the **deploy** job publishes `app/dist` to Pages, and it only runs if both jobs above succeed.

## Roadmap

- USDC as the default reward token
- OCR from a photo of the leaked paper (with a correction step)
- Passkey smart wallets for claimants (no seed phrase)
- A real relayer service for fee-less claims
- Fuzzy matching for OCR typos (a small, bounded edit budget per question)
- Issuer dashboard and leak notifications

## Built with

[Soroban](https://soroban.stellar.org) smart contracts · [@stellar/stellar-sdk](https://github.com/stellar/js-stellar-sdk) · [hash-wasm](https://github.com/Daninet/hash-wasm) argon2id · React + Vite · built with [Claude Code](https://claude.com/claude-code).

Built solo by Mohammed ([@KINGots7](https://github.com/KINGots7)) for Stellar Hacks: Full Orbit.

## License

[MIT](LICENSE)
