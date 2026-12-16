import { useState, type ReactNode } from "react";
import { displayStatus, explorer, formatUnits, shortAddr, type Alarm, type TxPhase } from "@leak-alarm/client";
import { estimateStrength } from "@leak-alarm/keyderive";
import { tokenLabel } from "../config";
import { countdown } from "../lib/format";
import { useNow } from "../lib/hooks";

export function Siren({ size = 28, active = true }: { size?: number; active?: boolean }) {
  return (
    <svg className={`siren ${active ? "siren-on" : ""}`} width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <g className="siren-rays" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        <path d="M16 2v3M5 7l2 2M27 7l-2 2M2 16h3M27 16h3" />
      </g>
      <path d="M8 24v-7a8 8 0 0 1 16 0v7z" fill="var(--red)" />
      <path d="M12 17a4 4 0 0 1 4-4" stroke="#fff" strokeOpacity=".7" strokeWidth="2" fill="none" strokeLinecap="round" />
      <rect x="5" y="24" width="22" height="4" rx="1" fill="currentColor" />
    </svg>
  );
}

export function StatusChip({ alarm }: { alarm: Alarm }) {
  useNow(5000);
  const s = displayStatus(alarm);
  return <span className={`chip chip-${s.toLowerCase()}`}>{s}</span>;
}

export function Countdown({ to }: { to: number }) {
  const now = useNow(1000);
  return <span className="mono">{countdown(to, now)}</span>;
}

export function Amount({ value, token }: { value: bigint; token: string }) {
  return (
    <span className="amount">
      <span className="mono">{formatUnits(value, 7)}</span> <small>{tokenLabel(token)}</small>
    </span>
  );
}

export function TxLink({ hash, label = "View transaction" }: { hash: string; label?: string }) {
  return (
    <a className="txlink" href={explorer.tx(hash)} target="_blank" rel="noreferrer">
      {label} <span className="mono">{shortAddr(hash, 6)}</span> ↗
    </a>
  );
}

export function AccountLink({ address }: { address: string }) {
  return (
    <a className="mono" href={explorer.account(address)} target="_blank" rel="noreferrer" title={address}>
      {shortAddr(address, 5)}
    </a>
  );
}

const PHASES: { key: TxPhase; label: string }[] = [
  { key: "building", label: "Build" },
  { key: "simulating", label: "Simulate" },
  { key: "signing", label: "Sign" },
  { key: "submitting", label: "Submit" },
  { key: "confirming", label: "Confirm" },
];

export function TxProgress({ phase, hash, title }: { phase: TxPhase | null; hash?: string; title?: string }) {
  if (!phase) return null;
  const idx = phase === "done" ? PHASES.length : PHASES.findIndex((p) => p.key === phase);
  return (
    <div className="txprog" role="status">
      {title && <div className="txprog-title">{title}</div>}
      <ol>
        {PHASES.map((p, i) => (
          <li key={p.key} className={i < idx ? "done" : i === idx ? "active" : ""}>
            <span className="dot" />
            {p.label}
          </li>
        ))}
      </ol>
      {hash && <TxLink hash={hash} />}
    </div>
  );
}

export function Spinner({ children }: { children?: ReactNode }) {
  return (
    <div className="spinner-row" role="status">
      <span className="spinner" />
      <span>{children}</span>
    </div>
  );
}

export function KdfNotice({ what }: { what?: string }) {
  return <Spinner>Deriving key on your device… (argon2id, 64 MB){what ? ` · ${what}` : ""}</Spinner>;
}

export function ErrorBox({ error }: { error: string | null | undefined }) {
  if (!error) return null;
  return (
    <div className="errbox" role="alert">
      <strong>Something went wrong.</strong> {error}
    </div>
  );
}

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? "Copied ✓" : label}
    </button>
  );
}

export function StrengthMeter({ questions }: { questions: string[] }) {
  const s = estimateStrength(questions);
  const pct = Math.min(100, (s.bits / 200) * 100);
  return (
    <div className={`strength strength-${s.level}`}>
      <div className="strength-bar">
        <span style={{ width: `${pct}%` }} />
      </div>
      <div className="strength-meta">
        <strong>{s.level.toUpperCase()}</strong>
        <span className="mono">
          ~{s.bits} bits · {s.words} words · {s.chars} chars
        </span>
      </div>
      {s.reasons.length > 0 && (
        <ul className="strength-reasons">
          {s.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function QuestionFields({
  value,
  onChange,
  idPrefix,
  placeholder = "Paste the full question text…",
  disabled,
}: {
  value: string[];
  onChange: (v: string[]) => void;
  idPrefix: string;
  placeholder?: string;
  disabled?: boolean;
}) {
  return (
    <div className="qfields">
      {value.map((q, i) => (
        <div className="qfield" key={i}>
          <label htmlFor={`${idPrefix}-${i}`}>
            Question {i + 1}
            {value.length > 1 && !disabled && (
              <button
                type="button"
                className="linkbtn"
                onClick={() => onChange(value.filter((_, j) => j !== i))}
                aria-label={`Remove question ${i + 1}`}
              >
                remove
              </button>
            )}
          </label>
          <textarea
            id={`${idPrefix}-${i}`}
            rows={4}
            value={q}
            disabled={disabled}
            placeholder={placeholder}
            onChange={(e) => onChange(value.map((x, j) => (j === i ? e.target.value : x)))}
          />
        </div>
      ))}
      {value.length < 3 && !disabled && (
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange([...value, ""])}>
          + Add question
        </button>
      )}
    </div>
  );
}

export function Explain({ children }: { children: ReactNode }) {
  return <p className="explain">{children}</p>;
}
