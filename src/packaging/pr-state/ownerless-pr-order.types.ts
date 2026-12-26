/** An order `decide` gives: the session it is addressed to, the cause, the subject, the key of the cause and the prompt the session reads. */
export type Order = { session: string; cause: string; subject?: string; causeKey: string; prompt: string };

/** A pull request as a test builds it: the fields `decide` reads, free-form for each case. */
export type PullRequestFixture = Record<string, unknown>;

/** The ownerless-ask switch of one `decide` call, and whether pull request owner routing runs with it (on by default). */
export type OwnerlessAskSwitch = { ownerlessAsk: boolean; prOwnerRouting?: boolean };
