/** One thing worth a person's eye: which figure, and a sentence that says what it reads. */
export type HealthFlag = Readonly<{ figure: "loop" | "calls" | "watchdog" | "reviewers"; text: string }>;
