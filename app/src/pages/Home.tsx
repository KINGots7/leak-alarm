import { Link } from "react-router-dom";
import { Siren } from "../components/ui";

export default function Home() {
  return (
    <>
      <section className="hero">
        <div className="hero-beacon" aria-hidden>
          <Siren size={84} />
        </div>
        <p className="eyebrow">Exam-leak bounties on Stellar</p>
        <h1>
          Pay the tip-off,
          <br />
          <span className="red">not the leak.</span>
        </h1>
        <p className="lede">
          When an exam paper leaks, the people who could report it get nothing for it, and the issuer only finds out
          after results are ruined. Leak Alarm locks a bounty on Soroban that pays the first person who proves they
          hold the leaked paper. Each centre gets slightly different wording, so the payout also shows{" "}
          <em>which centre leaked</em>. The questions never go on-chain: only public keys derived from them do.
        </p>
        <div className="cta-grid">
          <Link className="btn btn-primary btn-lg" to="/demo">
            ▶ Try the 1-minute demo
          </Link>
          <Link className="btn btn-lg" to="/create">
            Create an alarm
          </Link>
          <Link className="btn btn-lg btn-amber" to="/claim">
            I have a leaked paper
          </Link>
          <Link className="btn btn-lg btn-ghost" to="/board">
            Public board
          </Link>
        </div>
      </section>

      <section className="how">
        <h2 className="section-title">How it works</h2>
        <ol className="steps3">
          <li>
            <span className="step-n">1</span>
            <h3>Arm</h3>
            <p>
              The exam body writes one wording per centre. Each wording is stretched with argon2id into an ed25519
              key <b>on their device</b>. Only the public keys and the reward go on-chain.
            </p>
            <div className="flowchip">questions → argon2id → pubkey</div>
          </li>
          <li>
            <span className="step-n">2</span>
            <h3>Leak</h3>
            <p>
              A paper is leaked before the exam. Whoever sees it can type its questions, which rebuilds the same
              private key. Without the paper, nobody can.
            </p>
            <div className="flowchip">leaked text → same key</div>
          </li>
          <li>
            <span className="step-n">3</span>
            <h3>Alarm</h3>
            <p>
              The tipster signs a message bound to <b>their own address</b>. The contract checks it, pays out at once
              and records which centre's key signed.
            </p>
            <div className="flowchip red">reward paid · centre identified</div>
          </li>
        </ol>
      </section>
    </>
  );
}
