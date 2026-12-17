import { describe, expect, it } from "vitest";
import { buildClaimAttempts, deriveVariantKeypairVersioned, hexToBytes, type NormalizationVersion } from "@leak-alarm/keyderive";
import { matchVariants, matchingIndices, type MatchAttempt, type MatchVariant } from "../src/index.js";

const FAST = { memorySize: 256, iterations: 1 };
const salt = hexToBytes("0f0e0d0c0b0a09080706050403020100");
const papers: Record<string, [string, string]> = {
  Abuja: ["1. A student pipetted 25.0 cm³ of sodium hydroxide into a flask and titrated it.", "2. When 12.5 g of calcium carbonate was heated, 4.84 g of gas was released."],
  Lagos: ["1. Using methyl orange, a student titrated 20.0 cm³ of sodium hydroxide solution.", "2. A 15.0 g sample of calcium carbonate was heated and 6.16 g of gas was given off."],
  Kano: ["1. A student titrated 25.0 cm³ of potassium hydroxide with phenolphthalein.", "2. State the volume of gas given off when 10.0 g of calcium carbonate is heated."],
};
const derive = async (version: NormalizationVersion, questions: string[], centre: string) =>
  (await deriveVariantKeypairVersioned(version, { questions, salt, centre, params: FAST })).publicKey;
const variantsFor = async (version: NormalizationVersion, order: string[]): Promise<MatchVariant[]> =>
  Promise.all(order.map(async (c) => ({ centre: c, pubkey: await derive(version, papers[c]!, c) })));
const deriveFn = (a: MatchAttempt<NormalizationVersion>, centre: string) => derive(a.version, a.questions, centre);

describe("matchVariants", () => {
  it("returns the index of the variant whose stored key matches, whatever the list order", async () => {
    const variants = await variantsFor(2, ["Kano", "Abuja", "Lagos"]);
    const seen: number[] = [];
    const r = await matchVariants(variants, [{ version: 2, questions: ["Using methyl orange, a student titrated 20.0 cm^3 of sodium hydroxide solution", papers.Lagos[1]] }], deriveFn, (_a, i) => seen.push(i));
    expect(r).toMatchObject({ status: "match", index: 2 });
    expect(seen).toEqual([0, 1, 2]); // every variant is derived, no early exit
  });
  it("no match for a wrong number", async () => {
    const variants = await variantsFor(2, ["Abuja", "Lagos"]);
    const r = await matchVariants(variants, [{ version: 2, questions: [papers.Lagos[0].replace("20.0", "21.0"), papers.Lagos[1]] }], deriveFn);
    expect(r.status).toBe("none");
  });
  it("reports more than one matching variant as ambiguous", async () => {
    const lagos = await derive(2, papers.Lagos, "Lagos");
    const variants: MatchVariant[] = [
      { centre: "Lagos", pubkey: lagos },
      { centre: "Lagos", pubkey: lagos },
    ];
    const r = await matchVariants(variants, [{ version: 2, questions: [...papers.Lagos] }], deriveFn);
    expect(r).toMatchObject({ status: "ambiguous", indices: [0, 1] });
  });
  it("falls back to legacy v1 attempts when v2 finds nothing", async () => {
    const variants = await variantsFor(1, ["Abuja", "Lagos", "Kano"]);
    const attempts: MatchAttempt<NormalizationVersion>[] = [
      { version: 2, questions: [...papers.Kano] },
      { version: 1, questions: [...papers.Kano] },
    ];
    const r = await matchVariants(variants, attempts, deriveFn);
    expect(r).toMatchObject({ status: "match", index: 2, attempt: { version: 1 } });
  });
  it("tries every buildClaimAttempts attempt (incl. spaced x → ×) against every variant", async () => {
    const printed: [string, string] = [
      "1. For an ideal gas the product n × R × T is constant at fixed pressure. Explain each symbol.",
      "2. Rearrange V = n × R × T ÷ P to make T the subject, then find T when V = 24 and P = 2.",
    ];
    const order = ["Abuja", "Gas", "Kano"];
    const variants: MatchVariant[] = await Promise.all(
      order.map(async (c) => ({ centre: c, pubkey: await derive(2, c === "Gas" ? printed : papers[c]!, c) })),
    );
    const { attempts } = buildClaimAttempts(printed.map((q) => q.replace(/×/g, "x")));
    expect(attempts.filter((a) => a.version === 2).length).toBe(2);
    const seen: string[] = [];
    const r = await matchVariants(variants, attempts, deriveFn, (a, i) => seen.push(`${a}:${i}`));
    expect(r).toMatchObject({ status: "match", index: 1, attempt: { label: "v2 (N→₦, x→×, spaced x→×)" } });
    expect(seen).toEqual(["0:0", "0:1", "0:2", "1:0", "1:1", "1:2"]);
  });
  it("matchingIndices compares bytes per index", () => {
    const a = new Uint8Array([1, 2]);
    const b = new Uint8Array([1, 3]);
    expect(matchingIndices([{ centre: "x", pubkey: a }, { centre: "y", pubkey: b }], [b, b])).toEqual([1]);
    expect(() => matchingIndices([{ centre: "x", pubkey: a }], [])).toThrow();
  });
});
