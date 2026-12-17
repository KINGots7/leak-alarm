import { useState } from "react";
import { Keypair } from "@stellar/stellar-sdk";
import { displayStatus, formatUnits, friendbotFund, isValidAccount, server, shortAddr, type Alarm, type TxPhase } from "@leak-alarm/client";
import type { ClaimAttempt, NormalizationVersion } from "@leak-alarm/keyderive";
import { CONFIG, tokenLabel } from "../config";
import { findMatchingCentre } from "../lib/kdf";
import { performClaim, type ClaimOutcome, type ClaimStep } from "../lib/claimFlow";
import { connectFreighter, fundKeypair, fundedBurnerKeypair, keypairToSigner, type Signer } from "../lib/wallet";
import { AccountLink, CopyButton, ErrorBox, KdfNotice, QuestionFields, Spinner, TxLink, TxProgress } from "./ui";

type Payout = "freighter" | "paste" | "burner";

export interface ClaimPanelProps {
  alarm: Alarm;
  questions: string[];
  onQuestionsChange: (q: string[]) => void;
  /** Demo: only the "no wallet" payout, preselected. */
  demo?: boolean;
  onClaimed?: (o: ClaimOutcome & { claimant: string; centre: string }) => void;
}

const STEP_LABEL: Record<ClaimStep, string> = {
  message: "Fetching claim_message from the contract and checking it against the local computation…",
  sign: "Re-deriving the centre key and signing the message bound to your address…",
  submit: "Submitting claim()…",
};

interface Match {
  index: number;
  version: NormalizationVersion;
  questions: string[];
}

interface Progress {
  attempt: ClaimAttempt;
  attemptIndex: number;
  variant: number;
}

