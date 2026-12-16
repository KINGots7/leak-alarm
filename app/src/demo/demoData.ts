/**
 * Demo exam content shared by the in-browser demo and scripts/seed.ts.
 * The same two CHM101 questions are worded slightly differently per centre
 * (numbers, word order), so a leaked copy reveals which centre it came from.
 *
 * These questions are PUBLIC (they are in this repo), so any alarm made with
 * them is claimable by anyone who reads the source. That is the point of the demo.
 */
export interface DemoCentre {
  centre: string;
  questions: [string, string];
}

export const DEMO_EXAM_LABEL = "Demo University CHM101 Final (demo)";
export const SEED_EXAM_LABEL = "Demo University CHM101 Final";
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

export function demoCentre(name: string): DemoCentre {
  const c = DEMO_CENTRES.find((x) => x.centre === name);
  if (!c) throw new Error(`unknown demo centre ${name}`);
  return c;
}
