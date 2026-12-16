import { useState } from "react";
import { displayStatus, friendbotFund, isValidAccount, server, shortAddr, type Alarm, type TxPhase } from "@leak-alarm/client";
import { CONFIG, tokenLabel } from "../config";
import { findMatchingCentre } from "../lib/kdf";
import { performClaim, type ClaimOutcome, type ClaimStep } from "../lib/claimFlow";
import { connectFreighter, fundedBurnerKeypair, keypairToSigner, type Signer } from "../lib/wallet";
import { formatUnits } from "@leak-alarm/client";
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

export default function ClaimPanel({ alarm, questions, onQuestionsChange, demo, onClaimed }: ClaimPanelProps) {
  const [matching, setMatching] = useState<number | null>(null);
  const [match, setMatch] = useState<number | null | undefined>(undefined);
  const [payout, setPayout] = useState<Payout>("burner");
  const [pasted, setPasted] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [step, setStep] = useState<ClaimStep | null>(null);
  const [phase, setPhase] = useState<TxPhase | null>(null);
  const [hash, setHash] = useState<string>();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<(ClaimOutcome & { claimant: string; relayed: boolean }) | null>(null);
  const [secret, setSecret] = useState<string | null>(null);

  const status = displayStatus(alarm);
  const filled = questions.filter((q) => q.trim()).length > 0;

  async function check() {
    setError(null);
    setMatch(undefined);
    try {
      const idx = await findMatchingCentre(questions, alarm.kdfSalt, alarm.variants, (i) => setMatching(i));
      setMatch(idx);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setMatching(null);
    }
  }

  async function doClaim() {
    if (match == null) return;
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
        setBusy("Creating a fresh testnet account and funding it via friendbot…");
        const kp = await fundedBurnerKeypair();
        setSecret(kp.secret());
        submitter = keypairToSigner(kp, "demo", "Fresh account");
        claimant = kp.publicKey();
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
        variantIndex: match,
        questions,
        claimant,
        submitter,
        onStep: setStep,
        onPhase: (p, h) => {
          setPhase(p);
          if (h) setHash(h);
        },
      });
      setDone({ ...out, claimant, relayed });
      onClaimed?.({ ...out, claimant, centre: alarm.variants[match]!.centre });
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
      setStep(null);
      setPhase(null);
    }
  }

  if (done && match != null) {
    const centre = alarm.variants[match]!.centre;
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
        {secret && (
          <div className="secret-box">
            <p className="warn">
              <b>Demo only. Save this secret key now.</b> It controls the account that received the reward. It is shown
              this once and isn't stored anywhere.
            </p>
            <code className="mono secret">{secret}</code>
            <div className="actions">
              <CopyButton text={secret} label="Copy secret" />
              <button className="btn btn-ghost btn-sm" onClick={() => setSecret(null)}>
                I saved it, hide
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  const working = matching !== null || busy !== null || step !== null;

  return (
    <div className="claim-panel">
      {status !== "Open" && (
        <div className="errbox">This alarm is {status.toLowerCase()} and can no longer be claimed.</div>
      )}
      <div className="card">
        <h3 className="card-title">Type the questions exactly as they appear on the leaked paper</h3>
        <p className="muted small">
          Case, spacing, punctuation and quote style don't matter. <b>The order does</b>: question 1 first. The text is
          checked on this device and is never sent anywhere.
        </p>
        <QuestionFields
          idPrefix="claim"
          value={questions}
          onChange={(q) => {
            onQuestionsChange(q);
            setMatch(undefined);
          }}
          disabled={working}
        />
        <div className="actions">
          <button className="btn btn-primary" disabled={!filled || working || status !== "Open"} onClick={() => void check()}>
            Check against {alarm.variants.length} centres
          </button>
        </div>
        {matching !== null && (
          <>
            <KdfNotice what={`centre ${matching + 1}/${alarm.variants.length}: ${alarm.variants[matching]!.centre}`} />
            <ul className="derive-list">
              {alarm.variants.map((v, i) => (
                <li key={i} className={i < matching ? "done no" : i === matching ? "active" : ""}>
                  {v.centre}
                  <span className="small muted">{i < matching ? "no match" : i === matching ? "deriving…" : "waiting"}</span>
                </li>
              ))}
            </ul>
          </>
        )}
        {match === null && (
          <div className="nomatch">
            <b>No match. Check the wording and order.</b> The text didn't produce any centre's key. Make sure every word
            and number is copied exactly, nothing is missing, and the questions are in the paper's order. Nothing was
            submitted.
          </div>
        )}
      </div>

      {match != null && (
        <div className="card match-card">
          <div className="match-head">
            <span className="chip chip-claimed">MATCH</span> This is the <b>{alarm.variants[match]!.centre}</b> centre's
            paper.
          </div>
          <h3 className="card-title">Where should the reward go?</h3>
          {!demo && (
            <label className="radio">
              <input type="radio" checked={payout === "freighter"} onChange={() => setPayout("freighter")} disabled={working} />
              <span>
                <b>My Freighter wallet</b>. Freighter signs and pays the fee.
              </span>
            </label>
          )}
          {!demo && (
            <label className="radio">
              <input type="radio" checked={payout === "paste"} onChange={() => setPayout("paste")} disabled={working} />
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
            <input type="radio" checked={payout === "burner"} onChange={() => setPayout("burner")} disabled={working} />
            <span>
              <b>I have no wallet</b>. Create a fresh testnet account in this browser (friendbot-funded). You'll see its
              secret key once. <span className="chip chip-expired">demo only</span>
            </span>
          </label>
          <div className="actions">
            <button className="btn btn-primary btn-lg" disabled={working || (payout === "paste" && !pasted.trim())} onClick={() => void doClaim()}>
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
