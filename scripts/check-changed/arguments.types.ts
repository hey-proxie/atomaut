/**
 * The types of `arguments.ts`.
 */

/** The arguments of a run the CLI takes: whether it only plans, and the `--base` and `--fresh` it was given. */
export type CheckArguments = { plan: boolean; base?: string; fresh?: true };

/** What a plan is made with: the base it is made against, and whether it reuses no pass. */
export type PlanOptions = { base?: string; fresh?: true };
