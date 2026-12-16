/**
 * Claims seeded v2 alarm A as if the Lagos paper leaked: the whole leaked paper
 * text (numbering, mark tags, all three questions) is pasted "into one box",
 * split, and its first two questions are matched against EVERY centre (v2).
 * A fresh friendbot-funded claimant (secret never printed) signs claim_message
 * and submits claim(). Verifies status == Claimed and leaked centre == Lagos,
 * then records the result under v2.demoClaim in scripts/seed-output.json.
 */
import { Keypair, claim, claimMessageLocal, claimMessageOnChain, explorer, formatUnits, friendbotFund, getAlarm, keypairSigner, tokenBalance } from "@leak-alarm/client";
import { equalBytes, prepareQuestions } from "@leak-alarm/keyderive";
import { DEMO_LEAKED_CENTRE, demoPaperText } from "../app/src/demo/demoData.ts";
import { assert, findMatchingVariant, loadConfig, readOutput, writeOutput } from "./lib.ts";

async function main() {
  const cfg = loadConfig();
  const out = readOutput();
  const a = (out.v2?.alarms ?? []).find((x: any) => x.key === "A");
  if (!a) throw new Error("No v2 alarm A in scripts/seed-output.json; run `npm run seed` first.");
  const alarmId = BigInt(a.alarmId);
  const alarm = await getAlarm(cfg, alarmId);
  console.log(`Alarm ${alarmId}: ${alarm.examLabel} [${alarm.status}]`);
  assert(alarm.status === "Open", "alarm A is not open");

  const prepared = prepareQuestions([demoPaperText()]);
  assert(!prepared.error, prepared.error ?? "");
  console.log(`Pasted paper split into ${prepared.found} questions; using the first two. ${prepared.note ?? ""}`);
  const leaked = prepared.questions;
  console.log(`Trying the leaked ${DEMO_LEAKED_CENTRE} paper against all ${alarm.variants.length} centres (v2)…`);
  const match = await findMatchingVariant(alarm.kdfSalt, alarm.variants, leaked);
  assert(match, "leaked text matched no centre");
  console.log(`  match: variant ${match.index} (${alarm.variants[match.index]!.centre})`);

  const claimant = Keypair.random();
  const who = claimant.publicKey();
  console.log(`Fresh claimant ${who} (funding via friendbot)`);
  await friendbotFund(who);
  const before = await tokenBalance(cfg, alarm.token, who);

  const msg = await claimMessageOnChain(cfg, alarmId, who);
  assert(equalBytes(msg, claimMessageLocal(cfg.contractId, alarmId, who)), "claim message mismatch (local vs on-chain)");
  const r = await claim(
    cfg,
    { alarmId, variantIndex: match.index, claimant: who, signature: match.kp.sign(msg) },
    { source: who, sign: keypairSigner(claimant) },
  );
  console.log(`Claim tx ${r.hash}\n  ${explorer.tx(r.hash)}`);

  const after = await getAlarm(cfg, alarmId);
  const centre = after.leakedVariant == null ? null : after.variants[after.leakedVariant]!.centre;
  assert(after.status === "Claimed", `status is ${after.status}`);
  assert(after.claimant === who, "claimant mismatch");
  assert(centre === DEMO_LEAKED_CENTRE, `leaked centre is ${centre}`);
  const delta = (await tokenBalance(cfg, alarm.token, who)) - before;
  console.log(`OK: status Claimed, leaked centre ${centre}, claimant balance +${formatUnits(delta)} (net of fee)`);

  out.v2.demoClaim = { alarmId: alarmId.toString(), claimant: who, variantIndex: match.index, centre, claimTx: r.hash, claimedAt: after.claimedAt };
  writeOutput(out);
  console.log("Recorded v2.demoClaim in scripts/seed-output.json");
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
