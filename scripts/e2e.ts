/**
 * Self-contained end-to-end test on testnet. Uses only fresh friendbot
 * accounts (never ../.env secrets). Keys use normalisation v2 and the
 * first-two-questions rule.
 *
 *  1. fresh issuer, claimant, relayer and attacker accounts (friendbot)
 *  2. the create-side validation helper rejects identical wording and flags similar wording
 *  3. a too-large reward: the balance pre-check refuses it, and the contract error decodes
 *     to InsufficientBalance (token error #10), NOT "Expired" (Leak Alarm error #10)
 *  4. create an alarm with 2 centres (demo-style wording + a random reference)
 *  5. reviewer typing scenarios against every centre, locally:
 *       without "1."/"2." → match · "cm^3" instead of "cm³" → match ·
 *       whole paper pasted into one box → match · answer appended → no match ·
 *       changed number → no match · only one question → refused
 *  6. claim_message: local == on-chain
 *  7. front-running / wrong claimant / wrong index rejected
 *  8. a valid claim relayed by a third account pays the claimant the exact amount
 *  9. status Claimed + leaked centre recorded; a second claim fails with NotOpen
 */
import { randomBytes } from "node:crypto";
import {
  Keypair,
  LeakAlarmError,
  checkIssuerBalance,
  claim,
  claimMessageLocal,
  claimMessageOnChain,
  createAlarm,
  explorer,
  formatUnits,
  friendbotFund,
  getAlarm,
  keypairSigner,
  parseUnits,
  tokenBalance,
} from "@leak-alarm/client";
import { bytesToHex, equalBytes, estimateStrength, prepareQuestions, randomSalt } from "@leak-alarm/keyderive";
import { DEMO_LAGOS_Q3, demoCentre } from "../app/src/demo/demoData.ts";
import { assert, deriveVariants, findMatchingVariant, loadConfig, validateCentres, TESTNET } from "./lib.ts";

const cfg = { ...loadConfig() };
// e2e always targets the configured contract but never needs ISSUER_SECRET.
const token = cfg.tokenId || TESTNET.tokenId;

let step = 0;
const log = (s: string) => console.log(`\n[${++step}] ${s}`);
const ok = (s: string) => console.log(`    ✓ ${s}`);

async function expectFailure(label: string, fn: () => Promise<unknown>): Promise<LeakAlarmError | Error> {
  try {
    await fn();
  } catch (e) {
    ok(`${label} rejected: ${(e as Error).message}`);
    return e as Error;
  }
  throw new Error(`ASSERTION FAILED: ${label} unexpectedly succeeded`);
}

const unnumber = (q: string) => q.replace(/^\d\.\s*/, "");
const asciiUnits = (q: string) => q.replace(/cm³/g, "cm^3").replace(/dm⁻³/g, "dm^-3").replace(/dm³/g, "dm^3");

