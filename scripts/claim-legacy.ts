/**
 * Claims a LEGACY (v1-normalisation) alarm with the Lagos demo paper, typed
 * exactly as in app/src/demo/demoData.ts: with the "1." / "2." numbers, as two
 * boxes, combined the v1 way (" | "). Use it for demo alarms created before
 * the v2 update.
 *
 *   npm run claim-legacy -- <alarmId>
 *   npm run claim-legacy -- <alarmId> --dry-run   (only checks the match; no transaction)
 *
 * Does nothing (exit 0) if the alarm is not Open, has expired, or no variant
 * matches. The claimant is a fresh friendbot account; its secret is never printed.
 * Needs no ../.env secrets.
 */
import { Keypair, claim, claimMessageLocal, claimMessageOnChain, displayStatus, explorer, formatUnits, friendbotFund, getAlarm, keypairSigner, tokenBalance } from "@leak-alarm/client";
import { equalBytes } from "@leak-alarm/keyderive";
import { DEMO_LEAKED_CENTRE, demoCentre } from "../app/src/demo/demoData.ts";
import { alarmIdArg, assert, findMatchingVariant, loadConfig, migrateOutput, readOutput, writeOutput } from "./lib.ts";

async function main() {
  const cfg = loadConfig();
  const alarmId = alarmIdArg();
  const alarm = await getAlarm(cfg, alarmId);
  const status = displayStatus(alarm);
  console.log(`Alarm ${alarmId}: ${alarm.examLabel} [${status}] · ${alarm.variants.map((v) => v.centre).join(", ")}`);
  if (status !== "Open") {
    console.log(`Not open (${status}); nothing to do.`);
    return;
  }

  const lagos = [...demoCentre(DEMO_LEAKED_CENTRE).questions];
  console.log(`Trying the ${DEMO_LEAKED_CENTRE} demo paper with v1 normalisation against all ${alarm.variants.length} centres…`);
  const match = await findMatchingVariant(alarm.kdfSalt, alarm.variants, lagos, [{ version: 1, questions: lagos }]);
  if (!match) {
    console.log("No variant matches the v1 Lagos demo wording; nothing to do.");
    return;
  }
  console.log(`  match: variant ${match.index} (${alarm.variants[match.index]!.centre}), v${match.version}`);
  if (process.argv.includes("--dry-run")) {
    console.log("Dry run: not claiming.");
    return;
  }

  const claimant = Keypair.random();
  const who = claimant.publicKey();
  console.log(`Fresh claimant ${who} (funding via friendbot; secret not printed)`);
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
  const delta = (await tokenBalance(cfg, alarm.token, who)) - before;
  console.log(`OK: status Claimed, leaked centre ${centre}, claimant balance +${formatUnits(delta)} (net of fee)`);

  const out = migrateOutput(readOutput());
  out.legacy = out.legacy ?? {};
  out.legacy.legacyClaims = [
    ...(out.legacy.legacyClaims ?? []),
    { alarmId: alarmId.toString(), label: alarm.examLabel, claimant: who, variantIndex: match.index, centre, claimTx: r.hash, claimedAt: after.claimedAt, normalization: "v1" },
  ];
  writeOutput(out);
  console.log("Recorded under legacy.legacyClaims in scripts/seed-output.json");
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
