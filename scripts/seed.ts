/**
 * Seeds two demo alarms on testnet with the issuer from ../.env (ISSUER_SECRET).
 *   A) "Demo University CHM101 Final": 3 centres, public questions from app/src/demo/demoData.ts
 *   B) "Demo Professional Accounting Exam — Paper 2": 2 centres, questions ONLY in the
 *      gitignored scripts/.private-questions.json (created on first run), so B stays unclaimable.
 * Public results go to scripts/seed-output.json. Secrets and B's questions are never printed.
 *
 * Usage: npm run seed            (refuses to re-seed if seed-output.json has alarms)
 *        npm run seed -- --force
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomInt } from "node:crypto";
import { Keypair, createAlarm, keypairSigner, explorer, formatUnits, friendbotFund, parseUnits, server, tokenBalance } from "@leak-alarm/client";
import { bytesToHex, estimateStrength, randomSalt } from "@leak-alarm/keyderive";
import { DEMO_CENTRES, SEED_EXAM_LABEL } from "../app/src/demo/demoData.ts";
import { PRIVATE_FILE, decimalsOf, deriveVariants, loadConfig, readOutput, writeOutput } from "./lib.ts";

const LABEL_B = "Demo Professional Accounting Exam — Paper 2";
const DAY = 86_400;

type CentreQs = { centre: string; questions: string[] };

function pick<T>(a: T[]): T {
  return a[randomInt(a.length)]!;
}

/** Random but realistic long accounting questions, two wording variants. */
function generatePrivateQuestions(): CentreQs[] {
  const co = pick(["Adebayo Textiles Ltd", "Kestrel Logistics plc", "Harmattan Foods Ltd", "Okavango Mining plc", "Zuma Pharmaceuticals Ltd", "Bluewater Fisheries Ltd", "Sahel Solar plc"]);
  const sub = pick(["Mopani Packaging Ltd", "Riverbend Plastics Ltd", "Ijora Cold Storage Ltd", "Cedar Print Works Ltd"]);
  const pct = pick([60, 70, 75, 80, 85]);
  const cost = randomInt(18, 95) * 100_000;
  const nci = randomInt(3, 25) * 100_000;
  const ret = randomInt(4, 40) * 100_000;
  const fvAdj = randomInt(2, 15) * 50_000;
  const yrs = pick([4, 5, 8, 10]);
  const asset = randomInt(12, 90) * 10_000;
  const resid = randomInt(1, 9) * 5_000;
  const life = pick([5, 6, 8]);
  const rate = pick([20, 25, 30]);
  const month = pick(["March", "June", "September"]);
  const year = randomInt(2021, 2026);
  const n = (x: number) => x.toLocaleString("en-GB");
  const q1a = `On 1 January ${year}, ${co} acquired ${pct}% of the equity shares of ${sub} for N${n(cost)}. At that date the retained earnings of ${sub} were N${n(ret)} and the fair value of its plant exceeded the carrying amount by N${n(fvAdj)}, with a remaining useful life of ${yrs} years. The non-controlling interest is measured at its fair value of N${n(nci)}. Calculate the goodwill arising on acquisition and prepare the consolidated retained earnings working at 31 December ${year}.`;
  const q1b = `${co} bought ${pct}% of the equity shares in ${sub} on 1 January ${year} at a cost of N${n(cost)}. The non-controlling interest is valued at its fair value of N${n(nci)}. At the acquisition date, ${sub} had retained earnings of N${n(ret)}, and its plant had a fair value N${n(fvAdj)} above carrying amount with ${yrs} years of useful life remaining. Calculate the goodwill on acquisition and prepare the consolidated retained earnings working at 31 December ${year}.`;
  const q2a = `A machine costing N${n(asset)} with an estimated residual value of N${n(resid)} and a useful life of ${life} years was purchased on 1 ${month} ${year}. Prepare the depreciation schedule for the first three years under both the straight-line method and the reducing-balance method at ${rate}% per annum, and explain which method better reflects the pattern of economic benefits.`;
  const q2b = `On 1 ${month} ${year} the company purchased a machine for N${n(asset)}; its useful life is estimated at ${life} years and its residual value at N${n(resid)}. For the first three years, prepare the depreciation schedule using the reducing-balance method at ${rate}% per annum and the straight-line method, and explain which method better reflects the pattern of economic benefits.`;
  return [
    { centre: "Port Harcourt", questions: [q1a, q2a] },
    { centre: "Ibadan", questions: [q1b, q2b] },
  ];
}

