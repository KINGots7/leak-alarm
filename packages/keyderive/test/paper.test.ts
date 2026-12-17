import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildClaimAttempts,
  bytesToHex,
  deriveVariantKeypair,
  deriveVariantKeypairVersioned,
  hexToBytes,
  normalizeQuestion,
  prepareQuestions,
  spacedTimesToUnicode,
  splitQuestions,
  typedSymbolsToUnicode,
} from "../src/index.js";
import {
  DEMO_CENTRES,
  DEMO_LAGOS_FULL_PAPER_TEXT,
  DEMO_LAGOS_Q3,
  demoCentre,
  demoPaperText,
} from "../../../app/src/demo/demoData.js";

const [LAGOS1, LAGOS2] = demoCentre("Lagos").questions;

// Public record of the seeded v2 demo alarm #10 (salt and pubkeys are on-chain anyway).
const seed = JSON.parse(readFileSync(new URL("../../../scripts/seed-output.json", import.meta.url), "utf8"));
const alarm10 = (seed.v2.alarms as any[]).find((a) => a.alarmId === "10");
const SALT10 = hexToBytes(alarm10.kdfSaltHex as string);
const STORED: Record<string, string> = Object.fromEntries(
  (alarm10.centres as { centre: string; pubkeyHex: string }[]).map((c) => [c.centre, c.pubkeyHex]),
);

describe("the full leaked Lagos photo text (header, footer, stamp)", () => {
  it("matches every text line of the SVG photo", () => {
    const svg = readFileSync(new URL("../../../app/public/demo/leaked-paper-lagos.svg", import.meta.url), "utf8");
    const svgLines = [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]!);
    expect(DEMO_LAGOS_FULL_PAPER_TEXT.split("\n")).toEqual(svgLines);
  });

  it("splits into exactly 3 questions; the header is ignored", () => {
    const parts = splitQuestions(DEMO_LAGOS_FULL_PAPER_TEXT);
    expect(parts.length).toBe(3);
    expect(normalizeQuestion(parts[0]!)).toBe(normalizeQuestion(LAGOS1!));
    expect(normalizeQuestion(parts[1]!)).toBe(normalizeQuestion(LAGOS2!));
    expect(normalizeQuestion(parts[2]!)).toBe(normalizeQuestion(DEMO_LAGOS_Q3));
    const r = prepareQuestions([DEMO_LAGOS_FULL_PAPER_TEXT]);
    expect(r.error).toBeUndefined();
    expect(r.found).toBe(3);
    expect(r.note).toMatch(/Found 3 questions/);
  });

  it("the Copy text version (header included) also gives 3", () => {
    expect(demoPaperText()).toContain("DEMO UNIVERSITY");
    expect(prepareQuestions([demoPaperText()]).found).toBe(3);
  });

  it("header is ignored for every Question 1 label style; kept when numbering starts at 2 or is absent", () => {
    const header = "DEMO UNIVERSITY\nSECTION A\nAnswer ALL questions.";
    for (const [l1, l2] of [["1.", "2."], ["1)", "2)"], ["Q1", "Q2"], ["Question 1", "Question 2"], ["(1)", "(2)"]]) {
      expect(splitQuestions(`${header}\n${l1} First question text.\n${l2} Second question text.`), l1).toEqual([
        `${l1} First question text.`,
        `${l2} Second question text.`,
      ]);
    }
    // numbering starts at 2: text above stays a question (unchanged behaviour)
    expect(splitQuestions("first question text\n2. second question text").length).toBe(2);
    // no numbering: blank-line split, unchanged
    expect(splitQuestions("first question\n\nsecond question").length).toBe(2);
  });

  it("drops a page footer that follows Question 2", () => {
    const parts = splitQuestions(`1. ${LAGOS1!.slice(3)}\n2. ${LAGOS2!.slice(3)}\nPage 1 of 4 · DO NOT TURN OVER\nLAGOS\nCENTRE`);
    expect(parts.length).toBe(2);
    expect(normalizeQuestion(parts[1]!)).toBe(normalizeQuestion(LAGOS2!));
  });
});

