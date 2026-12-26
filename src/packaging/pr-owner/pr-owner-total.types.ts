/** A pull request's fields as the gate reads them in these tests, with the fields a case overrides. */
export type PullRequestFields = Record<string, unknown>;

/** One order a tick builds, as these tests read it: its cause, the session it is for, its dedupe key and its prompt. */
export type Order = { cause: string, session: string, causeKey: string, prompt: string };