function loadPrivateQuestions(): CentreQs[] {
  if (!existsSync(PRIVATE_FILE)) {
    writeFileSync(PRIVATE_FILE, JSON.stringify({ label: LABEL_B, centres: generatePrivateQuestions() }, null, 2) + "\n", { mode: 0o600 });
    console.log("Created scripts/.private-questions.json (gitignored; keep it private).");
  }
  return JSON.parse(readFileSync(PRIVATE_FILE, "utf8")).centres;
}

async function main() {
  const cfg = loadConfig();
  const secret = process.env.ISSUER_SECRET;
  if (!secret) throw new Error("ISSUER_SECRET missing in ../.env");
  const issuer = Keypair.fromSecret(secret);
  const issuerPk = issuer.publicKey();

  const prev = readOutput();
  if (prev.alarms?.length && !process.argv.includes("--force")) {
    console.error("seed-output.json already lists alarms; re-run with --force to create more.");
    process.exit(1);
  }

  console.log(`Contract ${cfg.contractId}\nIssuer   ${issuerPk}`);
  try {
    await server(cfg).getAccount(issuerPk);
  } catch {
    console.log("Issuer account not found; funding via friendbot…");
    await friendbotFund(issuerPk);
  }
  const decimals = await decimalsOf(cfg, cfg.tokenId);
  const bal = await tokenBalance(cfg, cfg.tokenId, issuerPk);
  console.log(`Issuer token balance: ${formatUnits(bal, decimals)}`);
  const need = parseUnits("175", decimals);
  if (bal < need + parseUnits("2", decimals)) throw new Error(`Issuer needs at least 177 tokens (has ${formatUnits(bal, decimals)}).`);

  const plan = [
    { key: "A", label: SEED_EXAM_LABEL, amount: "100", centres: DEMO_CENTRES.map((c) => ({ centre: c.centre, questions: [...c.questions] })), publicQuestions: true },
    { key: "B", label: LABEL_B, amount: "75", centres: loadPrivateQuestions(), publicQuestions: false },
  ];

  const now = Math.floor(Date.now() / 1000);
  const results = [];
  for (const p of plan) {
    console.log(`\n[${p.key}] ${p.label}`);
    for (const c of p.centres) {
      const s = estimateStrength(c.questions);
      console.log(`  strength ${c.centre}: ${s.level} (~${s.bits} bits)`);
    }
    const salt = randomSalt();
    const variants = await deriveVariants(salt, p.centres);
    const expiresAt = now + 30 * DAY;
    const r = await createAlarm(
      cfg,
      { issuer: issuerPk, token: cfg.tokenId, amount: parseUnits(p.amount, decimals), examLabel: p.label, expiresAt, variants, kdfSalt: salt },
      { source: issuerPk, sign: keypairSigner(issuer) },
    );
    console.log(`  alarm id ${r.alarmId}  tx ${r.hash}\n  ${explorer.tx(r.hash)}`);
    results.push({
      key: p.key,
      alarmId: r.alarmId.toString(),
      label: p.label,
      amount: p.amount,
      token: cfg.tokenId,
      expiresAt,
      createTx: r.hash,
      kdfSaltHex: bytesToHex(salt),
      centres: variants.map((v) => ({ centre: v.centre, pubkeyHex: bytesToHex(v.pubkey) })),
      questionsPublic: p.publicQuestions,
    });
  }
  writeOutput({ network: "testnet", contractId: cfg.contractId, issuer: issuerPk, createdAt: new Date().toISOString(), alarms: [...(prev.alarms ?? []), ...results] });
  console.log("\nWrote scripts/seed-output.json");
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
