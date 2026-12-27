import type { Priority } from "./tracker-records.ts";

/**
 * The records a tracker hands the board: a ticket and the people, pull requests and blockers it names, the keywords a pull request links by, the writer's manifest and the board's filing of a run's tickets.
 * It imports nothing, so a plugin that implements the tracker contract reaches no file of core.
 */
/**
 * An error a tracker throws because the ticket does not exist (HEY-272): the board tries such a write a few times and then writes on the ticket no more. It is a structural type, because a plugin reaches no file of core,
 * and optional: a tracker that never marks an error is tried again as before. Core reads the marker and never the message.
 */
export type TicketMissing = Error & Readonly<{ ticketMissing: true }>;

/**
 * An error a tracker throws from `link` because one of the two tickets is archived, so no link can be made (HEY-465): the board says it once, as info, and does not try again. Structural and optional, as {@link TicketMissing}
 * is: a tracker that never marks an error has its refusals tried again. Core reads the marker and never the message.
 */
export type TicketArchived = Error & Readonly<{ ticketArchived: true }>;

/**
 * A label on a ticket, and the GROUP it belongs to: the label above it, where the tracker nests labels, or `null` for a label that stands alone.
 * Linear calls a group a parent label, and keeps its child labels exclusive, so a ticket has at most one label of each group; the board relies
 * on nothing of that, and filters a ticket with two as having both.
 */
export type TicketLabel = Readonly<{ name: string; group: string | null }>;

/** One ticket as the board shows it and a worker is briefed with it. */
export type Ticket = Readonly<{
  /** The tracker's identifier, e.g. `NBF-1270`. */
  key: string;
  title: string;
  /** Markdown, as the tracker stores it. */
  description: string;
  url: string;
  /** The branch the tracker links a pull request by. */
  branch: string;
  /**
   * When the tracker last changed the ticket, as an ISO time (A11-167). A brief says which version of the ticket it carries by it. The tracker moves it on every state move and attachment, so it
   * is shown and never compared: a changed description is told by its hash (`ticket-read.ts`). Absent from a ticket stored on the queue before it was read, and from a source that does not read it.
   */
  updatedAt?: string;
  /**
   * When the tracker created the ticket, as an ISO time (contract 1.13, A11-559): the board fills idle slots oldest first within a priority. Absent from a ticket stored on the queue before it was read, and from a source that does not read it.
   */
  createdAt?: string;
  /** The status's name and its position in the team's workflow, for grouping the board the way the tracker does. */
  status: string;
  /** The state's type as the tracker names it, such as `started` for In Progress: absent from a source that does not read it (A11-144). */
  statusType?: string;
  statusOrder: number;
  team: string;
  project: string | null;
  /** 0 is none, 1 is the most urgent. */
  priority: number;
  /** The key of the ticket this one is part of, whose plan may bind it, or `null`. */
  parent: string | null;
  /**
   * The summary of its project as the tracker holds it, where a repository's address is written (`github.com/<owner>/<repo>`, see `project-repository.ts`).
   * Absent from a ticket stored on the queue before it was read, and from a source that does not read projects, which leaves every run to name its own.
   */
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the tracker's answer: null when the project has no summary (plugins/linear/ticket-fields.ts:45, plugins/github-issues/issues.ts:97), and absent on a ticket stored on the queue before it was read (the queue file written by an older version)
  projectSummary?: string | null;
  /**
   * The keys of its sub-issues that are still open: not completed, canceled or a duplicate. A ticket with one is a PARENT, an epic with nothing
   * of its own to build, so it is never queued itself: the board offers to queue these instead (A11-76). Read in the same request as the
   * ticket, never one request per ticket. Once every sub-issue is done or canceled it is empty, and the ticket is an ordinary one again. Absent
   * from a ticket stored on the queue before they were read, and from a source that does not read them, which leaves every ticket ordinary.
   */
  children?: readonly string[];
  /**
   * The names of the files uploaded to it, as the tracker titles them. A link to elsewhere, such as a pull request, is not one. Absent from a
   * ticket stored on the queue before they were read, and from a source that does not read them.
   */
  uploads?: readonly string[];
  /**
   * Its labels, each with its group, for the Pick view's label filters. Read in the same request as the ticket, never one request per ticket.
   * Absent from a ticket stored on the queue before they were read, and from a source that does not read them, which leaves the Pick view with
   * no label rows: a tracker without labels needs nothing here.
   */
  labels?: readonly TicketLabel[];
  /**
   * The person the ticket is assigned to, or `null` for a ticket nobody has been given. The Pick view's Assignee filter reads it. Absent from a
   * ticket stored on the queue before it was read, and from a source that does not read assignees, which leaves the Pick view with no Assignee row.
   */
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the tracker's answer: null when nobody is assigned (plugins/linear/ticket-fields.ts:46, plugins/github-issues/issues.ts:99), and absent on a ticket stored on the queue before it was read (the queue file written by an older version)
  assignee?: Assignee | null;
}>;

