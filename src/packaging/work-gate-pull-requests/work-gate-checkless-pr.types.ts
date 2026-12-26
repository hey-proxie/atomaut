/** An order the gate makes about a pull request, as these tests read it. */
export type PullRequestOrder = { session: string, fallback?: string, fallbackPrompt?: string, cause: string, causeKey: string, prompt: string };

/** One named assertion made on the order a pull request in a keyed repository gets. */
export type KeyedRepositoryCheck = { name: string; check: (order: PullRequestOrder) => void };
