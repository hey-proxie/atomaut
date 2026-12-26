import type { Ticket } from "../ticket-source/source.ts";
import type { TicketFacts, Walk } from "./detect.types.ts";

/** What a test board is given: the tracker's tickets (one `B-1` when absent), the state directory (a new one when absent) and the instance's ticket label (`null` for none). */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the test passes `label: null` for an instance with no ticket label, which the sweep reads, and leaves it out for the default label.
export type BoardGiven = Readonly<{ tickets?: Ticket[]; stateDir?: string; label?: string | null }>;

/** What the tracker said of one ticket off the board, and when the pass read it. */
export type Answer = Readonly<{ at: number; facts: TicketFacts }>;

/** What the pass remembers between passes, in memory: the tracker's answers, when a read last failed, and what it has said. */
export type Memory = { answers: Map<string, Answer>; failedAt?: number; said: Set<string> };

/** One step of the reads of a pass: the walk to give back when the reads end (nothing is due, or a read failed), else how many tickets the step read. */
export type ReadStep = Readonly<{ stop: Walk | null } | { read: number }>;
