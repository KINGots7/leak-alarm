import { describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-base";
import { Buffer } from "buffer";
import {
  bytesToHex,
  combineQuestions,
  deriveVariantKeypair,
  estimateStrength,
  hexToBytes,
  normalizeQuestion,
} from "../src/index.js";

const FAST = { memorySize: 256, iterations: 1 };
const salt = hexToBytes("000102030405060708090a0b0c0d0e0f");
const Q1 =
  "A 25.0 cm3 sample of sodium hydroxide solution was titrated against 0.100 mol/dm3 hydrochloric acid; the mean titre was 22.40 cm3. Calculate the concentration of the alkali.";
const Q2 = "Calculate the mass of calcium oxide formed when 12.5 g of calcium carbonate is heated strongly.";

const pk = async (questions: string[], opts: { centre?: string; salt?: Uint8Array } = {}) =>
  bytesToHex(
    (await deriveVariantKeypair({ questions, salt: opts.salt ?? salt, centre: opts.centre ?? "Lagos", params: FAST }))
      .publicKey,
  );

describe("normalizeQuestion", () => {
  it("folds case, spacing, punctuation, curly quotes and dashes", () => {
    expect(normalizeQuestion("  What’s the  “pH”—of HCl?! ")).toBe("whats the ph of hcl");
    expect(normalizeQuestion("What's the \"pH\" - of hcl")).toBe("whats the ph of hcl");
  });
  it("keeps letters/digits of all scripts and applies NFKC", () => {
    expect(normalizeQuestion("Ｃａｌｃｕｌａｔｅ ①")).toBe("calculate 1");
    expect(normalizeQuestion("Ìbéèrè: Kí ni H₂O?")).toBe("ìbéèrè kí ni h2o");
    expect(normalizeQuestion("硫酸の濃度は？")).toBe("硫酸の濃度は");
  });
  it("combine drops empties and joins with ' | '", () => {
    expect(combineQuestions(["A?", "  ", "b."])).toBe("a | b");
  });
});

describe("deriveVariantKeypair", () => {
  it("is insensitive to case/spacing/punctuation/curly quotes", async () => {
    const a = await pk([Q1, Q2]);
    const b = await pk([
      `  ${Q1.toUpperCase().replace(/;/g, ",").replace(/ /g, "   ")}`,
      Q2.replace("Calculate", "“Calculate”").replace(".", " !"),
    ]);
    expect(b).toBe(a);
  });
  it("changes when a real word changes", async () => {
    expect(await pk([Q1, Q2.replace("12.5 g", "15.0 g")])).not.toBe(await pk([Q1, Q2]));
    expect(await pk([Q1.replace("sodium", "potassium"), Q2])).not.toBe(await pk([Q1, Q2]));
  });
  it("depends on centre and salt", async () => {
    const base = await pk([Q1]);
    expect(await pk([Q1], { centre: "Abuja" })).not.toBe(base);
    expect(await pk([Q1], { centre: "  LAGOS " })).toBe(base);
    const other = salt.slice();
    other[0] = 99;
    expect(await pk([Q1], { salt: other })).not.toBe(base);
  });
  it("question order matters", async () => {
    expect(await pk([Q2, Q1])).not.toBe(await pk([Q1, Q2]));
  });
  it("signs verifiably and rejects bad salt", async () => {
    const kp = await deriveVariantKeypair({ questions: [Q1], salt, centre: "Kano", params: FAST });
    const msg = new Uint8Array(32).fill(7);
    const sig = kp.sign(msg);
    expect(sig.length).toBe(64);
    expect(Keypair.fromPublicKey(kp.publicKeyStrkey).verify(Buffer.from(msg), Buffer.from(sig))).toBe(true);
    await expect(deriveVariantKeypair({ questions: [Q1], salt: new Uint8Array(8), centre: "x" })).rejects.toThrow();
  });
  it("works with default params (argon2id 64 MB, t=3)", async () => {
    const kp = await deriveVariantKeypair({ questions: [Q1, Q2], salt, centre: "Lagos" });
    const again = await deriveVariantKeypair({ questions: [Q1.toLowerCase(), Q2], salt, centre: "lagos" });
    expect(kp.publicKey.length).toBe(32);
    expect(bytesToHex(again.publicKey)).toBe(bytesToHex(kp.publicKey));
    expect(bytesToHex(kp.publicKey)).not.toBe(await pk([Q1, Q2]));
  }, 30_000);
});

describe("estimateStrength", () => {
  it("weak when short", () => {
    const s = estimateStrength(["What is the pH of water?"]);
    expect(s.level).toBe("weak");
    expect(s.reasons.join(" ")).toMatch(/Too short/);
  });
  it("weak when few words even if long", () => {
    expect(estimateStrength(["Pneumonoultramicroscopicsilicovolcanoconiosis electroencephalographically"]).level).toBe(
      "weak",
    );
  });
  it("ok for one decent question", () => {
    expect(estimateStrength([Q2]).level).toBe("ok");
  });
  it("strong for two long specific questions", () => {
    const s = estimateStrength([Q1, Q2]);
    expect(s.level).toBe("strong");
    expect(s.bits).toBeGreaterThanOrEqual(160);
  });
});
