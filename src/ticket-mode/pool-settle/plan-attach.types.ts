import type { Narrowing } from "../narrowed-lines/narrowed-lines.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Move } from "../pool-ticket-text/after-merge-move.types.ts";
import type { Outcome } from "../queue/queue-entries-and-outcomes.ts";
import type { TicketRead } from "../ticket-source/ticket-read.types.ts";

/** A plan attach that failed: the error it threw, how the failure is worded for a person, where the run's files are, and what is done when the board gives the attach up. */
export type AttachFailure = Readonly<{ err: unknown; failed: string; files: string; giveUp: (given: GivenUp) => void }>;

/** Why the board gave up on a plan attach: the `reason` a parked card shows, and `why` in the tracker's words, for the brief of a fresh planner (A11-492). */
export type GivenUp = Readonly<{ reason: string; why: string }>;

/** A plan attach that failed on its try `failures` in a row, with the run's place `name` and the `err` it threw. */
export type FailedAttach = Readonly<{ err: unknown; name: string; failures: number }>;

/**
 * How a batch member whose plan was not attached is handed back: the `outcome` its card ends on, and `replan` when the board gives its ticket a fresh planning run of its own first, briefed with that outcome's reason (A11-492):
 * a member that wrote nothing, left a folder or file that is not plain, or whose plan the board or the tracker refused. A question, a stated conflict with a person's decision and a tracker that takes no plans are a person's.
 */

export type HandBack = Readonly<{ outcome: HandedBackOutcome; replan?: true }>;

/** The outcome a planning run's ticket is handed back to a person on. */
export type HandedBackOutcome = Extract<Outcome, { kind: "needs-human" }>;

/** The files a planning run left to attach, the Before-merge lines the plan moves to After merge and the lines it narrows. */
export type MovedFiles = Readonly<{ files: string[]; moves: Move[]; narrowings: Narrowing[] }>;

/** The plan folder an attach takes its files from, what the plan's narrowings are held to before it, and whether a plan refused there is one a retry can attach (HEY-589). */
export type CheckedAttach = Readonly<{ directory: string; check: (context: PoolContext, key: string, narrowings: readonly Narrowing[]) => Promise<HandedBackOutcome | null>; isHeldWhenRefused: boolean }>;

/** An attach of the plan `found` in the folder `dir` of the ticket `key`, read as `read` says. */
export type MovedPlanAt = Readonly<{ key: string; dir: string; found: MovedFiles; read: TicketRead | undefined }>;

/** The attach of the plan `found` of the ticket `key`, recorded as `read` says. */
export type RecordedMovedPlan = Readonly<{ key: string; found: MovedFiles; read: TicketRead | undefined }>;
