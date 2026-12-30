import type { declineRow } from "../claim-writes/claim-release-and-decline.ts";

/** A conflict a worker found: the row, the tracker it is in (empty when the first), and what was found instead of the recorded verdict. */
export type Finding = { issueNumber: number; key: string; found: string; };

/** A decline that was made, as `declineRow` reports it. */
export type DeclinedRow = Extract<ReturnType<typeof declineRow>, { declined: true; }>;

/** What `declineOutcome` is told about a decline: its result, the row's name in the report, and the session that owes an answer. */
export type DeclineOutcomeInput = { result: DeclinedRow; name: string; answer?: string; };

/** The release flags a decline reads from its arguments. */
export type ReleaseFlags = { keepWorktree: boolean; predecessorGone: boolean; answer: string | undefined; };

/** A release flag list that is malformed, and why. */
export type ReleaseFlagsRefusal = { refusal: string; };
