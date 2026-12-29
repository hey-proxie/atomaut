/** The hand-written executive summary of an edition: its text. */
export type EditionSummary = { text: string; };

/** One arm of the scaling measurement, as the gate printed it in JSON. */
export type ArmReading = { medianSeconds: number; iqrSeconds: number };
