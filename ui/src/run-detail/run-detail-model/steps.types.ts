/** How a planned step is marked: the one the worker is on, the ones after it, and the ones it has passed. */
export type StepMark = "now" | "next" | "done";

/** One row of a run's steps: its number, its words, and how it is marked. */
export type StepRow = Readonly<{ n: number; text: string; mark: StepMark }>;

/** How far a run has got: the last step it has passed, and the step it is working on now, if any. */
export type Progress = Readonly<{ passed: number; working: number | undefined }>;
