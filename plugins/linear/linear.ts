// @ts-check
// module: Linear as a ticket source -- GraphQL over an injected `fetch`, with a personal API key (the Linear plugin's, moved out of core by A11-159)
//
// A PERSONAL KEY, NOT AN APP. A Linear agent app is installed by a workspace admin, which a person on a work account cannot do, so ticket mode reads
// as the person: their key, and by default the open tickets they can see, which the Pick view filters to their own (`tickets.pick` can narrow the list
// to a team or a project). It writes only what the board hands the tracker, each on a planning run's or a verified outcome's behalf or a person's: the
// plan's files, attached to the ticket, the ticket's move to the planner's state, a batch's order as "blocks" relations, once a run's pull request
// merged without closing its ticket or a worker verified its `done` (A11-91), the ticket's move to its completed state with a comment (A11-92), and,
// once a person applies a worker's proposed edit, the ticket's title and description (A11-91), and, as a run starts, a comment that names the instance holding the ticket
// (A11-168, ADR A11-168-0001). Workers write nothing, and a new-ticket run files its own
// ticket through its own tracker tools (A11-135), not through this module. Linear's
// own GitHub integration links each pull request, because the worker's branch is the ticket's `branchName`.
//
// THE KEY NEVER LEAVES THIS MODULE. It is read once, from the macOS Keychain or a file the host file names, and sent only to api.linear.app and uploads.linear.app.
import { basename } from "node:path";
import type { ServiceCall } from "../../src/plugins/manifest.ts";
import type { PickScope } from "../../src/ticket-mode/settings.ts";
import { upkeepOf } from "./archive.ts";
import { callLog } from "./call-log.ts";
import { linearSetup, OPEN } from "./setup.ts";
import { type LinearCalls, trackerWritesOf } from "./tracker-writes.ts";
import type {
  Assignee, AutomaticCompletionUndo, Blocker, People, ScopePage, StateMove, Ticket, TicketSource,
  TrackerProject, TicketComment, TicketComments,
} from "../../src/plugins/contracts/tracker.ts";
import { ATTACHMENTS, BEFORE_PLANNING, BEFORE_WORK, CLAIMS, CLAIM_PREFIX, FINISHED_TYPES, ISSUE_FIELDS, KEYWORDS, PEOPLE_PAGE, addBlockersTo, attachFile, callsOf, commentOn, completionOf, detachPlanOf, downloadTicket, eachIssue, issue, linkedPulls, linkedTitles, me, moveTo, noMatchFor, once, postComment, query, searchOf, setState, textsOf, toTicket, updateTicketTextOf, uploadsIn } from "./linear-api-reading.ts";
import type { Attached, Client, Completed, Connection, Fetch, IssueNode, PickQuery, Planning, Stateful } from "./linear-api-reading.ts";
export { LINEAR_API, SEARCH_RESULTS, completionOf, downloadName, pullState, searchQuery, uploadLinks } from "./linear-api-reading.ts";
export type { HistoryMove, PickQuery } from "./linear-api-reading.ts";

const PAGE = 100;

const ATTACHED_PULLS = "attachments { nodes { url sourceType title metadata } }";

const STATEFUL = "id state { type name } team { states { nodes { id name type position } } }";

const COMPLETED = "id state { id type name } team { states { nodes { id name type } } } history(first: 100) { nodes { createdAt toState { id } fromState { id name } actor { id } botActor { name } } }";

type Claims = { comments: { nodes: { body: string; createdAt: string }[] } };

/** A page of a ticket's comments, each with whoever wrote it: a person of the workspace, a person outside it whose comment an integration synced, or the integration itself. */
const COMMENT_FIELDS = "nodes { body createdAt user { name } externalUser { name } botActor { name } } pageInfo { hasNextPage endCursor }";
/** The most pages of comments read for one ticket: a thread past them is answered as incomplete, and the brief says so. */
const COMMENT_PAGES = 10;