describe("alarm #10 (v2, default argon2id params, on-chain keys)", () => {
  it("the CHM101 demo questions reproduce the stored Abuja/Lagos/Kano pubkeys (keys unchanged)", async () => {
    for (const c of DEMO_CENTRES) {
      const kp = await deriveVariantKeypair({ questions: [...c.questions], salt: SALT10, centre: c.centre });
      expect(bytesToHex(kp.publicKey), c.centre).toBe(STORED[c.centre]);
    }
  }, 120_000);

  it("the full photo text matches Lagos only", async () => {
    const { prepared, attempts } = buildClaimAttempts([DEMO_LAGOS_FULL_PAPER_TEXT]);
    expect(prepared.found).toBe(3);
    const hits: string[] = [];
    for (const a of attempts) {
      for (const centre of Object.keys(STORED)) {
        const kp = await deriveVariantKeypairVersioned(a.version, { questions: a.questions, salt: SALT10, centre });
        const hex = bytesToHex(kp.publicKey);
        for (const [stored, pub] of Object.entries(STORED)) if (hex === pub) hits.push(`${stored}:${a.label}`);
      }
    }
    expect(hits.some((h) => h.startsWith("Lagos:"))).toBe(true);
    expect(hits.filter((h) => !h.startsWith("Lagos:"))).toEqual([]);
    expect(hits[0]).toBe("Lagos:v2");
  }, 300_000);

  it("the full photo text typed with cm^3 / dm^-3 still matches Lagos (v2 attempt)", async () => {
    const typed = DEMO_LAGOS_FULL_PAPER_TEXT.replace(/cm³/g, "cm^3").replace(/dm⁻³/g, "dm^-3").replace(/dm³/g, "dm^3");
    expect(typed).not.toBe(DEMO_LAGOS_FULL_PAPER_TEXT);
    const { attempts } = buildClaimAttempts([typed]);
    expect(attempts[0]!.version).toBe(2);
    const kp = await deriveVariantKeypair({ questions: attempts[0]!.questions, salt: SALT10, centre: "Lagos" });
    expect(bytesToHex(kp.publicKey)).toBe(STORED.Lagos);
  }, 120_000);
});

describe("typed ₦ / × stand-ins (extra v2 attempt)", () => {
  const FAST = { memorySize: 256, iterations: 1 };
  const salt = hexToBytes("000102030405060708090a0b0c0d0e0f");
  const Q1 = "1. A trader sells 40 bags of rice at ₦3,000 each. Calculate the total revenue in naira and explain your working clearly.";
  const Q2 = "2. One mole of a substance contains 6.02 × 10^23 particles. How many molecules are in 0.25 mol of water vapour?";
  const pk = async (questions: string[]) =>
    bytesToHex((await deriveVariantKeypair({ questions, salt, centre: "Lagos", params: FAST })).publicKey);
  const matches = async (boxes: string[]) => {
    const target = await pk([Q1, Q2]);
    const { attempts } = buildClaimAttempts(boxes);
    for (const a of attempts.filter((x) => x.version === 2)) if ((await pk(a.questions)) === target) return a.label;
    return undefined;
  };

  it("typedSymbolsToUnicode reads N before numbers and x between numbers", () => {
    expect(typedSymbolsToUnicode("N3,000")).toBe("₦3,000");
    expect(typedSymbolsToUnicode("at N 3,000 each")).toBe("at ₦3,000 each");
    expect(typedSymbolsToUnicode("6 x 10^23")).toBe("6 × 10^23");
    expect(typedSymbolsToUnicode("6x10^23")).toBe("6 × 10^23");
    expect(typedSymbolsToUnicode("Nitrogen, NaCl, box 3, max 2")).toBe("Nitrogen, NaCl, box 3, max 2");
  });

  it("the original ₦ / × text matches with the normal v2 attempt", async () => {
    expect(await matches([Q1, Q2])).toBe("v2");
    // no extra attempt when nothing would change
    expect(buildClaimAttempts([Q1, Q2]).attempts.filter((a) => a.version === 2).length).toBe(1);
  });

  it("N3,000 and 6 x 10^23 / 6x10^23 match via the extra attempt", async () => {
    const n = Q1.replace("₦3,000", "N3,000");
    expect(await matches([n, Q2.replace("×", "x")])).toBe("v2 (N→₦, x→×)");
    expect(await matches([n, Q2.replace(" × ", "x")])).toBe("v2 (N→₦, x→×)");
    expect(await matches([Q1.replace("₦3,000", "N 3,000"), Q2])).toBe("v2 (N→₦, x→×)");
    expect(await matches([`${n}\n${Q2.replace("×", "X")}`])).toBe("v2 (N→₦, x→×)");
  });

  it("a changed number or word still fails", async () => {
    expect(await matches([Q1.replace("₦3,000", "N4,000"), Q2.replace("×", "x")])).toBeUndefined();
    expect(await matches([Q1.replace("₦3,000", "N3,000").replace("rice", "beans"), Q2.replace("×", "x")])).toBeUndefined();
    expect(await matches([Q1.replace("₦3,000", "N3,000"), Q2.replace("× 10^23", "x 10^22")])).toBeUndefined();
  });
});

