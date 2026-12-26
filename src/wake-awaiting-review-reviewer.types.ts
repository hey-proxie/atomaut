/** The order a gate gives for a pull request: the session it is for, the cause, and the key that names it. */
export type GateOrder = { session: string, cause: string, causeKey: string };
/** A pull request as the GitHub reading gives it, field by field. */
export type PullRequest = Record<string, unknown>;
/** One entry of the reviewer population: the repository's name, the pull request, and the reviewer seat it is for. */
export type ReviewerPopulationEntry = { name: string, pr: PullRequest, seat: string };