/** A person in the tracker, as a ticket names them: the id that tells two people with one name apart, and the name shown. */
export type Assignee = Readonly<{ id: string; name: string }>;

/**
 * A ticket's description and when the tracker last changed the ticket, as `texts` gives them (A11-167). `priority` (HEY-312) is the ticket's, numbered as `Ticket.priority` is (0 is none, 1 the most urgent): the board moves a run that is not
 * finished to it, so a queued run keeps its place by what the ticket says now. A tracker that leaves it out changes nothing: the run keeps the priority it was queued with.
 */
export type TicketText = Readonly<{ description: string; updatedAt: string; priority?: number }>;

/** One comment on a ticket (contract 1.8): the name of whoever wrote it, when, as an ISO time, and its markdown as the tracker stores it. */
export type TicketComment = Readonly<{ author: string; createdAt: string; body: string }>;

/** A ticket's comments as `readComments` gives them (contract 1.8): `complete` is false when the tracker holds more than the source read, so a reader says some are missing. */
export type TicketComments = Readonly<{ comments: readonly TicketComment[]; complete: boolean }>;

/** A pull request's state as the tracker last saw it. A draft, or one in review, is `open`. */
export type PullState = "open" | "merged" | "closed";

/**
 * The words a tracker reads in a pull request's body to link it to a ticket: `closing`, which completes the ticket when the pull request merges,
 * and `nonClosing`, which only links it. Linear reads `Closes` as the first and `Refs` as the second.
 * `closingWords` (contract 1.5, A11-178) is every word the tracker completes a ticket by when it finds one, followed by a key, ANYWHERE in the body: a code span, a fence or a quoted example
 * included. A tracker that declares keywords without `closingWords` is read as `[closing]`; one that declares no keywords is read by {@link DEFAULT_KEYWORDS}.
 */
export type Keywords = Readonly<{ closing: string; nonClosing: string; closingWords?: readonly string[] }>;

/**
 * What a new-ticket run needs of the tracker (contract 1.1), declared by the plugin as manifest data (`agentOrg.tooling.writer`):
 * - `label`: how the tracker is named in the brief and in doctor's words, such as `Linear`;
 * - `createTool` and `attachTools`: the tool names a new-ticket run is granted, to file one ticket and attach its plan. No other tool of the tracker is granted;
 * - `filingTools`: a regular expression, anchored at both ends, over every tool name that files or attaches on any server of the tracker. A build worker is refused each by name;
 * - `refusedInputs`: an input the creation tool may not be called with, and the rest of the refusal's sentence (`<tool> <refusal>`);
 * - `attachTicketInput`: the input of an attach tool that names the ticket, which must be one the run created;
 * - `createdKey`: how a creation's answer names the ticket's key: the JSON field that wraps the ticket, if any, and the fields tried in order;
 * - `priorities`: the tracker's number for each priority the form names;
 * - `readTools`: the tool names a connector pattern must let through for the writer to check duplicates;
 * - `briefNote`: one sentence the brief adds about which server's tools to use.
 */
export type TrackerWriting = Readonly<{
  label: string;
  createTool: string;
  attachTools: readonly string[];
  filingTools: string;
  refusedInputs: readonly Readonly<{ input: string; refusal: string }>[];
  attachTicketInput: string;
  createdKey: Readonly<{ wrapper: string | null; fields: readonly string[] }>;
  priorities: Readonly<Record<Priority, number>>;
  readTools: readonly string[];
  briefNote: string;
}>;

/**
 * One ticket a new-ticket run wrote for the board to file (contract 1.15, HEY-285): its text, its priority, the team its request or its parent sets (null leaves it to the tracker: `tickets.pick`, else the workspace's only team),
 * the project and labels by name, and the key of an EXISTING parent. A parent filed by the same run is given to {@link RunFiling.create} instead.
 */
export type RunTicket = Readonly<{ title: string; description: string; priority: Priority; team: string | null; parent: string | null; project: string | null; labels: readonly string[] }>;

/** A {@link RunTicket} whose every name the tracker found: its team's key, and what `create` needs, which only the tracker reads. */
export type ResolvedRunTicket = Readonly<{ team: string; input: Readonly<Record<string, unknown>> }>;

/**
 * The filing of a new-ticket run's tickets by the board (contract 1.15, HEY-285), so that a run needs no write tool of the tracker. Apart from {@link TicketSource.createTicket}, which adds the instance's ticket label: the idle
 * fill starts work on a ticket with that label, and a writer's ticket must not start by itself, so `create` gives only the labels the ticket names.
 */
