import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { checkIssuerBalance, createAlarm, parseUnits, type TxPhase, type Variant } from "@leak-alarm/client";
import {
  FRAMING_WARNING,
  bytesToHex,
  checkCentreWording,
  combineQuestions,
  equalBytes,
  estimateStrength,
  normalizeQuestion,
  randomSalt,
  splitQuestions,
} from "@leak-alarm/keyderive";
import { CONFIG, tokenLabel } from "../config";
import { ErrorBox, KdfNotice, Spinner, QuestionFields, StrengthMeter, TxLink, TxProgress, Explain } from "../components/ui";
import { derivePublicKey } from "../lib/kdf";
import { downloadJson, toLocalInput } from "../lib/format";
import { connectFreighter, fundedBurnerKeypair, keypairToSigner, type Signer } from "../lib/wallet";
import { rememberDemoIssuer } from "../lib/demoIssuers";

interface CentreDraft {
  centre: string;
  questions: string[];
}

const utf8Len = (s: string) => new TextEncoder().encode(s).length;

type Stage = "form" | "signer" | "balance" | "deriving" | "tx" | "done";

const pairKey = (a: CentreDraft, b: CentreDraft) => `${combineQuestions(a.questions)}#${combineQuestions(b.questions)}`;

export default function Create() {
  const [label, setLabel] = useState("");
  const [amount, setAmount] = useState("25");
  const [expiry, setExpiry] = useState(() => toLocalInput(new Date(Date.now() + 7 * 86400_000)));
  const [centres, setCentres] = useState<CentreDraft[]>([
    { centre: "", questions: ["", ""] },
    { centre: "", questions: ["", ""] },
  ]);
  const [override, setOverride] = useState(false);
  const [acks, setAcks] = useState<Set<string>>(new Set());
  const [signerMode, setSignerMode] = useState<"freighter" | "demo">("demo");

  const [stage, setStage] = useState<Stage>("form");
  const [deriveIdx, setDeriveIdx] = useState(-1);
  const [derived, setDerived] = useState<Variant[]>([]);
  const [phase, setPhase] = useState<TxPhase | null>(null);
  const [hash, setHash] = useState<string>();
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ id: bigint; hash: string; salt: Uint8Array; variants: Variant[]; issuer: string; signer: Signer["kind"] } | null>(null);

  const strengths = useMemo(() => centres.map((c) => estimateStrength(c.questions)), [centres]);
  const anyWeak = strengths.some((s) => s.level === "weak");
  const issues = useMemo(() => checkCentreWording(centres), [centres]);
  const centreName = (i: number) => centres[i]!.centre.trim() || `Centre ${i + 1}`;
  const centreErrors = (i: number) =>
    issues
      .filter((x) => x.kind === "identical" && (x.a === i || x.b === i))
      .map((x) => `Same wording as ${centreName(x.a === i ? x.b : x.a)} after normalisation. Each centre needs its own wording, or a leak can't be traced.`);
  const similar = issues.filter((x) => x.kind === "similar");

  const problems: string[] = [];
  if (!label.trim()) problems.push("Exam name is required.");
  if (utf8Len(label.trim()) > 64) problems.push("Exam name must be at most 64 bytes.");
  try {
    if (parseUnits(amount) <= 0n) problems.push("Reward must be more than 0.");
  } catch {
    problems.push("Reward must be a number (up to 7 decimals).");
  }
  if (!expiry || new Date(expiry).getTime() <= Date.now() + 60_000) problems.push("Expiry must be in the future.");
  const names = centres.map((c) => c.centre.trim().toLowerCase());
  if (names.some((n) => !n)) problems.push("Every centre needs a name.");
  if (new Set(names).size !== names.length) problems.push("Centre names must be unique.");
  if (centres.some((c) => utf8Len(c.centre.trim()) > 64)) problems.push("Centre names must be at most 64 bytes.");
  if (centres.some((c) => c.questions.filter((q) => normalizeQuestion(q)).length < 2))
    problems.push("Every centre needs Question 1 and Question 2 (the first two questions of its paper).");
  if (issues.some((x) => x.kind === "identical")) problems.push("Two or more centres have identical wording. Change the wording so each centre differs.");
  if (similar.some((x) => !acks.has(pairKey(centres[x.a]!, centres[x.b]!))))
    problems.push("Some centres' wording is very similar. Make it differ more, or tick \"I understand\" for that pair.");
  if (anyWeak && !override) problems.push("At least one centre's questions are weak (easy to guess). Strengthen them or tick the demo override.");

  const update = (i: number, patch: Partial<CentreDraft>) =>
    setCentres((cs) => cs.map((c, j) => (j === i ? { ...c, ...patch } : c)));

  async function submit() {
    setError(null);
    setHash(undefined);
    setPhase(null);
    try {
      const amountUnits = parseUnits(amount);
      setStage("signer");
      let signer: Signer;
      if (signerMode === "freighter") {
        signer = await connectFreighter();
      } else {
        const kp = await fundedBurnerKeypair();
        rememberDemoIssuer(kp);
        signer = keypairToSigner(kp, "demo", "Demo issuer");
      }

      setStage("balance");
      const bal = await checkIssuerBalance(CONFIG, CONFIG.tokenId, signer.address, amountUnits, tokenLabel(CONFIG.tokenId));
      if (!bal.ok) throw new Error(bal.message);

      setStage("deriving");
      const salt = randomSalt();
      const variants: Variant[] = [];
      setDerived([]);
      for (let i = 0; i < centres.length; i++) {
        setDeriveIdx(i);
        const c = centres[i]!;
        const pubkey = await derivePublicKey(c.questions.slice(0, 2), salt, c.centre.trim());
        if (variants.some((v) => equalBytes(v.pubkey, pubkey))) throw new Error(`Centre "${c.centre}" has the same key as another centre.`);
        variants.push({ centre: c.centre.trim(), pubkey });
        setDerived([...variants]);
      }
      setDeriveIdx(-1);

      setStage("tx");
      const r = await createAlarm(
        CONFIG,
        {
          issuer: signer.address,
          token: CONFIG.tokenId,
          amount: amountUnits,
          examLabel: label.trim(),
          expiresAt: Math.floor(new Date(expiry).getTime() / 1000),
          variants,
          kdfSalt: salt,
        },
        {
          source: signer.address,
          sign: signer.sign,
          onPhase: (p, h) => {
            setPhase(p);
            if (h) setHash(h);
          },
        },
      );
      setResult({ id: r.alarmId, hash: r.hash, salt, variants, issuer: signer.address, signer: signer.kind });
      setStage("done");
    } catch (e) {
      setError((e as Error).message);
      setStage("form");
      setDeriveIdx(-1);
    }
  }

  if (stage === "done" && result) {
    return (
      <section className="narrow">
        <p className="eyebrow">Alarm armed</p>
        <h1>
          Alarm <span className="red">#{result.id.toString()}</span> is live
        </h1>
        <div className="card success">
          <p>
            {amount} {tokenLabel(CONFIG.tokenId)} is locked in the contract against {result.variants.length} centre keys.
            The questions stayed on this device.
          </p>
          <TxLink hash={result.hash} />
          {result.signer === "demo" && (
            <p className="warn small">
              Demo issuer {result.issuer.slice(0, 8)}… is saved in this browser's storage so you can refund here after
              expiry. Testnet only.
            </p>
          )}
          <div className="actions">
            <button
              className="btn btn-primary"
              onClick={() =>
                downloadJson(`leak-alarm-${result.id}-receipt.json`, {
                  kind: "leak-alarm-issuer-receipt",
                  network: "testnet",
                  contractId: CONFIG.contractId,
                  alarmId: result.id.toString(),
                  examLabel: label.trim(),
                  issuer: result.issuer,
                  token: CONFIG.tokenId,
                  amount,
                  expiresAt: new Date(expiry).toISOString(),
                  createTx: result.hash,
                  kdfSaltHex: bytesToHex(result.salt),
                  kdf: "argon2id m=65536KiB t=3 p=1 len=32; salt=sha256('leak-alarm-v2'||salt16||lower(centre))",
                  normalization: "v2: first two questions; NFKC, lowercase, leading labels and mark tags removed, only letters+digits kept; joined with '|'",
                  centres: result.variants.map((v, i) => ({ index: i, centre: v.centre, pubkeyHex: bytesToHex(v.pubkey) })),
                  note: "Questions are intentionally NOT included.",
                })
              }
            >
              ⬇ Download issuer receipt
            </button>
            <Link className="btn" to={`/alarm/${result.id}`}>
              View alarm
            </Link>
            <Link className="btn btn-ghost" to="/board">
              Board
            </Link>
          </div>
        </div>
      </section>
    );
  }

  const busy = stage !== "form";

  return (
    <section className="narrow">
      <p className="eyebrow">For exam bodies</p>
      <h1>Create an alarm</h1>
      <div className="privacy-note">
        <strong>🔒 Your questions are never uploaded.</strong> Each centre's wording is turned into a key on this device
        with argon2id. Only the public key, the centre name and a random salt are published.
      </div>

      <fieldset disabled={busy} className="card form">
        <label>
          Exam name <small className="muted">({utf8Len(label.trim())}/64 bytes, public)</small>
          <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. National Chemistry Final 2027" />
        </label>
        <div className="row2">
          <label>
            Reward ({tokenLabel(CONFIG.tokenId)})
            <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </label>
          <label>
            Expiry (usually the exam start time)
            <input type="datetime-local" value={expiry} onChange={(e) => setExpiry(e.target.value)} />
          </label>
        </div>
      </fieldset>

      <h2 className="section-title">Centres &amp; wording variants</h2>
      <Explain>
        <b>The rule: an alarm uses the first two questions of each centre's paper.</b> For every centre, enter its
        Question 1 and Question 2 word for word as printed. Claimants type the same two questions from the leaked copy.
        Give each centre its own wording: change several numbers <i>and</i> rephrase sentences, so a leaked copy can only
        be that centre's. Question numbers, spacing, punctuation, symbols (³, ⁻) and mark tags ([10 marks]) are ignored;
        every word and number counts.
      </Explain>
      {centres.map((c, i) => (
        <fieldset disabled={busy} className="card centre-card" key={i}>
          <div className="centre-head">
            <span className="centre-badge">{i + 1}</span>
            <input
              className="centre-input"
              value={c.centre}
              onChange={(e) => update(i, { centre: e.target.value })}
              placeholder={["Abuja", "Lagos", "Kano", "Ibadan"][i] ?? "Centre name"}
              aria-label={`Centre ${i + 1} name`}
            />
            {i > 0 && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => update(i, { questions: [...centres[0]!.questions] })}>
                Copy questions from centre 1
              </button>
            )}
            {centres.length > 1 && (
              <button type="button" className="linkbtn" onClick={() => setCentres((cs) => cs.filter((_, j) => j !== i))}>
                remove
              </button>
            )}
          </div>
          <QuestionFields idPrefix={`c${i}`} value={c.questions} onChange={(q) => update(i, { questions: q })} />
          {!normalizeQuestion(c.questions[1] ?? "") && splitQuestions(c.questions[0] ?? "").length >= 2 && (
            <p className="warn small">
              The Question 1 box seems to hold more than one question.{" "}
              <button
                type="button"
                className="linkbtn"
                onClick={() => update(i, { questions: splitQuestions(c.questions[0] ?? "").slice(0, 2) })}
              >
                Split into Question 1 and Question 2
              </button>
            </p>
          )}
          {centreErrors(i).map((m) => (
            <p key={m} className="errbox small" role="alert">
              {m}
            </p>
          ))}
          <StrengthMeter questions={c.questions} />
        </fieldset>
      ))}
      {centres.length < 20 && !busy && (
        <button className="btn btn-ghost" onClick={() => setCentres((cs) => [...cs, { centre: "", questions: ["", ""] }])}>
          + Add centre
        </button>
      )}

      <fieldset disabled={busy} className="card form">
        <h3 className="card-title">Issuer signing</h3>
        <label className="radio">
          <input type="radio" checked={signerMode === "freighter"} onChange={() => setSignerMode("freighter")} />
          <span>
            <b>Freighter wallet</b> (set to Testnet). Your account funds the reward.
          </span>
        </label>
        <label className="radio">
          <input type="radio" checked={signerMode === "demo"} onChange={() => setSignerMode("demo")} />
          <span>
            <b>Demo issuer</b> <span className="chip chip-expired">demo only</span>: a fresh in-browser keypair funded with
            10,000 test XLM by friendbot.
          </span>
        </label>
        {anyWeak && (
          <label className="checkbox warn">
            <input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} />
            <span>I understand weak questions can be guessed and the bounty stolen (demo / testing only).</span>
          </label>
        )}
      </fieldset>

      {similar.length > 0 && (
        <div className="card">
          <h3 className="card-title warn">⚠ Very similar wording</h3>
          <p className="small">{FRAMING_WARNING}</p>
          {similar.map((x) => {
            const k = pairKey(centres[x.a]!, centres[x.b]!);
            const diff = [...x.comparison.onlyA, "→", ...x.comparison.onlyB].join(" ");
            return (
              <label key={`${x.a}-${x.b}`} className="checkbox warn">
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={acks.has(k)}
                  onChange={(e) =>
                    setAcks((s) => {
                      const n = new Set(s);
                      if (e.target.checked) n.add(k);
                      else n.delete(k);
                      return n;
                    })
                  }
                />
                <span>
                  <b>
                    {centreName(x.a)} vs {centreName(x.b)}
                  </b>{" "}
                  differ by only{" "}
                  {x.comparison.editDistance <= 8 ? `${x.comparison.editDistance} character(s)` : `a few short words (${diff})`}. I
                  understand the framing risk.
                </span>
              </label>
            );
          })}
        </div>
      )}

      {problems.length > 0 && !busy && (
        <ul className="problems">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}

      {stage === "deriving" && (
        <div className="card">
          <KdfNotice what={`centre ${deriveIdx + 1} of ${centres.length}`} />
          <ul className="derive-list">
            {centres.map((c, i) => (
              <li key={i} className={i < derived.length ? "done" : i === deriveIdx ? "active" : ""}>
                {c.centre || `Centre ${i + 1}`}
                <span className="mono small muted">{derived[i] ? bytesToHex(derived[i]!.pubkey).slice(0, 16) + "…" : i === deriveIdx ? "deriving…" : "waiting"}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {stage === "balance" && <Spinner>Checking the issuer's {tokenLabel(CONFIG.tokenId)} balance…</Spinner>}
      {stage === "signer" && <Spinner>{signerMode === "demo" ? "Funding demo issuer via friendbot…" : "Waiting for Freighter…"}</Spinner>}
      <TxProgress phase={phase} hash={hash} title="Create alarm" />
      <ErrorBox error={error} />

      <div className="actions sticky-actions">
        <button className="btn btn-primary btn-lg" disabled={busy || problems.length > 0} onClick={() => void submit()}>
          {busy ? "Working…" : "🚨 Derive keys & arm alarm"}
        </button>
      </div>
    </section>
  );
}
