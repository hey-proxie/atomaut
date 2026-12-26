/** One cell of the cross product: the seven dimensions a pull request is built from, and the pull request itself. */
export type Cell = { pr: Record<string, unknown>; isDraft: boolean; mergeState: string | undefined;
  checks: "none" | "pending" | "green" | "red"; review: string | undefined; held: boolean; armed: boolean; labelled: boolean };

/** A stall order as `decide` returns it: the session woken, the cause it is filed under, the prompt it carries and the key that stops a repeat. */
export type Order = { session: string, cause: string, prompt: string, causeKey: string };

/** One stalled pull request as `stalledPrFacts` reports it: the reason it is stalled. */
export type StalledPrFact = { reason: string };
