import type { ReviewClosing, ReviewStep } from "../../plugins/contracts/reviewer.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { ReviewState } from "../reviewer-port/reviewer-port.ts";

/** The parts of a review brief that come from the ticket: its Done-when, its decisions and the plan's, its closed work, and the step judged. */
export type TicketPart = Readonly<{ doneWhen: string | null; decisions: string | null; planned: string | null; closedWork: string | null; step: ReviewStep | null; authorModels: readonly string[] }>;

/** The ticket's parts with the project guidance of the pull request's repository, empty when it has none. */
export type GuidedTicketPart = TicketPart & Readonly<{ guidance: string }>;

/** A pull request at a head, and the run `held` that holds it, if one does. */
export type PullAndHold = Readonly<{ url: string; state: ReviewState; held: Entry | undefined }>;

/** A pull request's address and its body. */
export type PullBody = Readonly<{ url: string; body: string }>;

/** The closing a brief gives the ticket: whether the approval is the only red, and the closing itself. */
export type BriefClosing = Readonly<{ approvalOnlyRed: boolean; closing: ReviewClosing | null }>;

/** The pull request whose closing is worked out, with the pool, the run that holds it and the pull request's body. */
export type ClosingRequest = Readonly<{ ctx: PoolContext; url: string; held: Entry; body: string }>;