type CommentPage = { nodes: { body: string; createdAt: string; user: { name: string } | null; externalUser: { name: string } | null; botActor: { name: string | null } | null }[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };

/** Who wrote a comment, as the brief names them. PURE. */
const authorOf = ({ user, externalUser, botActor }: CommentPage["nodes"][number]): string =>
  user?.name ?? (externalUser === null ? null : `${externalUser.name} (outside the workspace)`) ?? (botActor?.name ? `${botActor.name} (integration)` : "an unnamed integration");

/** A page's comments the person or an integration wrote: the board's claim records are left out (contract 1.8). PURE. */
const commentsOfPage = (page: CommentPage): TicketComment[] =>
  page.nodes.filter(({ body }) => !body.startsWith(CLAIM_PREFIX)).map((node) => ({ author: authorOf(node), createdAt: node.createdAt, body: node.body }));

/** A page of tickets as the board reads it: the tickets, and the cursor of the next page or null. */
const pageOf = (issues: Connection): ScopePage => ({ tickets: issues.nodes.map(toTicket), next: issues.pageInfo.hasNextPage ? issues.pageInfo.endCursor : null });

/** Pages of the projects read, which carry only the id and the name, so a page can be large. */
const PROJECT_PAGE = 100;

/** A project as Linear answers it: a completed or canceled one has the time it ended. */
type ProjectNode = { id: string; name: string; completedAt: string | null; canceledAt: string | null };

/** How long a doctor row's call to Linear may take: the tracker's rows make a few, side by side, and the board's page gives a plugin's checks ten seconds in all (`CHECK_MS`, `health-read.ts`). */
const ROW_CALL_MS = 4_000;

/**
 * The calls to Linear a doctor row makes with `key` over `request` (A11-500): each made once, cut at `cutMs` ({@link ROW_CALL_MS} unless a repair's write says longer), and written to no call log, since doctor's own reads
 * are not the board's calls whose rate the `linear calls` row reports.
 */
export const rowCalls = ({ key, request, cutMs = ROW_CALL_MS }: Readonly<{ key: string; request: Fetch; cutMs?: number }>): LinearCalls =>
  callsOf({ key, request, outside: (attempt) => attempt(AbortSignal.timeout(cutMs)), log: () => undefined, calls: callLog({ stateDir: "" }) });

/**
 * The Linear source. `fetch` is the transport every call goes through: the board gives one that opens a connection for each call (`src/fresh-fetch.ts`). `outside` is the board's outside client, which times,
 * retries and counts each call (A11-436); a source made without it makes each call once. `stateDir` is where the rate of failed attempts is written for doctor, and `log` is where a failed attempt is said
 * (A11-359). `ticketLabel` is the label `createTicket` gives every ticket it files, null when the block does not set it (A11-476). `now` is a seam for a test.
 */
export function linearSource({ key, fetch: request = fetch, outside = once, pick = "assigned", stateDir = "", log = () => undefined, now = Date.now, ticketLabel = null }:
  { key: string; fetch?: Fetch; outside?: ServiceCall; pick?: PickScope; stateDir?: string; log?: (line: string) => void; now?: () => number; ticketLabel?: string | null }): TicketSource {
  const client: Client = { key, request, outside, log, calls: callLog({ stateDir, now }) };
  return {
    // A person's writes through the board's MCP server (contract 1.10, A11-476) and the upkeep of contract 1.11 (A11-535), beside the words a pull request body is read by.
    keywords: KEYWORDS, ...trackerWritesOf(callsOf(client), { ticketLabel, pick }), ...upkeepOf(callsOf(client)),

    setup: linearSetup(callsOf(client), pick),

    async assigned() {
      return assignedTickets(client, pick);
    },

    people: () => peopleOf(client),

    scoped: (scope, after) => scopedPage(client, scope, after),

    labelled: (label) => labelledOf(client, label),

    // The project picker and the search (contract 1.9, A11-378).
    projects: () => projectsOf(client), projectPage: (project, after) => projectPageOf(client, project, after), search: (text, options = {}) => searchOf(client, text, options),

    async viewer() {
      return (await me(client)).name;
    },

    me: () => me(client),

    async read(identifier) {
      const found = await issue<IssueNode>(client, identifier, ISSUE_FIELDS);
      return found === null ? null : toTicket(found);
    },

    async stateTypes(keys) {
      const found = await eachIssue<{ state: { type: string } }>(client, keys, "state { type }");
      return new Map([...found].map(([key, node]) => [key, node.state.type]));
    },

    texts: (keys) => textsOf(client, keys),

    readComments: (identifier) => commentsOn(client, identifier),

    async detachPlan(identifier, titles) {
      return detachPlanOf(client, identifier, titles);
    },

    async pullStates(keys) {
      const found = await eachIssue<Attached>(client, keys, ATTACHED_PULLS);
      return new Map([...found].map(([key, node]) => [key, linkedPulls(node)]));
    },

    async addBlockers(identifier, blockerKeys) {
      return addBlockersTo(client, identifier, blockerKeys);
    },

    async blockers(keys) {
      return blockersOf(client, keys);
    },

    async projectSummaries(keys) {
      const found = await eachIssue<{ project: { summary: string | null } | null }>(client, keys, "project { summary: description }");
      return new Map([...found].flatMap(([key, node]) => (node.project === null ? [] : [[key, node.project.summary] as const])));
    },

    async attachPlan(identifier, files, state) {
      return attachPlanTo(client, identifier, files, state);
    },

    async moveToWorkingState(identifier, state) {
      return moveWorking(client, identifier, state);
    },

    restoreState: (identifier, move) => restoreStateOf(client, identifier, move),

    undoAutomaticCompletion: (identifier, comment) => undoAutomaticCompletionOf(client, identifier, comment),

    async updateTicketText(identifier, text) {
      return updateTicketTextOf(client, identifier, text);
    },

    async complete(identifier, comment) {
      return completeTicket(client, identifier, comment);
    },

    async comment(identifier, body) {
      return commentOn(client, identifier, body);
    },

    async claim(identifier, claimant) {
      return claimTicket(client, identifier, claimant);
    },

    async claims(keys) {
      return claimsOf(client, keys);
    },

    async download(ticket, dir) {
      return downloadTicket(client, ticket, dir);
    },
  };
}

/** The open projects, by name (A11-378): Linear leaves archived ones out of `projects`, and a completed or canceled one is left out here. Read a page at a time. */
async function projectsOf(client: Client): Promise<TrackerProject[]> {
  const projects: TrackerProject[] = [];
  let after: string | null = null;
  do {
    after = await collectProjects(client, after, projects);
  } while (after !== null);
  return projects.sort((a, b) => a.name.localeCompare(b.name));
}

/** Reads with `client` the page of projects `after` the cursor, adds the open ones to `projects`, and answers the next cursor, or null after the last page. */
async function collectProjects(client: Client, after: string | null, projects: TrackerProject[]): Promise<string | null> {
  const text = `query($after: String) { projects(first: ${PROJECT_PAGE}, after: $after) { nodes { id name completedAt canceledAt } pageInfo { hasNextPage endCursor } } }`;
  const answer: { projects: { nodes: ProjectNode[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } } = await query(client, text, { after });
  for (const { id, name, completedAt, canceledAt } of answer.projects.nodes) if (completedAt === null && canceledAt === null) projects.push({ id, name });
  return answer.projects.pageInfo.hasNextPage ? answer.projects.pageInfo.endCursor : null;
}

/** One page of the open tickets of the project named `project` (A11-378): the query `tickets.pick` reads a project with, the name passed as a variable. */
async function projectPageOf(client: Client, project: string, after: string | null): Promise<ScopePage> {
  const list = pickQuery({ project });
  return pageOf(list.page(await query<unknown>(client, list.text, { ...list.variables, after })));
}

/**
 * The query the Pick view's list is read with, for the host file's `tickets.pick`. PURE.
 *
 * With no `tickets.pick`, or `"assigned"`: the key's own open tickets, as the board always asked. Reading every open ticket the key can see
 * (A11-108's first version) is 19 MB and 53 s on a workspace of this size, past the page's 30 s and 8 MB limits, so the Pick view showed nothing. The
 * other people's tickets are read one scope at a time instead (`people()` and `scoped()`).
 * For a team or a project: every open ticket of it, which is bounded, in one `issues` list paged a page at a time, each ticket carrying its assignee
 * so the Pick view can choose the assignee in the page. The team or the project is passed as a variable, never written into the query's text.
 */
export function pickQuery(scope: PickScope): PickQuery {
  if (scope === "assigned") {
    return {
      text: `query($after: String) { viewer { assignedIssues(first: ${PAGE}, after: $after, filter: { ${OPEN} }) {
            nodes { ${ISSUE_FIELDS} } pageInfo { hasNextPage endCursor } } } }`,
      variables: {},
      page: (data) => (data as { viewer: { assignedIssues: Connection } }).viewer.assignedIssues,
    };
  }
  const narrowed = "team" in scope ? { name: "team", filter: "team: { key: { eq: $team } }", value: scope.team }
    : { name: "project", filter: "project: { name: { eq: $project } }", value: scope.project };
  return {
    text: `query($after: String, $${narrowed.name}: String!) { issues(first: ${PAGE}, after: $after, filter: { ${narrowed.filter}, ${OPEN} }) {
            nodes { ${ISSUE_FIELDS} } pageInfo { hasNextPage endCursor } } }`,
    variables: { [narrowed.name]: narrowed.value },
    page: (data) => (data as { issues: Connection }).issues,
  };
}

/** The state types of a ticket that has not started: Backlog and Todo. */
const NOT_STARTED = '"backlog", "unstarted"';

/**
 * The query the open tickets that carry a label and have not started are read with (contract 1.13, A11-559): the label passed as a variable, never written into the query's text, each ticket with the time it was created. PURE.
 */
export const labelledQuery = (): string =>
  `query($after: String, $label: String!) { issues(first: ${PAGE}, after: $after, filter: { labels: { name: { eqIgnoreCase: $label } }, state: { type: { in: [${NOT_STARTED}] } } }) {
            nodes { ${ISSUE_FIELDS} createdAt } pageInfo { hasNextPage endCursor } } }`;

/**
 * Every open ticket of the workspace that carries `label` and has not started, a page at a time (contract 1.13, A11-559): the source's `labelled`.
 * @param client the Linear client
 * @param label the label's name
 * @param after the cursor of the page to read, none for the first
 */
async function labelledOf(client: Client, label: string, after: string | null = null): Promise<Ticket[]> {
  const { issues } = await query<{ issues: Connection }>(client, labelledQuery(), { after, label });
  const tickets = issues.nodes.map(toTicket);
  return issues.pageInfo.hasNextPage ? [...tickets, ...(await labelledOf(client, label, issues.pageInfo.endCursor))] : tickets;
}

/** One page of a scope's tickets, with the cursor of the next. */
async function scopedPage(client: Client, scope: string, after: string | null): Promise<ScopePage> {
  const list = scopedQuery(scope);
  return pageOf((await query<{ issues: Connection }>(client, list.text, { ...list.variables, after })).issues);
}

/**
 * The query one scope's page is read with: a person's open tickets, the unassigned ones, or every open one. The person is passed as a variable, never
 * written into the query's text. PURE.
 */
export function scopedQuery(scope: string): { text: string; variables: Record<string, string> } {
  const person = scope !== "unassigned" && scope !== "anyone";
  const filter = scope === "unassigned" ? `assignee: { null: true }, ${OPEN}` : person ? `assignee: { id: { eq: $who } }, ${OPEN}` : OPEN;
  return {
    text: `query($after: String${person ? ", $who: ID!" : ""}) { issues(first: ${PAGE}, after: $after, filter: { ${filter} }) {
            nodes { ${ISSUE_FIELDS} } pageInfo { hasNextPage endCursor } } }`,
    variables: person ? { who: scope } : {},
  };
}

/**
 * Who holds the open tickets: each assignee with the count of their open tickets, and how many have none. Read a page at a time.
 */
async function peopleOf(client: Client): Promise<People> {
  const held: HeldTickets = new Map();
  let after: string | null = null;
  do {
    after = await countPage(client, after, held);
  } while (after !== null);
  return peopleIn(held);
}

/** How many tickets each assignee holds, by their id; the tickets nobody holds are under null. */
type HeldTickets = Map<string | null, { assignee: Assignee | null; count: number }>;

/** Reads with `client` the page of open tickets `after` the cursor, counts each into `held`, and answers the next cursor, or null after the last page. */
async function countPage(client: Client, after: string | null, held: HeldTickets): Promise<string | null> {
  const text = `query($after: String) { issues(first: ${PEOPLE_PAGE}, after: $after, filter: { ${OPEN} }) { nodes { assignee { id name } } pageInfo { hasNextPage endCursor } } }`;
  const { issues }: { issues: { nodes: { assignee: Assignee | null }[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } } = await query(client, text, { after });
  for (const { assignee } of issues.nodes) countTicket(held, assignee);
  return issues.pageInfo.hasNextPage ? issues.pageInfo.endCursor : null;
}

/** Counts into `held` one ticket of `assignee`, or of nobody when it is null. */
function countTicket(held: HeldTickets, assignee: Assignee | null): void {
  const id = assignee === null ? null : assignee.id;
  held.set(id, { assignee, count: (held.get(id)?.count ?? 0) + 1 });
}

/** Each person of `held` with how many of the tickets are theirs, how many tickets have none, and how many there are. PURE. */
function peopleIn(held: HeldTickets): People {
  const people = [...held.values()].flatMap(({ assignee, count }) => (assignee === null ? [] : [{ id: assignee.id, name: assignee.name, count }]));
  const unassigned = held.get(null)?.count ?? 0;
  return { people, unassigned, total: people.reduce((sum, { count }) => sum + count, unassigned) };
}

/** Every comment on the ticket, a page at a time, at most {@link COMMENT_PAGES} pages (contract 1.8). Throws for a ticket Linear has none of. */
async function commentsOn(client: Client, identifier: string): Promise<TicketComments> {
  const found = await issue<{ id: string; comments: CommentPage }>(client, identifier, `id comments(first: ${PAGE}) { ${COMMENT_FIELDS} }`);
  if (found === null) throw new Error(noMatchFor(identifier));
  const comments = commentsOfPage(found.comments);
  let { pageInfo } = found.comments;
  for (let pages = 1; pageInfo.hasNextPage && pages < COMMENT_PAGES; pages += 1) {
    pageInfo = await collectComments(client, { id: found.id, identifier, after: pageInfo.endCursor }, comments);
  }
  return { comments, complete: !pageInfo.hasNextPage };
}

/** Reads with `client` the page of the `ticket`'s comments after its cursor, adds them to `comments`, and answers where that page ends. Throws when the ticket is gone. */
async function collectComments(client: Client, ticket: Readonly<{ id: string; identifier: string; after: string | null }>, comments: TicketComment[]): Promise<CommentPage["pageInfo"]> {
  const { issue: next }: { issue: { comments: CommentPage } | null } = await query(client,
    `query($id: String!, $after: String) { issue(id: $id) { comments(first: ${PAGE}, after: $after) { ${COMMENT_FIELDS} } } }`, { id: ticket.id, after: ticket.after });
  if (next === null) throw new Error(`${ticket.identifier} was gone from Linear while its comments were read`);
  comments.push(...commentsOfPage(next.comments));
  return next.comments.pageInfo;
}

async function claimsOf(client: Client, keys: readonly string[]): Promise<ReadonlyMap<string, string>> {
  const found = await eachIssue<Claims>(client, keys, CLAIMS);
  return new Map([...found].flatMap(([key, node]) => {
    const claimant = latestClaimant(node);
    return claimant === undefined ? [] : [[key, claimant] as const];
  }));
}

/**
 * The claimant the latest claim comment names, or undefined when the ticket has none. The latest is found by its time, not by the order Linear lists them in, and a
 * comment that starts with the words but names no claimant is no claim. PURE.
 */
export function latestClaimant({ comments }: Claims): string | undefined {
  const named = comments.nodes.flatMap(({ body, createdAt }) => {
    const claimant = body.startsWith(CLAIM_PREFIX) ? body.slice(CLAIM_PREFIX.length).trim() : "";
    return claimant === "" || /\s/.test(claimant) ? [] : [{ claimant, at: Date.parse(createdAt) }];
  });
  return named.sort((a, b) => b.at - a.at)[0]?.claimant;
}

/** Record that `claimant` holds the ticket, unless its latest claim already names them, so nine steps of one ticket make one comment. */
async function claimTicket(client: Client, identifier: string, claimant: string): Promise<void> {
  const found = await issue<{ id: string } & Claims>(client, identifier, `id ${CLAIMS}`);
  if (found === null) throw new Error(noMatchFor(identifier));
  if (latestClaimant(found) === claimant) return;
  await postComment(client, { identifier, id: found.id }, `${CLAIM_PREFIX}${claimant}`);
}

async function completeTicket(client: Client, identifier: string, comment: string): Promise<string | null> {
  const found = await issue<Stateful>(client, identifier, STATEFUL);
  if (found === null) throw new Error(noMatchFor(identifier));
  // A ticket already finished is left as it is, and gets no comment: whoever finished it has said what they meant.
  if (FINISHED_TYPES.has(found.state.type)) return null;
  // The completed state Linear lists first by position, when a team has more than one.
  const [target] = found.team.states.nodes.filter(({ type }) => type === "completed").sort((a, b) => a.position - b.position);
  if (target === undefined) return `${identifier}'s team has no completed state, so it stays in ${found.state.name}`;
  // The move comes first: if the comment then fails, the next refresh finds the ticket completed and does nothing, rather than posting the comment twice.
  await setState(client, identifier, found.id, target.id, target.name);
  await postComment(client, { identifier, id: found.id }, comment);
  return null;
}

async function undoAutomaticCompletionOf(client: Client, identifier: string, comment: string): Promise<AutomaticCompletionUndo> {
  const found = await issue<Completed>(client, identifier, COMPLETED);
  if (found === null) throw new Error(noMatchFor(identifier));
  if (found.state.type !== "completed") return { reopened: null, by: "none", note: null };
  const { by, from } = completionOf(found.history.nodes, found.state.id);
  if (by === "person") return { reopened: null, by, note: null };
  if (by === "unknown") return { reopened: null, by, note: `Linear's history does not say who moved ${identifier} to ${found.state.name}` };
  if (from === null) return { reopened: null, by, note: `Linear's history does not say which state ${identifier} was in before ${found.state.name}` };
  const target = found.team.states.nodes.find(({ id }) => id === from.id);
  if (target === undefined) return { reopened: null, by, note: `${identifier}'s team has no state ${from.name} any more, so it stays in ${found.state.name}` };
  // The move comes first, as `completeTicket`'s does: a comment that then fails leaves the ticket put back, and the next refresh finds nothing completed to undo.
  await setState(client, identifier, found.id, target.id, target.name);
  await postComment(client, { identifier, id: found.id }, comment);
  return { reopened: { from: target.name, to: found.state.name }, by, note: null };
}

async function restoreStateOf(client: Client, identifier: string, move: StateMove): Promise<string | null> {
  const found = await issue<Stateful>(client, identifier, STATEFUL);
  // A ticket Linear no longer has has nothing to put back, and must not hold its run on the board for ever.
  if (found === null) return `${noMatchFor(identifier)}, so nothing was put back to ${move.from}`;
  // Only while the ticket is still where the board put it: a person who has moved it since has moved it on, and that is theirs to keep.
  if (found.state.name !== move.to) return null;
  const target = found.team.states.nodes.find(({ name }) => name === move.from);
  if (target === undefined) return `${identifier}'s team has no state named ${move.from}, so it stays in ${found.state.name}`;
  await setState(client, identifier, found.id, target.id, move.from);
  return null;
}

async function moveWorking(client: Client, identifier: string, state: string): Promise<Readonly<{ moved: StateMove | null; note: string | null }>> {
  const found = await issue<Stateful>(client, identifier, STATEFUL);
  if (found === null) throw new Error(noMatchFor(identifier));
  return moveTo(client, identifier, found, state, BEFORE_WORK);
}

async function attachPlanTo(client: Client, identifier: string, files: readonly string[], state: string | null): Promise<string | null> {
  const found = await issue<Planning>(client, identifier, `${STATEFUL} ${ATTACHMENTS}`);
  if (found === null) throw new Error(noMatchFor(identifier));
  const attached = new Set(uploadsIn(found).map(({ title }) => title));
  for (const path of files) {
    const title = basename(path);
    if (!attached.has(title)) await attachFile(client, found.id, path, title);
  }
  return state === null ? null : (await moveTo(client, identifier, found, state, BEFORE_PLANNING)).note;
}

async function blockersOf(client: Client, keys: readonly string[]): Promise<ReadonlyMap<string, readonly Blocker[]>> {
  // Linear stores "A blocks B" once, on A: B reads its blockers as the inverse relations of type `blocks`.
  type Related = { inverseRelations: { nodes: { type: string; issue: { identifier: string; branchName: string; state: { type: string; name: string } } & Attached }[] } };
  const found = await eachIssue<Related>(client, keys, `inverseRelations(includeArchived: true) { nodes { type issue { identifier branchName state { type name } ${ATTACHED_PULLS} } } }`);
  return new Map([...found].map(([key, node]) => [key, node.inverseRelations.nodes.filter(({ type }) => type === "blocks")
    .map(({ issue }): Blocker => {
      const titles = linkedTitles(issue);
      return { key: issue.identifier, state: issue.state.type, status: issue.state.name, branch: issue.branchName, pulls: linkedPulls(issue), ...(Object.keys(titles).length === 0 ? {} : { titles }) };
    })]));
}

async function assignedTickets(client: Client, pick: PickScope): Promise<Ticket[]> {
  const list = pickQuery(pick);
  const tickets: Ticket[] = [];
  let after: string | null = null;
  do {
    after = await collectTickets(client, { list, after }, tickets);
  } while (after !== null);
  return tickets;
}

/** Reads with `client` the page of the `asked` list after its cursor, adds its tickets to `tickets`, and answers the next cursor, or null after the last page. */
async function collectTickets(client: Client, asked: Readonly<{ list: PickQuery; after: string | null }>, tickets: Ticket[]): Promise<string | null> {
  const { list, after } = asked;
  const page = pageOf(list.page(await query<unknown>(client, list.text, { ...list.variables, after })));
  tickets.push(...page.tickets);
  return page.next;
}

