/** Tracker contract: filing and relating tickets. */

import type { LinkKind } from "../tracker-records.ts";
import type { FiledTicket, NewTicket, RunFiling, StateMove } from "../tracker-records.types.ts";

/** Filing a ticket, moving it to any state and relating it to another. */
export interface TicketFiling {
  /**
   * The board's filing of a new-ticket run's tickets (contract 1.15, HEY-285). With it a run is granted no filing tool: it writes its tickets to its outcome and the board files them. A source without it leaves each run
   * to file its own with the tools of `TrackerWriting`.
   */
  runFiling?: RunFiling;
  /**
   * File a new ticket (contract 1.10, A11-476), for a person's session through `atomaut mcp`; a run never reaches it. The team is the parent's, else the team `tickets.pick` names, else the workspace's only team;
   * with none of those it throws a sentence that names `tickets.pick.team`. The ticket is given the instance's ticket label (the tracker block's `ticketLabel` setting): when that is unset, or the team has no label of
   * that name, it throws a sentence that names the setting, and files nothing. Throws when the tracker refuses.
   * @param input the ticket to file
   */
  createTicket?(input: NewTicket): Promise<FiledTicket>;
  /**
   * Move the ticket to the state named `state` of its own team, whatever state it is in (contract 1.10, A11-476). A name the team has no state of throws a sentence that lists the team's state names. A ticket already in
   * that state answers `{ from: state, to: state }` and nothing is written. Throws for a ticket the tracker has none of, and when the tracker refuses.
   * @param key the ticket's key
   */
  setState?(key: string, state: string): Promise<StateMove>;
  /**
   * Relate `key` to `other` (contract 1.10, A11-476): `blocks` records that `key` blocks `other` (the direction {@link addBlockers} writes), `related` that they are related, and `duplicate` that `key` is a duplicate
   * of `other`. A relation the tracker already has answers `added: false` and writes nothing. Throws for a key the tracker has none of, and when the tracker refuses;
   * a refusal because a ticket is archived may be marked `TicketArchived` (HEY-465).
   * @param key the ticket that is related to `other`
   * @param other the ticket it is related to
   * @param kind how the two tickets are related
   */
  link?(key: string, other: string, kind: LinkKind): Promise<Readonly<{ added: boolean }>>;
  /**
   * Remove the relation of `kind` that {@link link} would have made with the same arguments (contract 1.12, A11-507): `blocks` that `key` blocks `other`, `duplicate` that `key` is a duplicate of `other`, and `related` from whichever
   * of the two tickets stores it. A relation the tracker does not have answers `removed: false` and writes nothing. Throws for a key the tracker has none of, and when the tracker refuses.
   */
  unlink?(key: string, other: string, kind: LinkKind): Promise<Readonly<{ removed: boolean }>>;
  /**
   * Record in the tracker that each of `blockerKeys` blocks the ticket `key`, as "blocked by" reads it back. A relation the tracker already has
   * is not made again, so an attempt that was cut off can be repeated. A source without it records no order. Throws when the tracker refuses.
   */
  addBlockers?(key: string, blockerKeys: readonly string[]): Promise<void>;
}
