/** The paths each step section of a ticket's plans lists, by step number, as `stepPathsOf` reads them. */
export type StepPaths = Readonly<Record<string, readonly string[]>>;

/** The text one pull request's Region is read from, and the plan step it is the paths of, or null when it is the whole ticket's. */
export type StepRegion = Readonly<{ regionText: string; step: number | null }>;

/** A description, and the step paths of its plan, whose Region stays the whole ticket's. */
export type WholeCase = Readonly<{ name: string; body: string; stepPaths?: StepPaths }>;
