import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";

/** The tracker's undo of an automatic completion, which puts a ticket back when its integration completed it while its work was partial. */
export type UndoAutomaticCompletion = NonNullable<TicketSource["undoAutomaticCompletion"]>;

/** The tracker's move of a ticket into its working state. */
export type MoveToWorkingState = NonNullable<TicketSource["moveToWorkingState"]>;

/** One move of a ticket into its working state: the pool, the ticket's key, the state it moves to, and the move. */
export type StartMove = Readonly<{ ctx: PoolContext; key: string; workingState: string; move: MoveToWorkingState }>;

/** One attempt at a tracker write, which is tried again when its failure is transient. */
export type WriteAttempt<T> = () => Promise<T>;
