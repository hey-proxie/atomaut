/** One check the description decides: its `job`, the start of the `step`'s name when only that step of the job reads the description, and `add`, the words that say what to put in the description. */
export type BodyCheck = Readonly<{ job: string; step?: string; add: string }>;

/** The list: the body checks, and the jobs that only `follows` them, which fail when they do and are no cause of their own. */
export type BodyChecks = Readonly<{ checks: readonly BodyCheck[]; follows: readonly string[] }>;
