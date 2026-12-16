import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { displayStatus, explorer, refund, shortAddr, type TxPhase } from "@leak-alarm/client";
import { bytesToHex } from "@leak-alarm/keyderive";
import { CONFIG } from "../config";
import { AccountLink, Amount, Countdown, ErrorBox, Spinner, StatusChip, TxLink, TxProgress } from "../components/ui";
import { dateTime } from "../lib/format";
import { useAlarm } from "../lib/hooks";
import { demoIssuerFor } from "../lib/demoIssuers";
import { connectFreighter, keypairToSigner, type Signer } from "../lib/wallet";

export default function AlarmDetail() {
  const { id } = useParams();
  const { alarm, error, reload } = useAlarm(id);
  const [phase, setPhase] = useState<TxPhase | null>(null);
  const [hash, setHash] = useState<string>();
  const [rErr, setRErr] = useState<string | null>(null);

  if (error) return <ErrorBox error={error} />;
  if (!alarm) return <Spinner>Loading alarm #{id}…</Spinner>;

  const s = displayStatus(alarm);
  const leaked = alarm.leakedVariant != null ? alarm.variants[alarm.leakedVariant]?.centre : null;
  const demoKp = demoIssuerFor(alarm.issuer);

  async function doRefund(getSigner: () => Promise<Signer>) {
    setRErr(null);
    setHash(undefined);
    try {
      const signer = await getSigner();
      if (signer.address !== alarm!.issuer) throw new Error(`Connected account ${shortAddr(signer.address)} is not the issuer.`);
      const r = await refund(CONFIG, alarm!.id, {
        source: signer.address,
        sign: signer.sign,
        onPhase: (p, h) => {
          setPhase(p);
          if (h) setHash(h);
        },
      });
      setHash(r.hash);
      await reload();
    } catch (e) {
      setRErr((e as Error).message);
      setPhase(null);
    }
  }

  return (
    <section>
      <p className="eyebrow">
        <Link to="/board">← Board</Link> · Alarm #{alarm.id.toString()}
      </p>
      <div className="detail-head">
        <h1>{alarm.examLabel}</h1>
        <StatusChip alarm={alarm} />
      </div>

      {leaked && (
        <div className="leak-banner">
          <span className="leak-icon">🚨</span>
          <div>
            <strong>{leaked} centre leaked.</strong> Reward paid to <AccountLink address={alarm.claimant!} />
            {alarm.claimedAt ? ` on ${dateTime(alarm.claimedAt)}` : ""}.
          </div>
        </div>
      )}

      <div className="detail-grid">
        <div className="card">
          <dl className="kv kv-wide">
            <div>
              <dt>Reward</dt>
              <dd>
                <Amount value={alarm.amount} token={alarm.token} />
              </dd>
            </div>
            <div>
              <dt>Expires</dt>
              <dd>
                {dateTime(alarm.expiresAt)}
                {s === "Open" && (
                  <>
                    {" "}
                    · <Countdown to={alarm.expiresAt} />
                  </>
                )}
              </dd>
            </div>
            <div>
              <dt>Issuer</dt>
              <dd>
                <AccountLink address={alarm.issuer} />
              </dd>
            </div>
            <div>
              <dt>Created</dt>
              <dd>{dateTime(alarm.createdAt)}</dd>
            </div>
            <div>
              <dt>KDF salt</dt>
              <dd className="mono small">{bytesToHex(alarm.kdfSalt)}</dd>
            </div>
            <div>
              <dt>Contract</dt>
              <dd>
                <a href={explorer.contract(CONFIG.contractId)} target="_blank" rel="noreferrer" className="mono">
                  {shortAddr(CONFIG.contractId, 5)} ↗
                </a>
              </dd>
            </div>
          </dl>
          <div className="actions">
            {s === "Open" && (
              <Link className="btn btn-primary" to={`/claim/${alarm.id}`}>
                Claim this
              </Link>
            )}
            {s === "Expired" && (
              <>
                <button className="btn" onClick={() => void doRefund(connectFreighter)}>
                  Refund (issuer, Freighter)
                </button>
                {demoKp && (
                  <button className="btn btn-ghost" onClick={() => void doRefund(async () => keypairToSigner(demoKp, "demo", "Demo issuer"))}>
                    Refund with demo issuer
                  </button>
                )}
              </>
            )}
          </div>
          {s === "Open" && (
            <p className="muted small">Only the issuer can refund, and only after the alarm expires.</p>
          )}
          <TxProgress phase={phase} hash={hash} title="Refund" />
          {phase === "done" && hash && <TxLink hash={hash} label="Refunded" />}
          <ErrorBox error={rErr} />
        </div>

        <div className="card">
          <h3 className="card-title">Centres ({alarm.variants.length})</h3>
          <ul className="centre-list">
            {alarm.variants.map((v, i) => (
              <li key={i} className={alarm.leakedVariant === i ? "leaked" : ""}>
                <span className="centre-name">
                  <span className="mono muted">{i}</span> {v.centre}
                </span>
                <span className="mono small muted" title={bytesToHex(v.pubkey)}>
                  {bytesToHex(v.pubkey).slice(0, 12)}…
                </span>
                {alarm.leakedVariant === i && <span className="chip chip-claimed">LEAKED</span>}
              </li>
            ))}
          </ul>
          <p className="muted small">Each centre's public key was derived from its own wording. The wording itself is not on-chain.</p>
        </div>
      </div>
    </section>
  );
}