export default function ClaimPanel({ alarm, questions, onQuestionsChange, demo, onClaimed }: ClaimPanelProps) {
  const [progress, setProgress] = useState<Progress | null>(null);
  const [match, setMatch] = useState<Match | null | undefined>(undefined);
  const [ambiguous, setAmbiguous] = useState<string[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [inputError, setInputError] = useState<string | null>(null);
  const [payout, setPayout] = useState<Payout>("burner");
  const [pasted, setPasted] = useState("");
  const [burner, setBurner] = useState<Keypair | null>(null);
  const [savedSecret, setSavedSecret] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [step, setStep] = useState<ClaimStep | null>(null);
  const [phase, setPhase] = useState<TxPhase | null>(null);
  const [hash, setHash] = useState<string>();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<(ClaimOutcome & { claimant: string; relayed: boolean }) | null>(null);

  const status = displayStatus(alarm);
  const filled = questions.some((q) => q.trim());

  function reset() {
    setMatch(undefined);
    setAmbiguous(null);
    setNote(null);
    setInputError(null);
  }

  async function check() {
    setError(null);
    reset();
    try {
      const r = await findMatchingCentre(questions, alarm.kdfSalt, alarm.variants, (attempt, attemptIndex, variant) =>
        setProgress({ attempt, attemptIndex, variant }),
      );
      if (r.prepared.error && r.attempts.length === 0) {
        setInputError(r.prepared.error);
        return;
      }
      const o = r.outcome;
      if (o.status === "match") {
        setMatch({ index: o.index, version: o.attempt.version, questions: o.attempt.questions });
        const notes = [o.attempt.version === 2 ? r.prepared.note : null, o.attempt.version === 1 ? "Matched with legacy (v1) normalization." : null];
        setNote(notes.filter(Boolean).join(" ") || null);
        if (payout === "burner" && !burner) setBurner(Keypair.random());
      } else if (o.status === "ambiguous") {
        setAmbiguous(o.indices.map((i) => alarm.variants[i]!.centre));
        setMatch(undefined);
      } else {
        setMatch(null);
        if (r.prepared.error) setInputError(r.prepared.error);
        else if (r.prepared.note) setNote(r.prepared.note);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setProgress(null);
    }
  }

  function choosePayout(p: Payout) {
    setPayout(p);
    if (p === "burner" && !burner) setBurner(Keypair.random());
  }

  async function doClaim() {
    if (!match) return;
    setError(null);
    setHash(undefined);
    setPhase(null);
    try {
      let claimant: string;
      let submitter: Signer;
      let relayed = false;
      if (payout === "freighter") {
        setBusy("Connecting Freighter…");
        submitter = await connectFreighter();
        claimant = submitter.address;
      } else if (payout === "burner") {
        if (!burner || !savedSecret) throw new Error("Save the new account's secret key first.");
        setBusy("Activating your new testnet account via friendbot…");
        await fundKeypair(burner);
        submitter = keypairToSigner(burner, "demo", "Fresh account");
        claimant = burner.publicKey();
      } else {
        claimant = pasted.trim();
        if (!isValidAccount(claimant)) throw new Error("That is not a valid G… address.");
        setBusy("Checking the payout account exists on testnet…");
        try {
          await server(CONFIG).getAccount(claimant);
        } catch {
          setBusy("Payout account not on testnet yet; activating it via friendbot…");
          await friendbotFund(claimant, CONFIG.friendbotUrl);
        }
        setBusy("Creating a throwaway relay account to pay the fee…");
        const relay = await fundedBurnerKeypair();
        submitter = keypairToSigner(relay, "relay", "Relay");
        relayed = true;
      }
      setBusy(null);
      const out = await performClaim({
        alarm,
        variantIndex: match.index,
        version: match.version,
        questions: match.questions,
        claimant,
        submitter,
        onStep: setStep,
        onPhase: (p, h) => {
          setPhase(p);
          if (h) setHash(h);
        },
      });
      setDone({ ...out, claimant, relayed });
      onClaimed?.({ ...out, claimant, centre: alarm.variants[match.index]!.centre });
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
      setStep(null);
      setPhase(null);
    }
  }

  if (done && match) {
    const centre = alarm.variants[match.index]!.centre;
    return (
      <div className="card success big-success">
        <div className="success-siren">🚨</div>
        <h2>
          Reward paid to <span className="mono">{shortAddr(done.claimant, 5)}</span>
        </h2>
        <p className="leak-line">
          <span className="red strong">{centre} centre leaked.</span>
        </p>
        <p>
          Balance change: <b className="mono">+{formatUnits(done.delta)}</b> {tokenLabel(alarm.token)}
          {done.relayed ? " (fee paid by the relay)" : " (net of the network fee)"}
        </p>
        <TxLink hash={done.hash} />
        <p className="small muted">
          Payout account: <AccountLink address={done.claimant} />
        </p>
        {payout === "burner" && (
          <p className="warn small">
            The reward sits in the new account whose secret key you saved. Keep that key safe: this page will not show it again.
          </p>
        )}
      </div>
    );
  }

  const working = progress !== null || busy !== null || step !== null;
  const claimDisabled =
    working || (payout === "paste" && !pasted.trim()) || (payout === "burner" && (!burner || !savedSecret));

  return (
    <div className="claim-panel">
      {status !== "Open" && (
        <div className="errbox">This alarm is {status.toLowerCase()} and can no longer be claimed.</div>
      )}
      <div className="card">
        <h3 className="card-title">Type the first two questions of the paper, word for word</h3>
        <p className="muted small">
          Question numbers (1., Q2:), spaces, punctuation, symbols like ³ and mark tags like [10 marks] don't matter;{" "}
          <b>every word and number in the question does</b>, and Question 1 comes first. You can also paste the whole
          paper into the first box: the header is skipped, it is split and the first two questions are used. The text is checked on this
          device and is never sent anywhere.
        </p>
        <QuestionFields
          idPrefix="claim"
          value={questions}
          onChange={(q) => {
            onQuestionsChange(q);
            reset();
          }}
          disabled={working}
        />
        <div className="actions">
          <button className="btn btn-primary" disabled={!filled || working || status !== "Open"} onClick={() => void check()}>
            Check against {alarm.variants.length} centres
          </button>
        </div>
        {progress !== null && (
          <>
            <KdfNotice
              what={`${progress.attempt.version === 1 ? "legacy v1 check" : "checking"} · centre ${progress.variant + 1}/${alarm.variants.length}: ${alarm.variants[progress.variant]!.centre}`}
            />
            <ul className="derive-list">
              {alarm.variants.map((v, i) => (
                <li key={i} className={i < progress.variant ? "done" : i === progress.variant ? "active" : ""}>
                  {v.centre}
                  <span className="small muted">{i < progress.variant ? "derived" : i === progress.variant ? "deriving…" : "waiting"}</span>
                </li>
              ))}
            </ul>
          </>
        )}
        {inputError && <div className="nomatch">{inputError}</div>}
        {note && <p className="small muted">ℹ {note}</p>}
        {ambiguous && (
          <div className="errbox">
            <b>The text matched more than one centre ({ambiguous.join(", ")}).</b> I can't tell which centre leaked, so
            nothing will be claimed. Please report this to the issuer.
          </div>
        )}
        {match === null && !inputError && (
          <div className="nomatch">
            <b>No match.</b> The text didn't produce any centre's key. Check that you typed the <b>first two</b>{" "}
            questions, in order, and that every word and number is copied exactly with nothing missing or added (no
            answers). If you pasted the whole paper, put only Question 1 in the first box and only Question 2 in the
            second, without headings or instructions. Nothing was submitted.
          </div>
        )}
      </div>

      {match && (
        <div className="card match-card">
          <div className="match-head">
            <span className="chip chip-claimed">MATCH</span> This is the <b>{alarm.variants[match.index]!.centre}</b>{" "}
            centre's paper.
          </div>
          <h3 className="card-title">Where should the reward go?</h3>
          <p className="warn small">
            ⚠ The payout address and this claim are <b>public on-chain forever</b>. Anyone can see which address received
            the reward and trace where the money goes next. For privacy, use a fresh address that isn't linked to you.
          </p>
          {!demo && (
            <label className="radio">
              <input type="radio" checked={payout === "freighter"} onChange={() => choosePayout("freighter")} disabled={working} />
              <span>
                <b>My Freighter wallet</b>. Freighter signs and pays the fee.
              </span>
            </label>
          )}
          {!demo && (
            <label className="radio">
              <input type="radio" checked={payout === "paste"} onChange={() => choosePayout("paste")} disabled={working} />
              <span>
                <b>Paste an address</b>
                {payout === "paste" && (
                  <input className="mono" value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder="G…" disabled={working} />
                )}
                <small className="muted block">
                  Relay: this page makes a throwaway testnet account (friendbot) that only pays the fee. The signature is
                  bound to your address, so the contract can only pay <i>you</i>. The relay can't redirect the reward.
                </small>
              </span>
            </label>
          )}
          <label className="radio">
            <input type="radio" checked={payout === "burner"} onChange={() => choosePayout("burner")} disabled={working} />
            <span>
              <b>I have no wallet</b>. Create a fresh testnet account in this browser (friendbot-funded).{" "}
              <span className="chip chip-expired">demo only</span>
            </span>
          </label>
          {payout === "burner" && burner && (
            <div className="secret-box">
              <p className="warn">
                <b>Save this secret key before claiming.</b> It is the only way to control the account that receives the
                reward. It is shown here once, isn't stored anywhere, and can't be recovered.
              </p>
              <p className="small muted">
                Payout address: <span className="mono">{burner.publicKey()}</span>
              </p>
              <code className="mono secret">{burner.secret()}</code>
              <div className="actions">
                <CopyButton text={burner.secret()} label="Copy secret key" />
              </div>
              <label className="checkbox warn">
                <input type="checkbox" checked={savedSecret} onChange={(e) => setSavedSecret(e.target.checked)} disabled={working} />
                <span>I saved this secret key</span>
              </label>
            </div>
          )}
          <div className="actions">
            <button className="btn btn-primary btn-lg" disabled={claimDisabled} onClick={() => void doClaim()}>
              Claim {formatUnits(alarm.amount)} {tokenLabel(alarm.token)}
            </button>
          </div>
          {busy && <Spinner>{busy}</Spinner>}
          {step && step !== "submit" && (step === "sign" ? <KdfNotice what="signing" /> : <Spinner>{STEP_LABEL[step]}</Spinner>)}
          <TxProgress phase={phase} hash={hash} title="claim()" />
        </div>
      )}
      <ErrorBox error={error} />
    </div>
  );
}
