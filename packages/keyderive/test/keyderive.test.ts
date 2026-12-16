import { describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-base";
import { Buffer } from "buffer";
import {
  DOMAIN_TAG,
  bytesToHex,
  combineQuestions,
  combineQuestionsV1,
  deriveVariantKeypair,
  deriveVariantKeypairV1,
  estimateStrength,
  hexToBytes,
  normalizeQuestion,
  normalizeQuestionV1,
  prepareQuestions,
  splitQuestions,
} from "../src/index.js";
import { DEMO_CENTRES, DEMO_LAGOS_Q3, demoCentre, demoPaperText } from "../../../app/src/demo/demoData.js";

const FAST = { memorySize: 256, iterations: 1 };
const salt = hexToBytes("000102030405060708090a0b0c0d0e0f");

// The real demo Lagos paper (with "1. " / "2. " prefixes, ³ and ⁻³ as printed).
const [LAGOS1, LAGOS2] = demoCentre("Lagos").questions;
const unnumber = (q: string) => q.replace(/^\d\.\s*/, "");
const asciiUnits = (q: string) => q.replace(/cm³/g, "cm^3").replace(/dm⁻³/g, "dm^-3").replace(/dm³/g, "dm^3");

const pk = async (questions: string[], opts: { centre?: string; salt?: Uint8Array } = {}) =>
  bytesToHex(
    (await deriveVariantKeypair({ questions, salt: opts.salt ?? salt, centre: opts.centre ?? "Lagos", params: FAST }))
      .publicKey,
  );

describe("normalizeQuestion (v2)", () => {
  it("keeps only letters and digits, concatenated", () => {
    expect(normalizeQuestion("  What’s the  “pH”—of HCl?! ")).toBe("whatsthephofhcl");
    expect(normalizeQuestion("25.0 cm")).toBe("250cm");
  });
  it("cm^3 / cm³ / cm 3 and dm⁻³ / dm^-3 / dm-3 all agree", () => {
    for (const v of ["cm^3", "cm³", "cm 3", "CM3", "ｃｍ³"]) expect(normalizeQuestion(v)).toBe("cm3");
    for (const v of ["dm⁻³", "dm^-3", "dm-3", "dm−3", "dm -3"]) expect(normalizeQuestion(v)).toBe("dm3");
  });
  it("strips leading numbering and labels", () => {
    const base = normalizeQuestion("Calculate the mass of water.");
    for (const p of ["1.", "1)", "(1)", "1:", "Q1", "Q1:", "Q1.", "q.1", "Question 1:", "Question 1", "(a)", "a)", "i.", "iv)", "1. (a)", "Q2 (b)", "1a)"])
      expect(normalizeQuestion(`${p} Calculate the mass of water.`), p).toBe(base);
  });
  it("does not eat real first words or decimals", () => {
    expect(normalizeQuestion("A student titrated")).toBe("astudenttitrated");
    expect(normalizeQuestion("1. A student titrated")).toBe("astudenttitrated");
    expect(normalizeQuestion("(a) A student titrated")).toBe("astudenttitrated");
    expect(normalizeQuestion("25.0 g of salt")).toBe("250gofsalt");
    expect(normalizeQuestion("12 g of salt")).toBe("12gofsalt");
    expect(normalizeQuestion("I am")).toBe("iam");
    expect(normalizeQuestion("Quantity of 2 g")).toBe("quantityof2g");
    // a bare letter with a dot is deliberately kept (documented rule)
    expect(normalizeQuestion("a. Calculate")).toBe("acalculate");
  });
  it("removes mark tags anywhere", () => {
    const base = normalizeQuestion("Explain osmosis. Give an example.");
    for (const t of ["[10 marks]", "(5 marks)", "[1 mark]", "(10 mks)", "[Total: 20 marks]", "(4 pts)"])
      expect(normalizeQuestion(`Explain osmosis. ${t} Give an example. ${t}`), t).toBe(base);
    // a number in brackets that is not a mark tag stays
    expect(normalizeQuestion("Use (10 g) of salt")).toBe("use10gofsalt");
  });
  it("keeps letters/digits of all scripts and applies NFKC", () => {
    expect(normalizeQuestion("Ｃａｌｃｕｌａｔｅ ①")).toBe("calculate1");
    expect(normalizeQuestion("Ìbéèrè: Kí ni H₂O?")).toBe("ìbéèrèkínih2o");
    expect(normalizeQuestion("硫酸の濃度は？")).toBe("硫酸の濃度は");
  });
  it("combine joins with '|' and drops empties", () => {
    expect(combineQuestions(["A?", "  ", "b."])).toBe("a|b");
  });
});

describe("splitQuestions / prepareQuestions", () => {
  it("splits the demo paper (numbered, with mark tags and Q3)", () => {
    const parts = splitQuestions(demoPaperText());
    expect(parts.length).toBe(3);
    expect(normalizeQuestion(parts[0]!)).toBe(normalizeQuestion(LAGOS1!));
    expect(normalizeQuestion(parts[1]!)).toBe(normalizeQuestion(LAGOS2!));
    expect(normalizeQuestion(parts[2]!)).toBe(normalizeQuestion(DEMO_LAGOS_Q3));
  });
  it("splits on Q1:/Q2: and on blank lines, and inline after a sentence end", () => {
    expect(splitQuestions("Q1: first question here.\nmore of it\nQ2: second one").length).toBe(2);
    expect(splitQuestions("first question\nstill first\n\nsecond question").length).toBe(2);
    expect(splitQuestions(`${LAGOS1} ${LAGOS2}`).length).toBe(2);
    expect(splitQuestions(`${unnumber(LAGOS1!)}\n2. ${unnumber(LAGOS2!)}`).length).toBe(2);
  });
  it("does not split sub-parts or decimals", () => {
    expect(splitQuestions("1. Calculate:\n(a) the mass\n(b) the volume of 2.5 dm3").length).toBe(1);
  });
  it("prepareQuestions: one box is split, extra questions dropped with a note", () => {
    const r = prepareQuestions([demoPaperText(), ""]);
    expect(r.error).toBeUndefined();
    expect(r.questions.length).toBe(2);
    expect(r.found).toBe(3);
    expect(r.note).toMatch(/first two/);
  });
  it("prepareQuestions: two boxes used as-is; one question is an error", () => {
    expect(prepareQuestions([LAGOS1!, LAGOS2!]).questions).toEqual([LAGOS1, LAGOS2]);
    expect(prepareQuestions([LAGOS1!, ""]).error).toMatch(/Only one question/);
    expect(prepareQuestions(["", " "]).error).toBeDefined();
  });
});

describe("deriveVariantKeypair (v2)", () => {
  it("same key for numbering, units, spacing, quotes, mark tags, one-box paste", async () => {
    const a = await pk([LAGOS1!, LAGOS2!]);
    // without "1." / "2."
    expect(await pk([unnumber(LAGOS1!), unnumber(LAGOS2!)])).toBe(a);
    // "Q1:" prefixes
    expect(await pk([`Q1: ${unnumber(LAGOS1!)}`, `Q2: ${unnumber(LAGOS2!)}`])).toBe(a);
    // cm^3 / dm^-3 typed in ASCII
    expect(await pk([asciiUnits(LAGOS1!), asciiUnits(LAGOS2!)])).toBe(a);
    // "cm 3" / "dm-3"
    expect(await pk([LAGOS1!.replace(/cm³/g, "cm 3").replace(/dm⁻³/g, "dm-3"), LAGOS2!.replace(/dm³/g, "dm 3")])).toBe(a);
    // extra / missing spaces and line breaks, upper case
    expect(await pk([LAGOS1!.replace(/ /g, "\n  ").toUpperCase(), LAGOS2!.replace(/ /g, "")])).toBe(a);
    // curly vs straight quotes
    const q = (s: string) => s.replace("Using three drops", "Using “three” drops");
    const qs = (s: string) => s.replace("Using three drops", 'Using "three" drops');
    expect(await pk([q(LAGOS1!), LAGOS2!])).toBe(await pk([qs(LAGOS1!), LAGOS2!]));
    expect(await pk([q(LAGOS1!), LAGOS2!])).toBe(a);
    // "[10 marks]" present
    expect(await pk([`${LAGOS1} [10 marks]`, `${LAGOS2}\n[10 marks]`])).toBe(a);
    // both questions pasted into one box (via splitQuestions) vs two boxes
    const split = prepareQuestions([demoPaperText()]).questions;
    expect(await pk(split)).toBe(a);
    expect(await pk(prepareQuestions([`${LAGOS1}\n${LAGOS2}`]).questions)).toBe(a);
  });
  it("different key when a number, a word, order or count changes", async () => {
    const a = await pk([LAGOS1!, LAGOS2!]);
    expect(await pk([LAGOS1!.replace("18.40", "18.60"), LAGOS2!])).not.toBe(a);
    expect(await pk([LAGOS1!.replace("sodium", "potassium"), LAGOS2!])).not.toBe(a);
    expect(await pk([LAGOS1!, `${LAGOS2} The answer is 82.1%.`])).not.toBe(a);
    expect(await pk([LAGOS2!, LAGOS1!])).not.toBe(a);
    expect(await pk([LAGOS1!])).not.toBe(a);
    expect(await pk([LAGOS1!, LAGOS2!, DEMO_LAGOS_Q3])).not.toBe(a);
  });
  it("21.60 → 21.80 in the Abuja paper changes the key", async () => {
    const [q1, q2] = demoCentre("Abuja").questions;
    expect(await pk([q1.replace("21.60", "21.80"), q2], { centre: "Abuja" })).not.toBe(await pk([q1, q2], { centre: "Abuja" }));
  });
  it("depends on centre, salt and version", async () => {
    const base = await pk([LAGOS1!, LAGOS2!]);
    expect(await pk([LAGOS1!, LAGOS2!], { centre: "Abuja" })).not.toBe(base);
    expect(await pk([LAGOS1!, LAGOS2!], { centre: "  LAGOS " })).toBe(base);
    const other = salt.slice();
    other[0] = 99;
    expect(await pk([LAGOS1!, LAGOS2!], { salt: other })).not.toBe(base);
    const v1 = await deriveVariantKeypairV1({ questions: [LAGOS1!, LAGOS2!], salt, centre: "Lagos", params: FAST });
    expect(bytesToHex(v1.publicKey)).not.toBe(base);
    expect(DOMAIN_TAG).toBe("leak-alarm-v2");
  });
  it("signs verifiably and rejects bad salt", async () => {
    const kp = await deriveVariantKeypair({ questions: [LAGOS1!, LAGOS2!], salt, centre: "Kano", params: FAST });
    const msg = new Uint8Array(32).fill(7);
    const sig = kp.sign(msg);
    expect(sig.length).toBe(64);
    expect(Keypair.fromPublicKey(kp.publicKeyStrkey).verify(Buffer.from(msg), Buffer.from(sig))).toBe(true);
    await expect(deriveVariantKeypair({ questions: [LAGOS1!], salt: new Uint8Array(8), centre: "x" })).rejects.toThrow();
  });
  it("works with default params (argon2id 64 MB, t=3)", async () => {
    const kp = await deriveVariantKeypair({ questions: [LAGOS1!, LAGOS2!], salt, centre: "Lagos" });
    const again = await deriveVariantKeypair({ questions: prepareQuestions([demoPaperText()]).questions, salt, centre: "lagos" });
    expect(kp.publicKey.length).toBe(32);
    expect(bytesToHex(again.publicKey)).toBe(bytesToHex(kp.publicKey));
    expect(bytesToHex(kp.publicKey)).not.toBe(await pk([LAGOS1!, LAGOS2!]));
  }, 30_000);
});

describe("legacy v1 (frozen)", () => {
  it("v1 normalisation is unchanged", () => {
    expect(normalizeQuestionV1("  What’s the  “pH”—of HCl?! ")).toBe("whats the ph of hcl");
    expect(combineQuestionsV1(["A?", "  ", "b."])).toBe("a | b");
  });
  it("reproduces the on-chain Lagos key of legacy alarm #3 (default params)", async () => {
    const kp = await deriveVariantKeypairV1({
      questions: [LAGOS1!, LAGOS2!],
      salt: hexToBytes("8478ffbcd1d6d9961e4381002dc86b7f"),
      centre: "Lagos",
    });
    expect(bytesToHex(kp.publicKey)).toBe("531fdfc97b2dffb344acf361424e419582fe223933877171dade87f753700605");
  }, 30_000);
});

describe("estimateStrength (v2 text)", () => {
  it("weak when short", () => {
    const s = estimateStrength(["What is the pH of water?"]);
    expect(s.level).toBe("weak");
    expect(s.reasons.join(" ")).toMatch(/Too short/);
  });
  it("weak when few words even if long", () => {
    expect(estimateStrength(["Pneumonoultramicroscopicsilicovolcanoconiosis electroencephalographically"]).level).toBe("weak");
  });
  it("one question alone is not strong and asks for both", () => {
    const s = estimateStrength([LAGOS2!]);
    expect(s.level).toBe("ok");
    expect(s.reasons.join(" ")).toMatch(/Question 1 and Question 2/);
  });
  it("strong for the demo papers; numbering and units don't change the estimate", () => {
    for (const c of DEMO_CENTRES) expect(estimateStrength([...c.questions]).level).toBe("strong");
    expect(estimateStrength([unnumber(LAGOS1!), asciiUnits(LAGOS2!)]).chars).toBe(estimateStrength([LAGOS1!, LAGOS2!]).chars);
  });
});

describe("buildClaimAttempts", () => {
  it("v2 first, then legacy v1 layouts, de-duplicated", async () => {
    const { buildClaimAttempts } = await import("../src/index.js");
    const two = buildClaimAttempts([LAGOS1!, LAGOS2!]).attempts;
    expect(two.map((a) => a.version)).toEqual([2, 1]);
    const one = buildClaimAttempts([demoPaperText(), ""]).attempts;
    expect(one.map((a) => a.version)).toEqual([2, 1, 1, 1, 1, 1]);
    expect(one[2]!.questions.length).toBe(2);
    // the pasted legacy demo paper reproduces exactly what v1 issuers typed (two boxes, no mark tags)
    expect(one.some((a) => a.version === 1 && combineQuestionsV1(a.questions) === combineQuestionsV1([LAGOS1!, LAGOS2!]))).toBe(true);
    const single = buildClaimAttempts([LAGOS1!, ""]);
    expect(single.prepared.error).toBeDefined();
    expect(single.attempts.map((a) => a.version)).toEqual([1]);
  });
});
