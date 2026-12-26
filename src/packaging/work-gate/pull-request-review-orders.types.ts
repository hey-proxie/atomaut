/** A gate order that may carry a pull-request action, as the draft-verdict tests read it: its cause and the action. */
export type ActionOrder = { cause: string; action?: { kind: string; pr: number } };

/** A gate order seen by its cause and an action of unknown shape, as the unattributed-verdict tests read it. */
export type CauseWithOptionalAction = { cause: string; action?: unknown };

/** A gate order seen only by its optional action, which the gate must leave unset. */
export type OptionalActionOrder = { action?: unknown };

/** A labelled pull request for the refusal tests: its number, the session its label names, its decision and the commit a refusal was written at. */
export type LabelledPullRequest = { prNumber: number; session: string; decision: string; refusedAt?: string };
