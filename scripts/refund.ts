/**
 * Refunds an expired, unclaimed alarm to its issuer, signing with ISSUER_SECRET
 * from ../.env (never printed).
 *
 *   npm run refund -- <alarmId>
 *
 * Refuses (exit 1) if the configured key is not the alarm's issuer, the alarm is
 * not Open, or it has not expired yet (the contract only refunds at/after expiry).
 */
import { Keypair, explorer, formatUnits, getAlarm, keypairSigner, refund, tokenBalance } from "@leak-alarm/client";
import { alarmIdArg, assert, loadConfig } from "./lib.ts";

async function main() {
  const cfg = loadConfig();
  const secret = process.env.ISSUER_SECRET;
  if (!secret) throw new Error("ISSUER_SECRET missing in ../.env");
  const issuer = Keypair.fromSecret(secret);
  const alarmId = alarmIdArg();
  const alarm = await getAlarm(cfg, alarmId);
  console.log(`Alarm ${alarmId}: ${alarm.examLabel} [${alarm.status}] · ${formatUnits(alarm.amount)} locked`);
  assert(alarm.issuer === issuer.publicKey(), `ISSUER_SECRET is not this alarm's issuer (${alarm.issuer})`);
  assert(alarm.status === "Open", `alarm is ${alarm.status}; nothing to refund`);
  const now = Math.floor(Date.now() / 1000);
  if (now < alarm.expiresAt) {
    const h = ((alarm.expiresAt - now) / 3600).toFixed(1);
    throw new Error(`not expired yet: expires ${new Date(alarm.expiresAt * 1000).toISOString()} (in ${h} h)`);
  }
  const before = await tokenBalance(cfg, alarm.token, issuer.publicKey());
  const r = await refund(cfg, alarmId, { source: issuer.publicKey(), sign: keypairSigner(issuer) });
  console.log(`Refund tx ${r.hash}\n  ${explorer.tx(r.hash)}`);
  const after = await getAlarm(cfg, alarmId);
  assert(after.status === "Refunded", `status is ${after.status}`);
  const delta = (await tokenBalance(cfg, alarm.token, issuer.publicKey())) - before;
  console.log(`OK: Refunded; issuer balance +${formatUnits(delta)} (net of fee)`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
