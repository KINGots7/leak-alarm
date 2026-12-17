/**
 * Demo exam content shared by the in-browser demo and the scripts.
 * Policy: a paper is identified by its FIRST TWO questions. Each centre's
 * Question 1 and Question 2 differ in numbers AND sentence structure, so a
 * leaked copy reveals which centre it came from and passes the similarity check.
 *
 * Do NOT edit the question strings: legacy (v1) alarms were derived from them
 * exactly as written, including the "1. " / "2. " prefixes.
 *
 * These questions are PUBLIC (they are in this repo), so any alarm made with
 * them is claimable by anyone who reads the source. That is the point of the demo.
 */
export interface DemoCentre {
  centre: string;
  questions: [string, string];
}

export const DEMO_EXAM_LABEL = "Demo University CHM101 Final (demo)";
/** Label of the v1 seed (legacy alarm #3). */
export const SEED_EXAM_LABEL_V1 = "Demo University CHM101 Final";
export const SEED_EXAM_LABEL = "Demo University CHM101 Final (v2)";
export const DEMO_REWARD_XLM = "50";
export const DEMO_LEAKED_CENTRE = "Lagos";

export const DEMO_CENTRES: DemoCentre[] = [
  {
    centre: "Abuja",
    questions: [
      "1. A student pipetted 25.0 cm³ of sodium hydroxide solution of unknown concentration into a conical flask, added three drops of phenolphthalein, and titrated it against 0.100 mol dm⁻³ hydrochloric acid. The mean of three concordant titres was 21.60 cm³. Write a balanced equation for the reaction and calculate the concentration of the sodium hydroxide solution in mol dm⁻³ and in g dm⁻³.",
      "2. When 12.5 g of impure calcium carbonate was heated strongly to constant mass, 4.84 g of carbon dioxide was released. Calculate the percentage purity of the calcium carbonate sample, and state the volume the gas would occupy at room temperature and pressure (molar volume 24.0 dm³).",
    ],
  },
  {
    centre: "Lagos",
    questions: [
      "1. Using three drops of methyl orange as indicator, a student titrated 20.0 cm³ of sodium hydroxide solution of unknown concentration against 0.120 mol dm⁻³ hydrochloric acid in a burette. The mean of three concordant titres was 18.40 cm³. Write a balanced equation for the reaction and calculate the concentration of the sodium hydroxide solution in mol dm⁻³ and in g dm⁻³.",
      "2. A 15.0 g sample of impure calcium carbonate was heated strongly to constant mass and 6.16 g of carbon dioxide was given off. Calculate the percentage purity of the calcium carbonate sample, and state the volume the gas would occupy at room temperature and pressure (molar volume 24.0 dm³).",
    ],
  },
  {
    centre: "Kano",
    questions: [
      "1. A student titrated 25.0 cm³ of potassium hydroxide solution of unknown concentration, with phenolphthalein as indicator, against 0.0950 mol dm⁻³ hydrochloric acid. The mean of three concordant titres was 23.80 cm³. Write a balanced equation for the reaction and calculate the concentration of the potassium hydroxide solution in mol dm⁻³ and in g dm⁻³.",
      "2. When 10.0 g of impure calcium carbonate was heated strongly to constant mass, 4.18 g of carbon dioxide was released. State the volume the gas would occupy at room temperature and pressure (molar volume 24.0 dm³), and calculate the percentage purity of the calcium carbonate sample.",
    ],
  },
];

/** Question 3 of the Lagos paper. It is printed on the paper but NOT part of the key (first two only). */
export const DEMO_LAGOS_Q3 =
  "3. Name the two products formed when dilute ethanoic acid reacts with magnesium ribbon, and write a balanced equation for the reaction.";

/** Header lines printed above Question 1 on the demo paper (not part of any key). */
export const DEMO_PAPER_HEADER: readonly string[] = [
  "DEMO UNIVERSITY",
  "FACULTY OF SCIENCE · DEPARTMENT OF CHEMISTRY",
  "CHM101: GENERAL CHEMISTRY I",
  "FINAL EXAMINATION · FIRST SEMESTER",
  "Time allowed: 2 hours",
  "Paper code: CHM101-F",
  "Answer ALL questions. Show all working.",
  "Relative atomic masses: H = 1, C = 12, O = 16, Na = 23, K = 39, Ca = 40, Cl = 35.5",
  "SECTION A",
];
/** Footer and centre stamp printed below the questions on the leaked Lagos paper. */
export const DEMO_PAPER_FOOTER: readonly string[] = ["Page 1 of 4 · DO NOT TURN OVER UNTIL INSTRUCTED", "LAGOS", "CENTRE"];

/**
 * Every line of text on the leaked Lagos photo (app/public/demo/leaked-paper-lagos.svg),
 * top to bottom, with its line breaks: header, numbers on their own lines, wrapped
 * question text, mark tags, footer and the "LAGOS CENTRE" stamp.
 */
export const DEMO_LAGOS_FULL_PAPER_TEXT = [
  ...DEMO_PAPER_HEADER,
  "1.",
  "Using three drops of methyl orange as indicator, a student titrated 20.0",
  "cm³ of sodium hydroxide solution of unknown concentration against 0.120 mol",
  "dm⁻³ hydrochloric acid in a burette. The mean of three concordant titres was",
  "18.40 cm³. Write a balanced equation for the reaction and calculate the",
  "concentration of the sodium hydroxide solution in mol dm⁻³ and in g dm⁻³.",
  "[10 marks]",
  "2.",
  "A 15.0 g sample of impure calcium carbonate was heated strongly to constant",
  "mass and 6.16 g of carbon dioxide was given off. Calculate the percentage",
  "purity of the calcium carbonate sample, and state the volume the gas would",
  "occupy at room temperature and pressure (molar volume 24.0 dm³).",
  "[10 marks]",
  "3.",
  "Name the two products formed when dilute ethanoic acid reacts with",
  "magnesium ribbon, and write a balanced equation for the reaction.",
  "[5 marks]",
  ...DEMO_PAPER_FOOTER,
].join("\n");

/** The leaked Lagos paper as plain text, as printed: header, numbering, mark tags, all three questions, footer. */
export function demoPaperText(): string {
  const [q1, q2] = demoCentre(DEMO_LEAKED_CENTRE).questions;
  return [
    ...DEMO_PAPER_HEADER,
    "",
    q1,
    "[10 marks]",
    "",
    q2,
    "[10 marks]",
    "",
    DEMO_LAGOS_Q3,
    "[5 marks]",
    "",
    ...DEMO_PAPER_FOOTER,
  ].join("\n");
}

export function demoCentre(name: string): DemoCentre {
  const c = DEMO_CENTRES.find((x) => x.centre === name);
  if (!c) throw new Error(`unknown demo centre ${name}`);
  return c;
}
