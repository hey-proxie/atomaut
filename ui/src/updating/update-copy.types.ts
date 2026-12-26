/** Where a step of the Updating card stands: done, under way, or next. */
export type StepState = "done" | "now" | "next";

/** One step of the Updating card: its words and where it stands. */
export type Step = Readonly<{ text: string; state: StepState }>;

/** What the card says. `slowNote` is shown on Slow only, and `backLink` on Back only. */
export type Screen = Readonly<{ title: string; sub: string; steps: readonly Step[]; runsNote: string; working: boolean; slowNote: boolean; backLink: boolean }>;
