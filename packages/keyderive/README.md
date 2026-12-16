# @leak-alarm/keyderive

Turns exam question text into a deterministic ed25519 keypair. Works in browsers and in Node.

```
normalizeQuestion(q)   NFKC → lowercase → unify curly quotes/dashes → drop apostrophes
                       → other punctuation/symbols (\p{P}\p{S}) become spaces → collapse whitespace → trim
combineQuestions(qs)   normalise each, drop empties, join with " | "   (ORDER MATTERS)
argon2 salt            sha256(utf8("leak-alarm-v1") || kdf_salt[16] || utf8(lower(trim(NFKC(centre)))))
seed                   argon2id(combined, salt; m=64 MiB, t=3, p=1, len=32)
keypair                ed25519 from the seed (Keypair.fromRawEd25519Seed)
```

Each centre gets its own argon2 salt. The same leaked text therefore gives a different key for each centre. A claimant who doesn't know which centre's paper they hold has to derive once per centre.

`estimateStrength(questions)` is a rough guessability hint. Anything under 60 normalised characters or under 10 words is `weak`. Use 2–3 long, specific questions.

```sh
npm test        # vitest (fast params, plus one run with the default params)
npm run build   # tsc → dist/
```
