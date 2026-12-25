/** Where the round's plan folder is, and how many files it holds: an `amended` decision needs one. */
export type PlanFolder = Readonly<{ dir: string; files: number }>;

/** The fields of a stand-off decision file. */
export type DecisionFields = Readonly<{ decision?: unknown; reason?: unknown }>;
