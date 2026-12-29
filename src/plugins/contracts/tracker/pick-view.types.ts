/** Tracker contract: the Pick view's reads. */

import type { Assignee, People, ScopePage, SearchOptions, Ticket, TrackerProject } from "../tracker-records.types.ts";

/** What the Pick view lists and searches: the open tickets, who holds them and their projects. */
export interface TicketPickView {
  /**
   * Every unfinished ticket the Pick view lists, each with its assignee: the key's own, or, where the host file's `tickets.pick` names a team or a
   * project, every one of that team or project. Whom to show is the Pick view's choice: a source that also reads `people()` and `scoped()` is asked for
   * the other people's tickets one scope at a time, and one that does not lists everything it has here. Throws when the tracker cannot be asked.
   */
  assigned(): Promise<readonly Ticket[]>;
  /**
   * The name of the person whose key this is, for the Pick view to say whose tickets it found none of. A source without it is named as "you".
   * Throws when the tracker cannot be asked.
   */
  viewer?(): Promise<string>;
  /**
   * The person whose key this is, by id and name, for the Pick view's Assignee filter. The board asks once and keeps the answer, so a source need not
   * cache it. Throws when the tracker cannot be asked, and the Pick view then lists every ticket, as a source without it does.
   */
  me?(): Promise<Assignee>;
  /**
   * Who holds the open tickets, for the Assignee row's counts when `assigned()` lists only the key's own. Throws when the tracker cannot be asked.
   * A source without it lists everything it has in `assigned()`.
   */
  people?(): Promise<People>;
  /**
   * One page of the open tickets of a scope the Assignee row can choose: a person's id, `"unassigned"`, or `"anyone"`, each page starting after the cursor
   * the page before it gave (`null` for the first). Paged because Anyone and Unassigned can hold thousands. Throws when the tracker cannot be asked.
   * @param scope a person's id, `unassigned`, or `anyone`
   * @param after the cursor the page before gave, or `null` for the first
   */
  scoped?(scope: string, after: string | null): Promise<ScopePage>;
  /**
   * The open projects, by name, for the Pick view's project picker (1.8, A11-378): none archived, completed or canceled. A source that has both this and `projectPage` is read one project at a
   * time, and the Pick view never asks for every open ticket of the workspace. Throws when the tracker cannot be asked.
   */
  projects?(): Promise<readonly TrackerProject[]>;
  /**
   * One page of the open tickets of the project named `project`, as a ticket's `project` names it, starting after the cursor the page before it gave (`null` for the first) (1.8). Throws when the
   * tracker cannot be asked.
   * @param project the project, as a ticket's `project` names it
   * @param after the cursor the page before gave, or `null` for the first
   */
  projectPage?(project: string, after: string | null): Promise<ScopePage>;
  /**
   * The open tickets of the whole workspace that match `text`, by key or by words, whoever holds them and whatever their project, best first (1.8, A11-378). A bounded first page: a search is read,
   * not paged through. Empty words find nothing. With `closed: true` (contract 1.10) completed, canceled and duplicate tickets are found too. Throws when the tracker cannot be asked.
   * @param text the key or the words to search for
   * @param options what the search reads beyond its words
   */
  search?(text: string, options?: SearchOptions): Promise<readonly Ticket[]>;
}
