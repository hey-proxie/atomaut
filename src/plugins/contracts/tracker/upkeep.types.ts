/** Tracker contract: the upkeep of the ticket count (contract 1.11). */

import type { ActiveCount, ClosedTicket } from "../tracker-records.types.ts";

/** Counting the tickets against the tracker's limit, and archiving closed ones. */
export interface TicketUpkeep {
  /**
   * How many tickets the tracker counts against its plan's limit, and that limit (contract 1.11, A11-535): for Linear, every issue not archived, whatever its state, against its plan's issue limit. `limit` is null for a
   * tracker whose plan has none. A source without it is never counted, and the board reports no limit for it. Throws when the tracker cannot be asked.
   */
  activeTicketCount?(): Promise<ActiveCount>;
  /**
   * Every ticket that is completed or canceled, not archived, and closed before `closedBefore` (ms), with its open sub-issues counted (contract 1.11, A11-535). A source without it has nothing archived by the board.
   * Throws when the tracker cannot be asked.
   */
  closedTickets?(closedBefore: number): Promise<readonly ClosedTicket[]>;
  /**
   * Archive the ticket `key` (contract 1.11, A11-535): it leaves the tracker's count, and stays readable by key. Archiving one already archived is no error. Throws for a key the tracker has none of, and when the
   * tracker refuses.
   */
  archive?(key: string): Promise<void>;
}
