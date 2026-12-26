/** A pull request as the code host reports it, field by field. */
export type PullRequestReport = Record<string, unknown>;

/** An order the work gate decided for a pull request, with the action it asks for when it has one. */
export type PrOrder = { session: string, cause: string, prompt: string, action?: { kind: string, pr: number } };
