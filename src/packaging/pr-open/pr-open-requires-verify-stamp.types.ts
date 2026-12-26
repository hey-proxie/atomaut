/** One order the gate decided for a pull request, as `decide` returns it: who is woken, why, and the action it takes. */
export type Order = { session: string, cause: string, causeKey: string, prompt: string, action?: { kind: string, pr: number, repo?: string } };

/** The settings of one `pr-open create` in the verify-stamp tests: whether it is a draft, and the exit status of the body's acceptance. */
export type StampOpenSettings = { draft: boolean, acceptance?: number };
