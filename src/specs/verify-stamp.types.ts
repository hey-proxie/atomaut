/** The reading a verify stamp gives: its state, its reasons, and the repository it is about (`project`). */
export type VerifyReading = { state: "green" | "red" | "no-verify", reasons: string[], project: string };
