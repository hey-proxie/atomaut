import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Offering } from "../../plugins/has-features.types.ts";
import type { CheckResult } from "../after-merge/check-record.types.ts";
import type { CloseOptions } from "../after-merge/checks.types.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";

/** Where a line is said: the board's log. */
export type Say = (line: string) => void;

/** A pass over `ctx`'s board: the items the last pass wrote, and where to say what failed. */
export type Pass = Readonly<{ ctx: PoolContext; last: readonly BoardSignal[]; say: Say }>;

/** A tracker that can complete a ticket and say where one stands. */
export type CompletingSource = Offering<TicketSource, "complete" | "stateTypes">;

/** A {@link Pass} that closes a ticket, with the tracker that completes it. */
export type ClosingPass = Pass & Readonly<{ source: CompletingSource }>;

/** What the board sees `left` of a run's ticket, or, when nothing is, the `source` that can complete it. */
export type Standing = Readonly<{ left: string }> | Readonly<{ source: CompletingSource }>;

/** A run that must stay open: what is left of it, and the settings of its board. */
export type StaysOpenCase = Readonly<{ left: RegExp; settings?: Readonly<Record<string, unknown>> }>;

/** The queue a test holds for its board. */
export type HeldQueue = { queue: Queue };

/** Which tracker read a test makes fail. */
export type FailingOn = { on: "nothing" | "read" | "stateTypes" };

/** How a test closes a run's one After-merge check: with what, and by whom. No `result` leaves it open. */
export type Closing = Readonly<{ result?: CheckResult; by?: CloseOptions["request"]["by"] }>;

/** The tracker that completes a checked run's ticket, and where a line is said. */
export type Completer = Readonly<{ source: CompletingSource; say: Say }>;
