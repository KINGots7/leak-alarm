import { describe, expect, it } from "vitest";
import { boundedLevenshtein, checkCentreWording, compareWording, tokenDiff } from "../src/index.js";
import { DEMO_CENTRES, demoCentre } from "../../../app/src/demo/demoData.js";

const lagos = [...demoCentre("Lagos").questions];

describe("boundedLevenshtein", () => {
  it("matches the exact distance up to the cap", () => {
    expect(boundedLevenshtein("kitten", "sitting", 8)).toBe(3);
    expect(boundedLevenshtein("abc", "abc", 8)).toBe(0);
    expect(boundedLevenshtein("", "abcd", 8)).toBe(4);
    expect(boundedLevenshtein("a".repeat(50), "b".repeat(50), 8)).toBe(9);
    expect(boundedLevenshtein("abcdefghij", "abcdefghij" + "x".repeat(20), 8)).toBe(9);
  });
});

describe("tokenDiff", () => {
  it("counts differing tokens and runs", () => {
    const d = tokenDiff(["a", "b", "c", "d"], ["a", "x", "c", "y"]);
    expect(d.onlyA).toEqual(["b", "d"]);
    expect(d.onlyB).toEqual(["x", "y"]);
    expect(d.runs).toBe(2);
  });
});

describe("compareWording", () => {
  it("identical wording (after v2 normalisation) is identical", () => {
    const c = compareWording(lagos, [lagos[0]!.replace("1. ", "Q1: ").replace(/cm³/g, "cm^3"), `${lagos[1]} [10 marks]`]);
    expect(c.identical).toBe(true);
    expect(checkCentreWording([{ questions: lagos }, { questions: [...lagos] }])[0]?.kind).toBe("identical");
  });
  it("differing by one 3-digit number is similar (warn)", () => {
    const c = compareWording(lagos, [lagos[0]!.replace("0.120", "0.150"), lagos[1]!]);
    expect(c.identical).toBe(false);
    expect(c.similar).toBe(true);
  });
  it("two short changed tokens far apart are still similar", () => {
    const b = [lagos[0]!.replace("20.0", "30.0").replace("18.40", "18.90"), lagos[1]!.replace("15.0", "25.0")];
    expect(compareWording(lagos, [b[0]!, lagos[1]!]).similar).toBe(true);
  });
  it("a rephrased sentence plus different numbers is ok", () => {
    const b = [
      lagos[0]!.replace("Using three drops of methyl orange as indicator, a student titrated", "A student titrated, with methyl orange as the indicator,").replace("20.0", "22.5"),
      lagos[1]!,
    ];
    const c = compareWording(lagos, b);
    expect(c.similar).toBe(false);
    expect(c.identical).toBe(false);
  });
  it("the demo centres' wording is ok", () => {
    expect(checkCentreWording(DEMO_CENTRES.map((c) => ({ questions: [...c.questions] })))).toEqual([]);
  });
});
