/**
 * Self-contained end-to-end test on testnet. Uses only fresh friendbot
 * accounts (never ../.env secrets) and a random, throwaway question.
 *
 *  1. fresh issuer, claimant and relayer accounts (friendbot)
 *  2. create an alarm with 2 centres from a random question (weak-strength override)
 *  3. a wrong question matches no centre locally
 *  4. claim_message: local == on-chain
 *  5. a signature bound to a different claimant is rejected (front-running guard)
 *  6. a valid claim relayed by a third account pays the claimant the exact amount
 *  7. status Claimed + leaked centre recorded; a second claim fails with NotOpen
 */
import { randomBytes } from "node:crypto";
import {
  Keypair,
  LeakAlarmError,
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
import { bytesToHex, equalBytes, estimateStrength, randomSalt } from "@leak-alarm/keyderive";
import { assert, deriveVariants, findMatchingVariant, loadConfig, TESTNET } from "./lib.ts";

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

  log("Create alarm with a random throwaway question per centre (low-entropy override)");
  const nonce = randomBytes(6).toString("hex");
  const centres = [
    { centre: "Alpha", questions: [`E2E ${nonce}: what is the molar mass of water?`] },
    { centre: "Beta", questions: [`E2E ${nonce}: what is the molar mass of H2O?`] },
  ];
  for (const c of centres) {
    const s = estimateStrength(c.questions);
    assert(s.level === "weak", "expected weak strength for the short e2e question");
    ok(`${c.centre}: strength ${s.level} (override in effect for the test)`);
  }
  const salt = randomSalt();
  const variants = await deriveVariants(salt, centres);
  const amount = parseUnits("5");
  const expiresAt = Math.floor(Date.now() / 1000) + 3600;
  const created = await createAlarm(
    cfg,
    { issuer: issuer.publicKey(), token, amount, examLabel: `E2E test ${nonce}`, expiresAt, variants, kdfSalt: salt },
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

  log("Wrong question → no local match (nothing submitted)");
  const wrong = await findMatchingVariant(alarm.kdfSalt, alarm.variants, [`E2E ${nonce}: what is the molar mass of ethanol?`]);
  assert(wrong === null, "wrong question must not match");
  ok("no centre matched");

  log("Leaked Beta wording (with different case/punctuation) matches centre Beta");
  const match = await findMatchingVariant(alarm.kdfSalt, alarm.variants, [`  e2e ${nonce.toUpperCase()} — What is the molar mass of H2O ??`]);
  assert(match && match.index === 1, "should match Beta (index 1)");
  ok(`matched variant ${match.index} (${alarm.variants[match.index]!.centre})`);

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
  assert((e as LeakAlarmError).code === "NotOpen", "second claim should fail with NotOpen");

  console.log(`\nE2E PASSED in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

main().catch((e) => {
  console.error("\nE2E FAILED:", e instanceof Error ? e.message : e);
  process.exit(1);
});
