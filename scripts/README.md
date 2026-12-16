# scripts

Node + TypeScript scripts, run with `tsx`. Start them from the repo root; each one builds the packages first.

| Command | What it does | Network writes |
|---|---|---|
| `npm run seed` | Creates 2 **v2** alarms with the issuer from `../.env` (`ISSUER_SECRET`). **A**: "Demo University CHM101 Final (v2)", 3 centres (Abuja/Lagos/Kano), 100 XLM, 30 days, public demo questions (`app/src/demo/demoData.ts`). **B**: "Demo Professional Accounting Exam — Paper 2 (v2)", 2 centres, 75 XLM, 30 days, questions only in the gitignored `scripts/.private-questions.json` (generated on first run, regenerated if it breaks the two-question / similarity rules; the old file is kept as a gitignored backup). Both are validated first with the app's rules. Writes `seed-output.json` → `v2` (ids, tx hashes, pubkeys; no secrets, no B questions) and moves the earlier v1 run under `legacy`. Add `-- --force` to seed again. | yes (issuer) |
| `npm run demo-claim` | Claims v2 alarm A by "pasting" the whole leaked Lagos paper into one box (split, first two questions) with a fresh friendbot claimant. Checks `Claimed` + centre == Lagos, then records `v2.demoClaim`. | yes (fresh account) |
| `npm run claim-legacy -- <id> [--dry-run]` | Claims a legacy (v1) demo alarm with the Lagos questions exactly as in `demoData.ts` (numbers, two boxes, v1 combine) and a fresh friendbot claimant (secret never printed). Does nothing if the alarm isn't Open or no variant matches. `--dry-run` only checks the match. Records `legacy.legacyClaims`. | yes (fresh account) |
| `npm run refund -- <id>` | Refunds an expired, unclaimed alarm with `ISSUER_SECRET`. Refuses if the key isn't the issuer, the alarm isn't Open, or it hasn't expired. | yes (issuer) |
| `npm run e2e` | Self-contained testnet test with fresh friendbot accounts only. Covers: the validation helper (identical rejected, similar flagged), a too-large reward (pre-check + decoded `InsufficientBalance`, not `Expired`), create, typing scenarios (no numbers, `cm^3`, whole paper in one box → match; appended answer, changed number → no match; one question → refused), local == on-chain claim message, front-running / wrong-claimant / wrong-index rejections, a relayed valid claim with an exact balance check, attribution, and a second claim failing with `NotOpen`. | yes (fresh accounts) |

Secrets are read from `../.env` with dotenv and never printed. Keep `scripts/.private-questions*.json` private: anyone holding them can claim alarm B (and legacy alarm #4).
