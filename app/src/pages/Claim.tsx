import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { displayStatus } from "@leak-alarm/client";
import ClaimPanel from "../components/ClaimPanel";
import { Amount, Countdown, ErrorBox, Spinner, StatusChip } from "../components/ui";
import { useAlarm, useAlarms } from "../lib/hooks";

function Picker() {
  const { alarms, error } = useAlarms();
  const [id, setId] = useState("");
  const nav = useNavigate();
  const open = alarms?.filter((a) => displayStatus(a) === "Open") ?? [];
  return (
    <section className="narrow">
      <p className="eyebrow">For whistleblowers</p>
      <h1>I have a leaked paper</h1>
      <p className="lede small">
        Pick the exam the paper belongs to. You'll type the <b>first two questions</b> of the paper here, on your own
        device. If they match one of the centre keys, you can claim the reward. Your text is never uploaded.
      </p>
      <form
        className="card row-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (/^\d+$/.test(id.trim())) nav(`/claim/${id.trim()}`);
        }}
      >
        <label>
          Alarm id
          <input inputMode="numeric" value={id} onChange={(e) => setId(e.target.value)} placeholder="e.g. 3" />
        </label>
        <button className="btn btn-primary">Open</button>
      </form>
      <h2 className="section-title">Open alarms</h2>
      <ErrorBox error={error} />
      {!alarms && !error && <Spinner>Reading alarms…</Spinner>}
      {alarms && open.length === 0 && <div className="card empty">No open alarms right now.</div>}
      <ul className="pick-list">
        {open.map((a) => (
          <li key={a.id.toString()}>
            <Link to={`/claim/${a.id}`} className="pick">
              <span className="mono muted">#{a.id.toString()}</span>
              <span className="pick-label">{a.examLabel}</span>
              <Amount value={a.amount} token={a.token} />
              <span className="small muted">
                {a.variants.length} centres · <Countdown to={a.expiresAt} />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function Claim() {
  const { id } = useParams();
  const { alarm, error, reload } = useAlarm(id);
  const [questions, setQuestions] = useState<string[]>(["", ""]);
  if (!id) return <Picker />;
  if (error) return <ErrorBox error={error} />;
  if (!alarm) return <Spinner>Loading alarm #{id}…</Spinner>;
  return (
    <section className="narrow">
      <p className="eyebrow">
        <Link to="/claim">← Choose another</Link> · Claim alarm #{alarm.id.toString()}
      </p>
      <div className="detail-head">
        <h1>{alarm.examLabel}</h1>
        <StatusChip alarm={alarm} />
      </div>
      <div className="card summary-strip">
        <Amount value={alarm.amount} token={alarm.token} />
        <span>
          Centres: <b>{alarm.variants.map((v) => v.centre).join(" · ")}</b>
        </span>
        {alarm.status === "Open" && (
          <span>
            Expires in <Countdown to={alarm.expiresAt} />
          </span>
        )}
      </div>
      <ClaimPanel alarm={alarm} questions={questions} onQuestionsChange={setQuestions} onClaimed={() => void reload()} />
    </section>
  );
}