async function main() {
  const t0 = Date.now();
  console.log(`Leak Alarm e2e on ${cfg.rpcUrl}\ncontract ${cfg.contractId}\ntoken    ${token}`);

  log("Fund fresh issuer, claimant, relayer and attacker via friendbot");
  const issuer = Keypair.random();
  const claimant = Keypair.random();
  const relayer = Keypair.random();
  const attacker = Keypair.random();
  await Promise.all([issuer, claimant, relayer, attacker].map((k) => friendbotFund(k.publicKey())));
  ok(`issuer ${issuer.publicKey()}`);
  ok(`claimant ${claimant.publicKey()}`);

  // Two centres: Alpha uses the Abuja wording, Beta the Lagos wording, each with a random reference.
  const ref = randomBytes(4).toString("hex");
  const abuja = demoCentre("Abuja").questions;
  const lagos = demoCentre("Lagos").questions;
  const centres = [
    { centre: "Alpha", questions: [abuja[0], `${abuja[1]} (Paper reference E2E-${ref}.)`] },
    { centre: "Beta", questions: [lagos[0], `${lagos[1]} (Paper reference E2E-${ref}.)`] },
  ];
  const betaPaper = [centres[1]!.questions[0], "[10 marks]", "", centres[1]!.questions[1], "[10 marks]", "", DEMO_LAGOS_Q3, "[5 marks]"].join("\n");

  log("Validation helper: identical wording rejected, similar wording flagged, the real centres pass");
  const identical = validateCentres([centres[1]!, { centre: "Gamma", questions: [`Q1: ${asciiUnits(unnumber(lagos[0]))}`, `${centres[1]!.questions[1]} [10 marks]`] }]);
  assert(identical.some((p) => /identical/.test(p)), "identical wording must be rejected");
  ok(`identical: ${identical.join("; ")}`);
  const similar = validateCentres([centres[1]!, { centre: "Gamma", questions: [lagos[0].replace("0.120", "0.150"), centres[1]!.questions[1]!] }]);
  assert(similar.some((p) => /similar/.test(p)), "one changed number must be flagged as similar");
  ok(`similar: ${similar.join("; ")}`);
  assert(validateCentres(centres).length === 0, `e2e centres should pass: ${validateCentres(centres).join("; ")}`);
  for (const c of centres) ok(`${c.centre}: strength ${estimateStrength(c.questions).level}, wording ok`);

  log("Too-large reward (10,000 XLM from a 10,000 XLM friendbot account): insufficient balance, not 'expired'");
  const huge = parseUnits("10000");
  const pre = await checkIssuerBalance(cfg, token, issuer.publicKey(), huge, "XLM");
  assert(!pre.ok && /^Not enough balance: you have/.test(pre.message ?? ""), "pre-check should refuse");
  ok(`pre-check: ${pre.message}`);
  const salt = randomSalt();
  const variants = await deriveVariants(salt, centres);
  const expiresAt = Math.floor(Date.now() / 1000) + 3600;
  const tooBig = await expectFailure("create_alarm with 10,000 XLM", () =>
    createAlarm(
      cfg,
      { issuer: issuer.publicKey(), token, amount: huge, examLabel: `E2E too big ${ref}`, expiresAt, variants, kdfSalt: salt },
      { source: issuer.publicKey(), sign: keypairSigner(issuer) },
    ),
  );
  assert((tooBig as LeakAlarmError).code === "InsufficientBalance", `expected InsufficientBalance, got ${(tooBig as LeakAlarmError).code}`);
  assert(!/expired/i.test(tooBig.message), "must not say expired");
  ok(`decoded as ${(tooBig as LeakAlarmError).code} from contract ${(tooBig as LeakAlarmError).contract}`);

  log("Create alarm (2 centres, v2 keys)");
  const amount = parseUnits("5");
  const created = await createAlarm(
    cfg,
    { issuer: issuer.publicKey(), token, amount, examLabel: `E2E test ${ref}`, expiresAt, variants, kdfSalt: salt },
    { source: issuer.publicKey(), sign: keypairSigner(issuer), onPhase: (p) => process.stdout.write(`    · ${p}\n`) },
  );
  const id = created.alarmId;
  ok(`alarm ${id} created  ${explorer.tx(created.hash)}`);
  const alarm = await getAlarm(cfg, id);
  assert(alarm.status === "Open", "new alarm should be Open");
  assert(alarm.amount === amount, "amount mismatch");
  assert(bytesToHex(alarm.kdfSalt) === bytesToHex(salt), "salt mismatch");
  assert(alarm.variants.length === 2 && alarm.variants[1]!.centre === "Beta", "variants mismatch");
  ok("on-chain alarm fields match");

  log("Reviewer typing scenarios (local, against every centre)");
  const [b1, b2] = centres[1]!.questions as [string, string];
  const tryMatch = async (label: string, boxes: string[], expectIndex: number | null) => {
    const p = prepareQuestions(boxes);
    assert(!p.error, `${label}: ${p.error}`);
    const m = await findMatchingVariant(alarm.kdfSalt, alarm.variants, p.questions);
    assert((m?.index ?? null) === expectIndex, `${label}: expected ${expectIndex}, got ${m?.index ?? null}`);
    ok(`${label} → ${expectIndex === null ? "no match (nothing submitted)" : `match ${alarm.variants[expectIndex]!.centre}`}${p.note ? ` · ${p.note}` : ""}`);
    return m;
  };
  await tryMatch('typed without "1." / "2."', [unnumber(b1), unnumber(b2)], 1);
  await tryMatch('"cm^3" / "dm^-3" instead of "cm³" / "dm⁻³"', [asciiUnits(b1), asciiUnits(b2)], 1);
  const match = await tryMatch("whole paper pasted into ONE box", [betaPaper, ""], 1);
  await tryMatch("an answer appended to Question 2", [b1, `${b2} Answer: 82.1% and 3.36 dm3.`], null);
  await tryMatch("a changed number (18.40 → 18.60)", [b1.replace("18.40", "18.60"), b2], null);
  await tryMatch("Alpha's paper", [...centres[0]!.questions], 0);
  assert(!!prepareQuestions([b1, ""]).error, "one question must be refused");
  ok("only one question → refused before any key derivation");
  assert(match, "unreachable");

  log("claim_message: local computation == contract simulation");
  const who = claimant.publicKey();
  const msg = await claimMessageOnChain(cfg, id, who);
  assert(equalBytes(msg, claimMessageLocal(cfg.contractId, id, who)), "claim message mismatch");
  ok(`sha256 = ${bytesToHex(msg)}`);

  log("Front-running: signature bound to the claimant cannot pay the attacker");
  const sigForClaimant = match.kp.sign(msg);
  await expectFailure("attacker reusing claimant's signature", () =>
    claim(cfg, { alarmId: id, variantIndex: 1, claimant: attacker.publicKey(), signature: sigForClaimant }, { source: attacker.publicKey(), sign: keypairSigner(attacker) }),
  );
  const sigForAttacker = match.kp.sign(claimMessageLocal(cfg.contractId, id, attacker.publicKey()));
  await expectFailure("signature for a different claimant", () =>
    claim(cfg, { alarmId: id, variantIndex: 1, claimant: who, signature: sigForAttacker }, { source: relayer.publicKey(), sign: keypairSigner(relayer) }),
  );
  await expectFailure("correct signature on the wrong centre index", () =>
    claim(cfg, { alarmId: id, variantIndex: 0, claimant: who, signature: sigForClaimant }, { source: relayer.publicKey(), sign: keypairSigner(relayer) }),
  );

  log("Valid claim, relayed by a third account (claimant pays no fee)");
  const before = await tokenBalance(cfg, token, who);
  const r = await claim(
    cfg,
    { alarmId: id, variantIndex: match.index, claimant: who, signature: sigForClaimant },
    { source: relayer.publicKey(), sign: keypairSigner(relayer) },
  );
  ok(`claimed  ${explorer.tx(r.hash)}`);
  const after = await tokenBalance(cfg, token, who);
  assert(after - before === amount, `claimant balance delta ${after - before} != ${amount}`);
  ok(`claimant balance +${formatUnits(after - before)} XLM (exact)`);

  log("Status and attribution");
  const done = await getAlarm(cfg, id);
  assert(done.status === "Claimed", `status ${done.status}`);
  assert(done.claimant === who, "claimant not recorded");
  assert(done.leakedVariant === 1 && done.variants[1]!.centre === "Beta", "leaked centre not recorded");
  assert(done.claimedAt !== null, "claimed_at missing");
  ok(`Claimed; leaked centre = Beta; claimed_at = ${new Date(done.claimedAt! * 1000).toISOString()}`);
  const e = await expectFailure("second claim", () =>
    claim(cfg, { alarmId: id, variantIndex: 1, claimant: who, signature: sigForClaimant }, { source: relayer.publicKey(), sign: keypairSigner(relayer) }),
  );
  assert((e as LeakAlarmError).code === "NotOpen", `second claim should fail with NotOpen, got ${(e as LeakAlarmError).code}`);

  console.log(`\nE2E PASSED in ${((Date.now() - t0) / 1000).toFixed(1)} s (alarm ${id})`);
}

main().catch((e) => {
  console.error("\nE2E FAILED:", e instanceof Error ? e.message : e);
  process.exit(1);
});
