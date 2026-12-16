import { Link } from "react-router-dom";
import { displayStatus, shortAddr, type Alarm } from "@leak-alarm/client";
import { Amount, Countdown, ErrorBox, Spinner, StatusChip } from "../components/ui";
import { dateTime } from "../lib/format";
import { useAlarms } from "../lib/hooks";

export function AlarmCard({ a }: { a: Alarm }) {
  const s = displayStatus(a);
  const leaked = a.leakedVariant != null ? a.variants[a.leakedVariant]?.centre : null;
  return (
    <Link to={`/alarm/${a.id}`} className={`alarm-card status-${s.toLowerCase()}`}>
      <div className="alarm-card-top">
        <span className="mono muted">#{a.id.toString()}</span>
        <StatusChip alarm={a} />
      </div>
      <h3>{a.examLabel}</h3>
      <div className="alarm-reward">
        <Amount value={a.amount} token={a.token} />
      </div>
      <dl className="kv">
        <div>
          <dt>Centres</dt>
          <dd>{a.variants.length}</dd>
        </div>
        {a.status === "Open" ? (
          <div>
            <dt>{s === "Expired" ? "Expired" : "Expires in"}</dt>
            <dd>{s === "Expired" ? dateTime(a.expiresAt) : <Countdown to={a.expiresAt} />}</dd>
          </div>
        ) : null}
        {leaked && (
          <>
            <div>
              <dt>Leaked from</dt>
              <dd className="red strong">{leaked}</dd>
            </div>
            <div>
              <dt>Claimant</dt>
              <dd className="mono">{shortAddr(a.claimant)}</dd>
            </div>
            <div>
              <dt>Claimed</dt>
              <dd>{a.claimedAt ? dateTime(a.claimedAt) : "—"}</dd>
            </div>
          </>
        )}
      </dl>
    </Link>
  );
}

export default function Board() {
  const { alarms, error, loading, reload } = useAlarms();
  return (
    <section>
      <div className="page-head">
        <div>
          <p className="eyebrow">Read straight from the contract · no wallet needed</p>
          <h1>Public board</h1>
        </div>
        <button className="btn btn-ghost btn-sm" onClick={() => void reload()} disabled={loading}>
          {loading ? "Refreshing…" : "↻ Refresh"}
        </button>
      </div>
      <ErrorBox error={error} />
      {!alarms && !error && <Spinner>Reading alarms from Soroban…</Spinner>}
      {alarms && alarms.length === 0 && (
        <div className="card empty">
          No alarms yet. <Link to="/create">Create one</Link> or <Link to="/demo">run the demo</Link>.
        </div>
      )}
      <div className="alarm-grid">{alarms?.map((a) => <AlarmCard key={a.id.toString()} a={a} />)}</div>
    </section>
  );
}
