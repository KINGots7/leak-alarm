export default function About() {
  return (
    <section className="narrow prose">
      <p className="eyebrow">About &amp; security</p>
      <h1>How safe is it?</h1>

      <h2>What's on-chain</h2>
      <p>
        The exam label, the reward, the expiry, a random 16-byte salt, and one ed25519 <b>public key</b> per centre with
        the centre's name. The question text is never on-chain, and it never leaves the issuer's or claimant's browser.
      </p>

      <h2>Key derivation</h2>
      <p>
        An alarm is keyed on the <b>first two questions</b> of each centre's paper. Each question is normalised (v2):
        Unicode NFKC (so ³ becomes 3 and full-width letters become ASCII), lowercase, leading labels such as "1.",
        "(2)", "Q1:" or "(a)" removed, mark tags such as "[10 marks]" removed, and then everything except letters and
        digits dropped, spaces included. So "cm^3", "cm³" and "cm 3" are the same, but every word and number still
        counts. The two questions are joined in order with <code>"|"</code>. That text is stretched with{" "}
        <b>argon2id</b> (64 MB, 3 passes) into a 32-byte seed for an ed25519 keypair. The argon2 salt is{" "}
        <code>sha256("leak-alarm-v2" ‖ salt ‖ centre)</code>. Every centre therefore has its own salt, and precomputed
        tables don't carry over between alarms. Alarms made before this update used the older v1 rules; the claim page
        still matches them with a legacy fallback.
      </p>

      <h2>Guessability (the main risk)</h2>
      <p>
        Anyone can try to <i>guess</i> the questions offline. Every guess costs one 64 MB argon2id run, but short or
        predictable questions ("What is the pH of water?") can still be brute-forced from a syllabus. That's why the
        create form needs at least 60 letters/digits and 10 words per centre across the two questions, and works best
        with long, specific questions with concrete numbers and names. The strength meter is a rough guide, not a guarantee. Treat the reward as being
        no bigger than the cost of guessing.
      </p>

      <h2>Front-running protection</h2>
      <p>
        The claimant signs <code>sha256(XDR(["leak_alarm_claim_v1", contract, alarm_id, claimant]))</code>. The
        signature only pays out to that exact claimant, for that exact alarm and contract. Someone who copies a pending
        claim from the mempool can't redirect the payout. For the same reason the claim needs no claimant signature on
        the transaction, so any relay can pay the fee. The app checks the message it computes locally against the
        contract's <code>claim_message</code> view before signing.
      </p>

      <h2>Leak attribution</h2>
      <p>
        Each centre gets different wording, so only the leaked centre's key matches. The contract records{" "}
        <code>leaked_variant</code> and emits a <code>claimed</code> event naming the centre. The create form blocks
        centres whose wording is identical after normalisation, and warns (and requires an explicit "I understand")
        when two centres differ by only a few characters or one or two short numbers: a leaker holding one paper could
        try a thousand small edits to produce another centre's key and frame that centre. The claim page derives a key
        for every centre and only accepts the centre whose stored key matches byte for byte.
      </p>

      <h2>Limitations</h2>
      <ul>
        <li>Only the first valid claim is paid. A leak that spreads widely pays whoever reports it first.</li>
        <li>
          A leaker could claim their own leak. The bounty still tells the issuer the paper is out and which centre it came
          from, which is the signal that matters before exam day.
        </li>
        <li>Retyped or paraphrased copies only match if every word and number is the same after normalisation.</li>
        <li>
          Claim payouts are public forever: the payout address can be traced. Use a fresh address, and save the secret
          key of a "no wallet" account before claiming.
        </li>
        <li>
          This is a testnet demo. The "no wallet" and demo-issuer options keep keys in your browser and are not meant for
          real funds.
        </li>
      </ul>
    </section>
  );
}
