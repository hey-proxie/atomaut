/** Tracker contract: the writes of a ticket's run. */

import type { AutomaticCompletionUndo, StateMove } from "../tracker-records.types.ts";

/** What the board writes to a ticket as it plans, works and completes it, and the claim that says which instance holds it. */
export interface TicketRunWrites {
  /**
   * Attach a planning run's files to the ticket, each titled with its file name, and move the ticket to the state named `state` when it has not
   * started and its team has a state of that name. Teams name their states differently, so one without it keeps the ticket's state, and the
   * returned note says so; it is null when nothing was left undone. A file already attached under its name is not attached again, so an attempt
   * that was cut off can be repeated. A source without it takes no plans, so the board offers no planning. Throws when the tracker refuses.
   *
   * A thrown error may carry the HTTP `status` the tracker answered with (contract 1.7). The board tries the attach again, after a wait and from the same files, when it failed on the network (`fetch`'s own
   * `TypeError("fetch failed")`, a timeout, a reset) or carries a 5xx `status`, so a tracker throws those unchanged; any other error is a refusal and goes to a person at once. The board never reads the
   * message to tell them apart.
   * @param key the ticket's key
   * @param files the planning run's files, each named by its file name
   */
  attachPlan?(key: string, files: readonly string[], state: string | null): Promise<string | null>;
  /**
   * Remove the ticket's attachments titled `titles`, which a re-plan does before the planner is asked to plan the ticket again: the planning skill refuses a ticket that already has a plan
   * (A11-167). A title the ticket does not have is not an error, so an attempt that was cut off can be repeated, and an attachment under any other title is left alone. A source without it
   * cannot re-plan, and the board then keeps the plan it has. Throws when the tracker refuses.
   * @param key the ticket's key
   */
  detachPlan?(key: string, titles: readonly string[]): Promise<void>;
  /**
   * Move the ticket to the state named `state` as a worker starts implementing it, when it has not started yet. A ticket already started, or
   * finished, is left where it is, and `moved` is null. When it moves, `moved` is the state it was in and the one it is in now, so the board can
   * put it back. A team with no state of that name keeps the ticket's state, and the returned note says so; the note is null otherwise. A source
   * without it moves nothing. Throws when the tracker refuses.
   * @param key the ticket's key
   */
  moveToWorkingState?(key: string, state: string): Promise<Readonly<{ moved: StateMove | null; note: string | null }>>;
  /**
   * Put a ticket the board moved back in the state it was in, `move.from`, but only while it is still in `move.to`: a person who has moved it
   * since has moved it on, and it is left alone. A team that no longer has the state `move.from` keeps the ticket's state, and the returned note
   * says so; the note is null otherwise. A source without it cannot undo a move. Throws when the tracker refuses.
   * @param key the ticket's key
   * @param move the move to undo
   */
  restoreState?(key: string, move: StateMove): Promise<string | null>;
  /**
   * Undo a completion the tracker's own integration made, and leave a person's alone (contract 1.5, A11-178). A pull request that merges can complete its ticket although its body declared it
   * partial, because the integration reads a closing word anywhere in the body. When the ticket is in a completed state, the tracker finds out who moved it there: the integration, a person, or
   * neither it can tell. For the integration it moves the ticket back to the state it was in before that move and posts `comment`, and answers `reopened` with the move. For a person it changes
   * nothing and posts nothing. A ticket that is not completed answers `by: "none"`. The move back happens only if the ticket is in the state the integration put it in when the tracker reads it, as
   * {@link restoreState}'s does. A source without it cannot undo one. Throws when the tracker refuses or cannot be asked.
   * @param key the ticket's key
   */
  undoAutomaticCompletion?(key: string, comment: string): Promise<AutomaticCompletionUndo>;
  /**
   * Complete a ticket the tracker has not finished: move the ticket to its team's completed state and post `comment` on it. Used once a pull request of
   * the run that worked it merged and its body did not complete it, and once a worker's `done` verified every Done-when item (A11-91). A ticket already
   * completed, canceled or a duplicate is left alone, with no comment, so a call that races the tracker's own completion does nothing. A team with no
   * completed state keeps the ticket where it is, and the returned note says so; it is null otherwise. A source without it leaves completion to the
   * tracker. Throws when the tracker refuses.
   * @param key the ticket's key
   */
  complete?(key: string, comment: string): Promise<string | null>;
  /**
   * Post `body` as a comment on the ticket, whatever state it is in, and change nothing else (A11-173). One call posts one comment. Used for the After-merge checks of a ticket
   * the tracker completed itself, which {@link complete} leaves alone with no comment. A source without it posts none. Throws when the tracker refuses.
   * @param key the ticket's key
   */
  comment?(key: string, body: string): Promise<void>;
  /**
   * Write a ticket's title and description, the fields given and no others, once a person has applied a worker's proposed edit to it (A11-91). A
   * source without it cannot apply one. Throws when the tracker refuses.
   * @param key the ticket's key
   * @param text the title and description to write
   */
  updateTicketText?(key: string, text: Readonly<{ title?: string; description?: string }>): Promise<void>;
  /**
   * Record in the tracker that `claimant` holds the ticket, as a run starts on it (A11-168). The claimant is the instance's name (`claimantOf(settings)`). Nothing is
   * written when the ticket's latest claim already names this claimant, so a ticket worked in nine steps carries one claim. Throws when the tracker refuses. A source
   * without it records no claim, and the board's log says so once a run's claim fails.
   * @param key the ticket's key
   */
  claim?(key: string, claimant: string): Promise<void>;
  /**
   * The claimant each key's LATEST claim names, for the keys that carry one: a key with no claim is left out. A ticket is taken by another instance only when its latest claim
   * names someone else, so a ticket moved to In Progress by hand has none and is not taken (A11-168). Throws when the tracker cannot be asked, which a caller never reads as
   * "no claim".
   * @param keys the keys to read
   */
  claims?(keys: readonly string[]): Promise<ReadonlyMap<string, string>>;
}
