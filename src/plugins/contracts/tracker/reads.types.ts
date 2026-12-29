/** Tracker contract: reading tickets. */

import type { Blocker, PullState, Ticket, TicketComments, TicketText } from "../tracker-records.types.ts";

/** A ticket `changedSince` names (contract 1.16): its key, and the ISO time the tracker last updated it. */
export type ChangedTicket = Readonly<{ key: string; updatedAt: string }>;

/** What the board reads of tickets it already knows of, by key or by label, and what changed. */
export interface TicketReads {
  /**
   * The open tickets of the whole workspace that carry the label named `label` and have not started: their state's type is `backlog` or `unstarted` (Backlog or Todo), whoever holds them and whatever their project (contract 1.13, A11-559).
   * Each comes with its labels, priority, description, open sub-issues and `createdAt`, read in one paged query, never one request per ticket. A label no ticket carries gives none. A source without it gets no idle fill. Throws when the
   * tracker cannot be asked.
   */
  labelled?(label: string): Promise<readonly Ticket[]>;
  /**
   * One ticket by key, or `null` when the tracker has none by that key. Throws when the tracker cannot be asked.
   *
   * @param key the ticket's key
   */
  read(key: string): Promise<Ticket | null>;
  /**
   * Fetch the files the ticket's description links to, and the files attached to it, into `directory`, returning their paths. Short-lived links make this
   * a step of preparing a worker.
   * @param ticket the ticket whose files are fetched
   */
  download(ticket: Ticket, directory: string): Promise<readonly string[]>;
  /**
   * Each key's state TYPE in the tracker (`completed`, `canceled`, `started`, ...), for the keys the tracker knows. A ticket completed or canceled
   * settles its run, whatever the run ended in. A source without it never settles a run from its ticket. Throws when the tracker cannot be asked.
   * @param keys the keys to read
   */
  stateTypes?(keys: readonly string[]): Promise<ReadonlyMap<string, string>>;
  /**
   * The state of every pull request each key's ticket links, by key and then by the pull request's URL. A merged pull request can sit on a
   * ticket that is still in progress, because Linear completes a ticket on a merge only where its team's workflow says so. A source without it
   * leaves a run to its ticket's state. Throws when the tracker cannot be asked.
   * @param keys the keys to read
   */
  pullStates?(keys: readonly string[]): Promise<ReadonlyMap<string, Readonly<Record<string, PullState>>>>;
  /**
   * The tickets that block each key's ticket, by key, as the tracker records "blocked by". A key the tracker has no ticket for is left out. A
   * source without it never holds a queued run back. Throws when the tracker cannot be asked.
   * @param keys the keys to read
   */
  blockers?(keys: readonly string[]): Promise<ReadonlyMap<string, readonly Blocker[]>>;
  /**
   * The summary of each key's project, as the tracker holds it now, for the keys whose ticket has a project. A repository is named there, so a
   * queued run's repository is read from it (`project-repository.ts`). A key with no project is left out. A source without it leaves each run to the
   * summary its ticket was queued with. Throws when the tracker cannot be asked.
   * @param keys the keys to read
   */
  projectSummaries?(keys: readonly string[]): Promise<ReadonlyMap<string, string | null>>;
  /**
   * The description, `updatedAt` and priority of each key's ticket as the tracker holds them now, for the keys it has a ticket for, in one request however many keys: the board checks every queued and
   * running ticket on each refresh. A key the tracker has no ticket for is left out. A source without it never marks a plan stale and never tells a running worker of a change (A11-167).
   * Throws when the tracker cannot be asked.
   * @param keys the keys to read
   */
  texts?(keys: readonly string[]): Promise<ReadonlyMap<string, TicketText>>;
  /**
   * Every ticket updated at or after `since` (ms), archived ones included, each with its key and `updatedAt` (contract 1.16, HEY-288). The board reads a ticket's state and text again only when this names it with a new
   * `updatedAt`, so a change of state or description must move it. A failure part way fails the whole read. A source without it has every ticket read at each refresh. Throws when the tracker cannot be asked.
   */
  changedSince?(since: number): Promise<readonly ChangedTicket[]>;
  /**
   * Every comment the tracker lists on the ticket `key`, in any order (contract 1.8): a planner and a worker are briefed with them, oldest first, because a later comment can correct or supersede the
   * description. The claim records {@link claim} writes are left out, since only the tracker's source knows their form. A comment written by an integration, or by someone outside the tracker's workspace, is kept,
   * and its `author` says so. A source that stops reading before the last comment answers `complete: false`. A source without it gives no comments, and the brief says so. Throws when the tracker cannot be asked or
   * has no ticket by that key.
   */
  readComments?(key: string): Promise<TicketComments>;
}