export type RunFiling = Readonly<{
  /** Find every name `ticket` uses, creating nothing. THROWS a sentence naming the team, project, label or parent the tracker has none of. */
  resolve(ticket: RunTicket): Promise<ResolvedRunTicket>;
  /**
   * File `ticket` under the UUID `at.id`, as a child of the ticket whose UUID is `at.parentId` when the run filed its parent. A ticket already filed under that id is answered and not filed again, so a board that restarted
   * part way repeats the call. THROWS when the tracker refuses.
   * @param ticket the ticket with its names found
   * @param at the id to file it under, and its parent's
   */
  create(ticket: ResolvedRunTicket, at: Readonly<{ id: string; parentId: string | null }>): Promise<Readonly<{ key: string; url: string }>>;
}>;

/**
 * A ticket that blocks another, as the tracker last saw it: its state's type and name, the branch it links pull requests by, and the state of each
 * pull request it links, by URL. `branch` is absent from a blocker read before it was recorded. `head` is the commit that branch is at on the remote
 * of the repository the blocked run works in, which the pool reads (`git ls-remote`): absent when the branch is not pushed there, and it is what
 * makes a blocker stackable, since a pull request is not needed for that. `titles` (contract 1.6, A11-207) are the titles of the pull requests it links, by URL; a pull request the tracker has no title for is left out.
 */
export type Blocker = Readonly<{ key: string; state: string; status: string; branch?: string; head?: string; pulls: Readonly<Record<string, PullState>>; titles?: Readonly<Record<string, string>> }>;

/**
 * A state move the board made on a ticket, by the state NAMES the tracker shows: the state the ticket was in before, and the one it moved it to.
 * The board keeps it on the run, so it can put the ticket back.
 */
export type StateMove = Readonly<{ from: string; to: string }>;

/**
 * What {@link TicketSource.undoAutomaticCompletion} found and did (A11-178): `by` is who moved the ticket into its completed state, `"integration"` (the tracker's own automation), `"person"`, `"unknown"`
 * (the tracker holds no record of who) or `"none"` (the ticket is not in a completed state). `reopened` is the move back, only ever for the integration, and `note` says why a completion by the
 * integration was not undone, or is null.
 */
export type AutomaticCompletionUndo = Readonly<{ reopened: StateMove | null; by: "integration" | "person" | "unknown" | "none"; note: string | null }>;

/** Who holds the open tickets: each person with how many, how many nobody holds, and the total. Read with the assignee alone, so it is small. */
export type People = Readonly<{ people: readonly Readonly<{ id: string; name: string; count: number }>[]; unassigned: number; total: number }>;

/** One page of a scope's tickets, and the cursor of the page after it, or `null` at the end. */
export type ScopePage = Readonly<{ tickets: readonly Ticket[]; next: string | null }>;

/** What `createTicket` files (contract 1.10): its title, its markdown description, its priority by the form's name, and the key of its parent or null. */
export type NewTicket = Readonly<{ title: string; description: string; priority: Priority; parent: string | null }>;

/** A ticket `createTicket` filed (contract 1.10): its key, its address, the team it was filed in and the label it was given. */
export type FiledTicket = Readonly<{ key: string; url: string; team: string; label: string }>;

/**
 * What `search` reads beyond its words: `closed` (contract 1.10) includes completed, canceled and duplicate tickets. `alike` (1.17) says that the caller compares the open tickets with the words by likeness, so a tracker whose search
 * answers only the tickets that hold every word answers every open ticket instead; one whose search ranks by likeness ignores it.
 */
export type SearchOptions = Readonly<{ closed?: boolean; alike?: boolean }>;

/** A project the Pick view can be narrowed to (1.8): the tracker's id for it, and the name a ticket carries as its `project`. */
export type TrackerProject = Readonly<{ id: string; name: string }>;

/** The tickets the tracker counts against its plan's limit, and that limit, or null when its plan has none (contract 1.11). */
export type ActiveCount = Readonly<{ active: number; limit: number | null }>;

/**
 * A closed ticket the tracker has not archived (contract 1.11): its key, when it closed (ms), and how many of its sub-issues are still open. `canceled` (HEY-189, optional) is true for a ticket canceled rather than
 * completed; a tracker that leaves it out has every closed ticket read as completed. `openRelated` (HEY-293, optional) is how many open tickets that are not archived are related to it by any relation, in either
 * direction; a tracker that leaves it out cannot say, and the board then waits its full time before archiving. A tracker may stop counting either kind early, but answers 0 only when there is none.
 */
export type ClosedTicket = Readonly<{ key: string; closedAt: number; openChildren: number; canceled?: boolean; openRelated?: number }>;
