/** `read` is one placeholder as written, `{{unit:x.state}}`; the step happened when what it reads is, or contains, `expected` */
export type Verify = { read: string; compare: "is" | "contains"; expected: string };

/** One step of a procedure, with the check that shows it happened, when there is one. */
export type Step = { text: string; verify: Verify | null };

/** A procedure brief: its steps, and the line that says what they unblock. */
export type Walk = { steps: Step[]; unblocks: string };

/** The procedure a brief carries, or why it cannot be read. */
export type WalkReading = { walk: Walk | null; problem: string | null; };

/** The steps a brief lists, or why they cannot be read. */
export type StepsReading = { steps: Step[]; problem: string | null; };

/** What one line of a `Steps:` list does: it is taken, the list ends, or it cannot be read. */
export type StepLineOutcome = "taken" | "end" | { problem: string };

/** The check a `Verify:` line gives, or why it is not one. */
export type VerifyReading = { verify: Verify | null; problem: string | null; };
