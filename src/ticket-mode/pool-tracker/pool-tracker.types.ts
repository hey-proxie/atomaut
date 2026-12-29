import type { PoolContext } from "../pool/pool-context.ts";

/** The tracker's complete function of the source, as the board calls it. */
export type CompleteFunction = NonNullable<PoolContext["source"]["complete"]>;

/** The tracker's stateTypes function of the source, as the board calls it. */
export type StateTypesFunction = NonNullable<PoolContext["source"]["stateTypes"]>;

/** Notes of a run's pull requests, by the pull request's address. */
export type Notes = Readonly<Record<string, string>>;

/** The request to complete a ticket on the tracker, with the comment to post on it. */
export type CompletionWrite = { context: PoolContext; key: string; complete: CompleteFunction; comment: string };

/** Says once for a pass that the code host cannot restack a stacked pull request. */
export type RestackSayer = () => void;
