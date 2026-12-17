import { useState } from "react";
import { Link } from "react-router-dom";
import { createAlarm, getAlarm, parseUnits, type Alarm, type TxPhase, type Variant } from "@leak-alarm/client";
import { bytesToHex, randomSalt } from "@leak-alarm/keyderive";
import { CONFIG } from "../config";
import ClaimPanel from "../components/ClaimPanel";
import { CopyButton, ErrorBox, Explain, KdfNotice, Spinner, TxLink, TxProgress } from "../components/ui";
import { DEMO_CENTRES, DEMO_EXAM_LABEL, DEMO_LEAKED_CENTRE, DEMO_REWARD_XLM, demoCentre, demoPaperText } from "../demo/demoData";
import { derivePublicKey } from "../lib/kdf";
import { fundedBurnerKeypair, keypairToSigner } from "../lib/wallet";
import { rememberDemoIssuer } from "../lib/demoIssuers";

const leakedText = demoCentre(DEMO_LEAKED_CENTRE).questions;
const paperText = demoPaperText();

export default function Demo() {
  const [busy, setBusy] = useState<string | null>(null);
  const [deriveIdx, setDeriveIdx] = useState(-1);
  const [pubs, setPubs] = useState<string[]>([]);
  const [phase, setPhase] = useState<TxPhase | null>(null);
  const [hash, setHash] = useState<string>();
  const [created, setCreated] = useState<{ alarm: Alarm; hash: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [questions, setQuestions] = useState<string[]>(["", ""]);
  const [claimed, setClaimed] = useState<{ centre: string; hash: string } | null>(null);
  const [showVariants, setShowVariants] = useState(false);

  async function step1() {
    setError(null);
    try {
      setBusy("Creating a demo issuer and funding it via friendbot…");
      const issuer = await fundedBurnerKeypair();
      rememberDemoIssuer(issuer);
      const signer = keypairToSigner(issuer, "demo", "Demo issuer");
      setBusy(null);
      const salt = randomSalt();
      const variants: Variant[] = [];
      for (let i = 0; i < DEMO_CENTRES.length; i++) {
        setDeriveIdx(i);
        const c = DEMO_CENTRES[i]!;
        const pubkey = await derivePublicKey([...c.questions], salt, c.centre);
        variants.push({ centre: c.centre, pubkey });
        setPubs(variants.map((v) => bytesToHex(v.pubkey)));
      }
      setDeriveIdx(-1);
      const r = await createAlarm(
        CONFIG,
        {
          issuer: signer.address,
          token: CONFIG.tokenId,
          amount: parseUnits(DEMO_REWARD_XLM),
          examLabel: DEMO_EXAM_LABEL,
          expiresAt: Math.floor(Date.now() / 1000) + 86400,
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
      setCreated({ alarm: await getAlarm(CONFIG, r.alarmId), hash: r.hash });
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
      setDeriveIdx(-1);
      setPhase(null);
    }
  }

  const s1Working = busy !== null || deriveIdx >= 0 || (phase !== null && phase !== "done" && !created);

  return (
    <section className="narrow demo">
      <p className="eyebrow">The 1-minute demo · fully in your browser · no wallet needed</p>
      <h1>Catch a leak</h1>
      <Explain>
        Real testnet transactions, the same contract, and the same 64 MB argon2id settings as the real flow. Every hash
        links to stellar.expert.
      </Explain>

      {/* STEP 1 */}
      <div className={`demo-step ${created ? "is-done" : "is-active"}`}>
        <div className="demo-step-n">1</div>
        <div className="demo-step-body">
          <h2>The exam body arms an alarm</h2>
          <Explain>
            "Demo University" sets the CHM101 final with three centres: Abuja, Lagos and Kano. The alarm is keyed on
            the <b>first two questions</b> of each centre's paper, and each centre's wording differs in its numbers and
            sentences. Their keys are derived here, and only the public keys plus a {DEMO_REWARD_XLM} XLM reward go
            on-chain.
          </Explain>
          <button className="linkbtn" onClick={() => setShowVariants((v) => !v)}>
            {showVariants ? "Hide" : "Peek at"} the three wordings
          </button>
          {showVariants && (
            <div className="variants-peek">
              {DEMO_CENTRES.map((c) => (
                <div key={c.centre}>
                  <h4>{c.centre}</h4>
                  {c.questions.map((q, i) => (
                    <p key={i} className="small">
                      {q}
                    </p>
                  ))}
                </div>
              ))}
            </div>
          )}
          {!created && (
            <div className="actions">
              <button className="btn btn-primary btn-lg" onClick={() => void step1()} disabled={s1Working}>
                {s1Working ? "Arming…" : "🚨 Create demo alarm"}
              </button>
            </div>
          )}
          {busy && <Spinner>{busy}</Spinner>}
          {deriveIdx >= 0 && <KdfNotice what={`${DEMO_CENTRES[deriveIdx]!.centre} (${deriveIdx + 1}/3)`} />}
          {pubs.length > 0 && (
            <ul className="derive-list">
              {DEMO_CENTRES.map((c, i) => (
                <li key={c.centre} className={pubs[i] ? "done" : i === deriveIdx ? "active" : ""}>
                  {c.centre}
                  <span className="mono small muted">{pubs[i] ? pubs[i]!.slice(0, 16) + "…" : "…"}</span>
                </li>
              ))}
            </ul>
          )}
          <TxProgress phase={created ? null : phase} hash={hash} title="create_alarm" />
          {created && (
            <div className="done-line">
              ✓ Alarm <Link to={`/alarm/${created.alarm.id}`}>#{created.alarm.id.toString()}</Link> armed with{" "}
              {DEMO_REWARD_XLM} XLM · <TxLink hash={created.hash} />
            </div>
          )}
          <ErrorBox error={error} />
        </div>
      </div>

      {/* STEP 2 */}
      <div className={`demo-step ${!created ? "is-locked" : questions.some((q) => q.trim()) ? "is-done" : "is-active"}`}>
        <div className="demo-step-n">2</div>
        <div className="demo-step-body">
          <h2>A photo of the paper leaks</h2>
          <Explain>
            The night before the exam, this photo goes round a WhatsApp group. A student who sees it types the{" "}
            <b>first two questions</b> into Leak Alarm instead of passing it on. Question numbers, "[10 marks]" tags and
            symbols like ³ don't matter, the header above Question 1 is ignored and Question 3 isn't needed. Try "Copy text" and paste the whole paper into the
            first box: it gets split automatically.
          </Explain>
          <figure className="leaked-paper">
            <img src="./demo/leaked-paper-lagos.svg" alt="Photographed exam sheet stamped LAGOS CENTRE with three chemistry questions; the alarm uses questions 1 and 2" />
            <figcaption>leaked_paper.jpg · forwarded many times</figcaption>
          </figure>
          <div className="actions">
            <CopyButton text={paperText} label="Copy text" />
            <button className="btn btn-amber" disabled={!created} onClick={() => setQuestions([...leakedText])}>
              ⤵ Fill the claim form with this paper
            </button>
          </div>
        </div>
      </div>

      {/* STEP 3 */}
      <div className={`demo-step ${!created ? "is-locked" : claimed ? "is-done" : "is-active"}`}>
        <div className="demo-step-n">3</div>
        <div className="demo-step-body">
          <h2>The tip-off gets paid</h2>
          <Explain>
            The questions are tried against every centre's key on this device. The Lagos key matches. A fresh testnet
            account is created for the student, who saves its secret key (one tick), signs a message bound to that
            address, and the contract pays out and records the leak.
          </Explain>
          {created ? (
            <ClaimPanel
              alarm={created.alarm}
              questions={questions}
              onQuestionsChange={setQuestions}
              demo
              onClaimed={(o) => setClaimed({ centre: o.centre, hash: o.hash })}
            />
          ) : (
            <p className="muted small">Finish step 1 first.</p>
          )}
          {claimed && (
            <div className="finale">
              <span className="finale-siren">🚨</span>
              <div>
                <strong>{claimed.centre} centre leaked.</strong> The exam body knows which paper to replace, before the
                exam.{" "}
                <Link to={`/alarm/${created!.alarm.id}`}>See it on the public board →</Link>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
