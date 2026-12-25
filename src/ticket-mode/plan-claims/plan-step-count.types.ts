/** The state of a scan of a plan for its step count: the highest step number, the heading level of the steps section, and whether the line is in a fence. */
export type PlanScan = { highest: number; stepsLevel: number | null; fenced: boolean };

/** The steps reading a heading leaves: the highest step number and the heading level of the steps section. */
export type StepsReading = Readonly<{ highest: number; stepsLevel: number | null }>;