describe("typed spaced \" x \" for a printed × between letters/brackets (third v2 attempt)", () => {
  const FAST = { memorySize: 256, iterations: 1 };
  const salt = hexToBytes("0f0e0d0c0b0a09080706050403020100");
  const Q1 = "1. For an ideal gas the product n × R × T is constant at fixed pressure. Explain what each symbol stands for.";
  const Q2 = "2. Rearrange V = n × R × T ÷ P to make T the subject, then find T when V = 24 and P = 2.";
  const pk = async (questions: string[]) =>
    bytesToHex((await deriveVariantKeypair({ questions, salt, centre: "Abuja", params: FAST })).publicKey);
  const firstMatch = async (boxes: string[], registered: string[]) => {
    const target = await pk(registered);
    const { attempts } = buildClaimAttempts(boxes);
    for (const a of attempts.filter((x) => x.version === 2)) if ((await pk(a.questions)) === target) return a.label;
    return undefined;
  };
  const typed = (q: string) => q.replace(/×/g, "x");

  it("spacedTimesToUnicode converts only a spaced x between letters/digits/brackets", () => {
    expect(spacedTimesToUnicode("n x R x T")).toBe("n × R × T");
    expect(spacedTimesToUnicode("V = n X R x T ÷ P")).toBe("V = n × R × T ÷ P");
    expect(spacedTimesToUnicode("(a + b) x (c + d)")).toBe("(a + b) × (c + d)");
    expect(spacedTimesToUnicode("R1 x T2 and 3 x y")).toBe("R1 × T2 and 3 × y");
    for (const keep of [
      "solve for x",
      "find x.",
      "find the value of x",
      "2x + 3",
      "2 x + 3",
      "x = 4",
      "let x = 4",
      "x and y",
      "find x and y",
      "the x axis",
      "x-ray",
      "an X-ray of a box",
      "maximum",
      "explain the extra max",
      "a x\nb",
    ]) {
      expect(spacedTimesToUnicode(keep), keep).toBe(keep);
    }
  });

  it("the printed × form matches on the first attempt; typed n x R x T matches via the extra attempt", async () => {
    expect(await firstMatch([Q1, Q2], [Q1, Q2])).toBe("v2");
    const labels = buildClaimAttempts([typed(Q1), typed(Q2)]).attempts.filter((a) => a.version === 2).map((a) => a.label);
    expect(labels).toEqual(["v2", "v2 (N→₦, x→×, spaced x→×)"]);
    expect(await firstMatch([typed(Q1), typed(Q2)], [Q1, Q2])).toBe("v2 (N→₦, x→×, spaced x→×)");
    expect(await firstMatch([`${typed(Q1)}\n${typed(Q2)}`], [Q1, Q2])).toBe("v2 (N→₦, x→×, spaced x→×)");
    // mixed: ₦ typed as N and × typed as x in the same paper
    const R1 = Q1.replace("constant", "₦3,000 per mole and constant");
    expect(await firstMatch([typed(R1).replace("₦", "N"), typed(Q2)], [R1, Q2])).toBe("v2 (N→₦, x→×, spaced x→×)");
  });

  it("a registered paper that literally printed a spaced x still matches on the first attempt", async () => {
    const L1 = "1. Matrix A has size 3 x 4 and B has size n x m. Explain the rule for the product AB.";
    const L2 = "2. A letter x is written on the board. Write the letters a x b in reverse order and explain.";
    expect(await firstMatch([L1, L2], [L1, L2])).toBe("v2");
  });

  it("variable-x wording typed exactly as printed matches on the first attempt and gets no extra attempt", async () => {
    const V1 = "1. Solve for x: 2x + 3 = 11, then find the value of x when the right side is doubled.";
    const V2 = "2. An x-ray machine has maximum power 5 kW. If x = 4 hours, explain the extra cost; find x and y.";
    expect(await firstMatch([V1, V2], [V1, V2])).toBe("v2");
    expect(buildClaimAttempts([V1, V2]).attempts.filter((a) => a.version === 2).length).toBe(1);
  });

  it("6 x 10 and N3,000 still match through the existing second attempt", async () => {
    const P1 = "1. A trader sells 40 bags of rice at ₦3,000 each. Calculate the total revenue in naira and explain your working.";
    const P2 = "2. One mole contains 6.02 × 10^23 particles. How many molecules are in 0.25 mol of water vapour?";
    expect(await firstMatch([P1.replace("₦", "N"), P2.replace("×", "x")], [P1, P2])).toBe("v2 (N→₦, x→×)");
    // nothing more to convert, so no third attempt
    expect(buildClaimAttempts([P1.replace("₦", "N"), P2.replace("×", "x")]).attempts.filter((a) => a.version === 2).length).toBe(2);
  });

  it("wrong answers / changed numbers or letters still fail", async () => {
    expect(await firstMatch([typed(Q1).replace("n x R", "n x S"), typed(Q2)], [Q1, Q2])).toBeUndefined();
    expect(await firstMatch([typed(Q1), typed(Q2).replace("V = 24", "V = 25")], [Q1, Q2])).toBeUndefined();
    expect(await firstMatch([typed(Q1).replace("ideal", "real"), typed(Q2)], [Q1, Q2])).toBeUndefined();
    expect(await firstMatch([typed(Q2), typed(Q1)], [Q1, Q2])).toBeUndefined();
  });
});
