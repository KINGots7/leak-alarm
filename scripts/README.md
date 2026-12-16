# scripts

Node + TypeScript scripts, run with `tsx`. Start them from the repo root; each one builds the packages first.

| Command | What it does | Network writes |
|---|---|---|
| `npm run seed` | Creates 2 alarms with the issuer from `../.env` (`ISSUER_SECRET`). **A**: "Demo University CHM101 Final", 3 centres, 100 XLM, 30 days, public demo questions (`app/src/demo/demoData.ts`). **B**: "Demo Professional Accounting Exam — Paper 2", 2 centres, 75 XLM, 30 days, questions only in the gitignored `scripts/.private-questions.json` (generated on first run). Writes `seed-output.json` with ids, tx hashes and pubkeys (no secrets, no B questions). Add `-- --force` to seed again. | yes (issuer) |
| `npm run demo-claim` | Claims alarm A with the leaked Lagos wording and a fresh friendbot claimant. Checks `Claimed` + centre == Lagos, then appends `demoClaim` to `seed-output.json`. | yes (fresh account) |
| `npm run e2e` | Self-contained testnet test with fresh friendbot accounts only. Covers: create, no match for a wrong question, local == on-chain claim message, front-running / wrong-claimant / wrong-index rejections, a relayed valid claim with an exact balance check, attribution, and a second claim failing with `NotOpen`. | yes (fresh accounts) |

Secrets are read from `../.env` with dotenv and never printed. Keep `scripts/.private-questions.json` private: anyone holding it can claim alarm B.
