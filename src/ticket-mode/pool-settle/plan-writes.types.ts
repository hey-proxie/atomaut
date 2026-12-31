import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { Offering } from "../../plugins/has-features.types.ts";
import type { Narrowing } from "../narrowed-lines/narrowed-lines.types.ts";
import type { RoundEnd } from "../outcomes/round-end.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Move } from "../pool-ticket-text/after-merge-move.types.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { PlannedAgainst } from "../queue/ticket-reads/queue-ticket-text.types.ts";
import type { TicketRead } from "../ticket-source/ticket-read.types.ts";
import type { MovedFiles } from "./plan-attach.types.ts";

/** A pool whose tracker takes plans. */
export type PlanTakingContext = PoolContext & Readonly<{ source: Offering<TicketSource, "attachPlan"> }>;

/** A pool whose tracker can edit a ticket's text. */
export type TextEditingContext = PoolContext & Readonly<{ source: Offering<TicketSource, "updateTicketText"> }>;

/** What a plan writes on its ticket `key`: the moves to After merge and the narrowings its plan names, and the text the planner read (`briefed`), when the run recorded one. */
export type Moving = Readonly<{ key: string; moves: readonly Move[]; narrowings: readonly Narrowing[]; briefed: TicketRead | undefined }>;

/** What {@link attachTaken} asks of its caller: whether the run is still the one whose plan is attached, and the record of the round that ends with it. */
export type Taking = Readonly<{ current: () => boolean; ends: () => Map<string, RoundEnd> }>;

/** The options of {@link attachTaken}: the plan the board takes, and what the caller asks of the attach. */
export type TakenPlanOptions = Readonly<{ found: MovedFiles; taking: Taking }>;

/** What {@link finishAttached} records once a plan is attached: the moving ticket, its read, its stamp, the blockers it names and the round ends. */
export type AttachedRecord = Readonly<{ moving: Moving; stamped: TicketRead | undefined; stamp: PlannedAgainst | null; blockers: readonly string[]; ends: ReadonlyMap<string, RoundEnd> }>;

/** The plan files to attach to a ticket, with the moving ticket and the read its plan was stamped with. `stillWanted`, when given, is asked once the stamp is written: a no attaches nothing. */
export type PlanFilesRequest = Readonly<{ moving: Moving; files: readonly string[]; stamped: TicketRead | undefined; stillWanted?: () => boolean }>;

/** A change made to the queue, which returns the queue as changed. */
export type QueueChange = (queue: Queue) => Queue;

/** The Before-merge lines of ticket `key` to write as After merge and the narrowings to record, with the `date` of the planner's read. */
export type PlanWrite = Readonly<{ key: string; moves: readonly Move[]; narrowings: readonly Narrowing[]; date: string }>;

/** A ticket's read after its Before-merge lines were written: the fresh ticket and the text written into it, or why nothing was written. */
export type TicketWrite = Readonly<{ fresh: Ticket; rewritten: string }> | Readonly<{ why: string }>;

/** What a plan is stamped with: the text the ticket held for it, and what the plan moves. */
export type Stamping = Readonly<{ read: TicketRead | undefined; moving: Moving }>;
