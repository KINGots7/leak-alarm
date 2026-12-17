# @leak-alarm/keyderive

Turns exam question text into a deterministic ed25519 keypair. Works in browsers and in Node.

**Policy: an alarm is keyed on the first two questions of each centre's paper, in order.**

## v2 (current, tag `"leak-alarm-v2"`)

```
normalizeQuestion(q)   NFKC → lowercase → remove mark tags ("[10 marks]", "(5 mks)" …)
                       → strip leading labels ("1." "2)" "(2)" "Q1:" "Question 1" "(a)" "a)" "iv." …, repeatedly)
                       → keep only letters, digits, combining marks (\p{L}\p{N}\p{M}); spaces go too
                       e.g. "cm^3" = "cm³" = "cm 3" → "cm3",  "dm⁻³" = "dm^-3" → "dm3",  "25.0 cm" → "250cm"
combineQuestions(qs)   normalise each, drop empties, join with "|"   (ORDER MATTERS)
argon2 salt            sha256(utf8("leak-alarm-v2") || kdf_salt[16] || utf8(lower(trim(NFKC(centre)))))
seed                   argon2id(combined, salt; m=64 MiB, t=3, p=1, len=32)
keypair                ed25519 from the seed (Keypair.fromRawEd25519Seed)
```

A bare letter with a dot ("a.") is not stripped, because "a" is also a word; "(a)" and "a)" are.

- `splitQuestions(text)` splits a pasted block on line-start numbering, then blank lines, then "… sentence end. 2. Next". When numbering starts at Question 1, the paper header above it is ignored; "Page N of M" footers are dropped.
- `prepareQuestions(boxes)` accepts one pasted box (auto-split) or two boxes and returns the first two questions, with a note or an error.
- `buildClaimAttempts(boxes)` lists what the claim page tries: v2 first, then v2 with typed `N`/`x` read as `₦`/`×` (`typedSymbolsToUnicode`, only if that changes the text), then legacy v1 layouts.
- `checkCentreWording(centres)` / `compareWording(a, b)`: identical wording (blocked) and similar wording (edit distance < 8, or ≤ 2 short differing tokens per side: framing risk).
- `estimateStrength(questions)` is a rough guessability hint on the v2 text. Under 60 letters/digits or under 10 words is `weak`.

## v1 (legacy, frozen, tag `"leak-alarm-v1"`)

`normalizeQuestionV1`, `combineQuestionsV1` (" | " join), `centreSaltV1`, `deriveVariantKeypairV1`. Used only to match alarms created before the v2 update (#1–#6 on testnet). A test pins alarm #3's on-chain Lagos key.

Each centre gets its own argon2 salt. The same leaked text therefore gives a different key for each centre. A claimant who doesn't know which centre's paper they hold has to derive once per centre.

```sh
npm test        # vitest (fast params, plus runs with the default params)
npm run build   # tsc → dist/
```
