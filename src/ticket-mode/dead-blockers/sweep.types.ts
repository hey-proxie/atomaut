import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { TicketFacts, Walk } from "./detect.types.ts";

/** What a test board is given: the tracker's tickets (one `B-1` when absent), the state directory (a new one when absent) and the instance's ticket label (`{ none: true }` for none). */
export type BoardGiven = Readonly<{ tickets?: Ticket[]; stateDir?: string; label?: string | { none: true } }>;

/** What the tracker said of one ticket off the board, and when the pass read it. */
export type Answer = Readonly<{ at: number; facts: TicketFacts }>;

/** What the pass remembers between passes, in memory: the tracker's answers, when a read last failed, and what it has said. */
export type Memory = { answers: Map<string, Answer>; failedAt?: number; said: Set<string> };

/** One step of the reads of a pass: the walk to give back when the reads end (nothing is due, or a read failed), else how many tickets the step read. */
export type ReadStep = Readonly<{ stop: Walk | null } | { read: number }>;
