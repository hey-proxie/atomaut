import type { Ticket } from "../ticket-source/source.ts";
import type { Outcome } from "../queue/queue-entries-and-outcomes.ts";
import type { ProposedEdit } from "../queue/queue-entries-and-outcomes.ts";
import type { PushCheck } from "./pool-push-check.types.ts";
import type { EditOutcome } from "./index.types.ts";
import type { HandedBackOutcome } from "./plan-attach.types.ts";

/** A run's outcome that the board ends on a repository it names, as a `wrong-repo` outcome. */
export type WrongRepositoryOutcome = Extract<Outcome, { kind: "wrong-repo" }>;

/** A worker's hand-back on lost push access, with the checkouts whose push the board tests. */
export type LostPushHandBack = Readonly<{ outcome: HandedBackOutcome; checkouts: readonly string[] }>;

/** A lost-push hand-back held while the board tests it, with the run's place name it is held under. */
export type HeldLostPush = Readonly<{ outcome: HandedBackOutcome; checkouts: readonly string[]; name: string }>;

/** A checked push, which is not unchecked: all its pushes worked, or one failed with git's error. */
export type CheckedPush = Exclude<PushCheck, { unchecked: true }>;

/** The end of a checked lost-push hand-back: the outcome, the check and whether the worker was woken. */
export type CheckedPushEnd = Readonly<{ outcome: HandedBackOutcome; checked: CheckedPush; woken: boolean }>;

/** A lost-push hand-back whose pull request is queued for merging or merged, and the pull request's address when the board knows it. */
export type PullSettling = Readonly<{ outcome: HandedBackOutcome; state: "queued" | "merged"; url: string | undefined }>;

/** A worker's proposed edit to its ticket's text, with the outcome it came with. */
export type ProposedEditOutcome = Readonly<{ outcome: EditOutcome; edit: ProposedEdit }>;

/** A proposed edit ready to settle: its outcome, the edit, the ticket's key, the ticket as read, and the failure of the read. */
export type SettledEdit = Readonly<{ outcome: EditOutcome; edit: ProposedEdit; key: string; base: Ticket | null; failure: ReadFailure | null }>;

/** The failure of a tracker read, with the error it threw. */
export type ReadFailure = Readonly<{ err: unknown }>;

/** A ticket as the tracker read it once, or the failure of the read. */
export type TicketOnce = Readonly<{ base: Ticket | null; failure: ReadFailure | null }>;

/** A planner's round that is settled: what it is called, how its decision is read, and how the decision is recorded on the run. */
export type PlannerSettling<Decided> = Readonly<{ what: string; decide: () => Promise<Readonly<{ decided: Decided } | { refused: string }>>; record: (key: string, decided: Decided) => void }>;

/** What a failed background settling is said as, given its error. */
export type Say = (error: unknown) => void;

/** A planner's round that left no decision the board can take: its name and the reason it was refused. */
export type UndecidedRound = Readonly<{ what: string; refused: string }>;
