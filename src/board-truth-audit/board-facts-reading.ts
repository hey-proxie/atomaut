/**
 * The reads that build the board-truth audit's facts from the code host, the herdr listing and the ticket port. A read that fails is `null` (UNREAD), never an empty list.
 */

import { listingIsComplete, readAgents } from "../agents/herdr-agents.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import { rows } from "../plugins/rows.ts";
import { TRACKER, githubTicketAdapter } from "../ticket-port/github-adapter.ts";
import type { GhRun } from "../board/board-data.types.ts";
import { DAY_MS } from "./board-truth-shapes.ts";
import type { BoardFacts, BoardRow, DeclaredTracker, EpicChildren, OtherTracker, RoadmapNode, RowRoadmaps } from "./board-truth-shapes.types.ts";
import type { BoardFactsOptions, ChildRef, DayReadInput, EpicChildrenAccumulator, EpicChildrenInput, EpicChildrenOutcome, EpicChildrenRead, EpicChildrenScope, OtherTrackerReads, ProseFactsInput, ReadOutcome, ReadThunk } from "./board-facts-reading.types.ts";
import { isEpicAllClosed, nonBuildKindOf, rulingUrlsOf } from "./row-readings.ts";
import { commentsToJudge, handoffsIn, isReadingWithoutField } from "./prose-questions.ts";
import type { TicketItem } from "../ticket-port/port.types.ts";

/**
 * @param arguments_ the arguments of the `gh` call
 * @returns gh's stdout, started by the code host with the 256 MiB this audit has always allowed
 */
export const gh = (arguments_: string[]): string => rows().runnerWith({ maxBuffer: 256 * 1024 * 1024 })(arguments_);

const OPEN_ROW_FIELDS = "number,title,body,labels,state,comments,subIssuesSummary,createdAt,blockedBy";
/** What the audit asks of the tracker: the open rows it judges, the newest closed rows (no body: 2.4 MB of the 2.5 MB the read measured) and the newest merged pull requests. */
const OPEN_ROWS_LIMIT = 1000;
const CLOSED_ROWS_LIMIT = 500;
const CLOSED_ROW_FIELDS = "number,title,state,stateReason";
const MERGED_PRS_LIMIT = 200;
const MERGED_PR_FIELDS = "number,body,mergedAt";

/** A comment's own URL, as the chairman's ruling line names it: `https://github.com/<owner>/<repo>/issues/<n>#issuecomment-<id>`. */
const COMMENT_URL = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/(?:issues|pull)\/\d+#issuecomment-(\d+)$/;
/** The sub-issues the ticket port's item read asks (`ITEM_QUERY`, `subIssues(first: 50)`), with no total. A list of exactly this many may be cut short, so it is UNREAD. */
const PORT_CHILDREN_CAP = 50;

/**
 * THE READS THE NINE QUESTIONS NEED; one that fails is `null` (UNREAD), never an empty list. Live sessions come from `herdr`'s workspace list, and a partial listing is
 * UNREAD too (it would read every holder as gone). Merged PRs are the newest 200 and closed rows the newest 500, which cover a day's closers and the rows a duplicate is
 * likely to repeat. The closed rows ask for no body, since no question reads it.
 * THE TICK HANDS ITS OWN READS IN. `openRows` is the open list the gate already holds (so the 1000-row read, comments and all, is not made a second time) and `waitFacts` the
 * facts its wait pass built; a caller that gives neither gets the old behaviour, the open rows read here and the wait facts `null` (unread).
 * THE `Roadmap` VALUES are one more read per tracker, `readRoadmaps`: the rows' own and their parents' (`gh issue list` carries neither), in ONE aliased GraphQL request per 50 rows.
 * EVERY KEYED TRACKER IS READ TOO, by the same three reads aimed at its own repository (its merged PRs from the code repository of the same key). `repo` stays the first tracker's: the
 * tick hands its rows in and the table is posted there. A tracker whose open rows are refused is `facts: null` with what `gh` said, so it is named unread and the first tracker's rows still stand.
 * @param repository the tracker's `owner/name`
 * @param io the reads and inputs, all optional
 * @param io.run the function that runs `gh`, by default the code host's
 * @param io.agents the function that lists the live herdr agents
 * @param io.now the clock, in epoch ms
 * @param io.openRows the open rows the gate already holds, so the 1000-row read, comments and all, is not made a second time; absent, they are read here
 * @param io.waitFacts the wait facts the gate's wait pass built, or `null`
 * @param io.trackers the declared trackers, by default the home project's
 * @returns `openRows` is not guarded: a refused open-row read throws, because there is no board to read without it
 */
export function readBoardFacts(repository: string, { run = gh, agents = readAgents, now = Date.now(), openRows: given, waitFacts = null, trackers = declaredTrackers() }: BoardFactsOptions = {}): BoardFacts {
  const openRows = given ?? rows().rowsListedIn({ repo: repository, state: "open", limit: OPEN_ROWS_LIMIT, fields: OPEN_ROW_FIELDS, run });
  const closedRows = orUnread(() => rows().rowsListedIn({ repo: repository, state: "closed", limit: CLOSED_ROWS_LIMIT, fields: CLOSED_ROW_FIELDS, run }));
  const mergedPrs = orUnread(() => rows().pullsListedIn({ repo: repository, state: "merged", limit: MERGED_PRS_LIMIT, fields: MERGED_PR_FIELDS, run }));
  const listed = agents();
  const liveSessions = listed !== null && listingIsComplete(listed) ? listed.map((a) => a.label) : null;
  const roadmaps = readRoadmaps(repository, openRows, run);
  const epicChildren = readEpicChildren(repository, openRows, run);
  const others = trackers.filter((tracker) => tracker.key !== "").map((tracker) => readOtherTracker(tracker, { run, now, liveSessions }));
  return { now, repo: repository, openRows, closedRows, mergedPrs, liveSessions, waitFacts, roadmaps, ...epicChildren, ...(others.length > 0 && { others }) };
}

function orUnread<T>(read: ReadThunk<T>): T | null {
  try {
    return read();
  } catch {
    return null;
  }
}

/** The declared trackers with the code repository of the same key beside each. Read on use, so a file that never reads a second tracker never needs the declaration. */
function declaredTrackers(): DeclaredTracker[] {
  const { tracker, code } = homeProjectDeclaration();
  return tracker.map(({ key, repo }) => ({ key, repo, ...(code.some((c) => c.key === key) && { codeRepo: code.find((c) => c.key === key)?.repo }) }));
}

/**
 * ONE KEYED TRACKER'S FACTS. Its open rows are read with their comments (nobody hands them in), its sessions are the org's, and its wait facts are `null`: they are built by the gate for the first tracker's rows.
 * @param tracker the declared tracker
 * @param tracker.key the tracker's key
 * @param tracker.repo the tracker's `owner/name`
 * @param tracker.codeRepo the code repository of the same key, when one is declared
 * @param io the reads and the clock
 * @param io.run the function that runs `gh`
 * @param io.now the clock, in epoch ms
 * @param io.liveSessions the live sessions, or `null` when they were not read
 */
function readOtherTracker({ key, repo, codeRepo }: DeclaredTracker, { run, now, liveSessions }: OtherTrackerReads): OtherTracker {
  const opened = readOrWhy(() => rows().rowsListedIn({ repo, state: "open", limit: OPEN_ROWS_LIMIT, fields: OPEN_ROW_FIELDS, run }));
  if ("why" in opened) return { key, repo, facts: null, why: opened.why };
  const openRows = opened.value;
  const closedRows = orUnread(() => rows().rowsListedIn({ repo, state: "closed", limit: CLOSED_ROWS_LIMIT, fields: CLOSED_ROW_FIELDS, run }));
  const mergedPrs = codeRepo === undefined ? null : orUnread(() => rows().pullsListedIn({ repo: codeRepo, state: "merged", limit: MERGED_PRS_LIMIT, fields: MERGED_PR_FIELDS, run }));
  return { key, repo, facts: { now, repo, openRows, closedRows, mergedPrs, liveSessions, waitFacts: null, roadmaps: readRoadmaps(repo, openRows, run) } };
}

function readOrWhy<T>(read: ReadThunk<T>): ReadOutcome<T> {
  try {
    return { value: read() };
  } catch (error) {
    return { why: (Error.isError(error) ? error.message : String(error)).split("\n", 1)[0] };
  }
}

const ROADMAP_ROWS_PER_REQUEST = 50;

/**
 * THE `Roadmap` FACTS: each open row's items and its parent's and grandparent's, ONE aliased request per 50 rows (a board of 65 is two requests, about two points of GraphQL, each tick).
 * It is aliased by row number rather than a project-items walk because the walk pages every row the board ever held, closed ones included, and this asks only for the rows the audit judges.
 * A refused or misshapen answer is `null` (UNREAD), never an empty map: an empty map would say every row agrees.
 * @param repository the tracker's `owner/name`
 * @param openRows the open rows, each read for its roadmap items
 * @param run the function that runs `gh`
 */
function readRoadmaps(repository: string, openRows: BoardRow[], run: GhRun): RowRoadmaps | null {
  return orUnread(() => roadmapsOfRows(repository, openRows, run));
}

function roadmapsOfRows(repository: string, openRows: BoardRow[], run: GhRun): RowRoadmaps {
  const found: RowRoadmaps = {};
  for (let from = 0; from < openRows.length; from += ROADMAP_ROWS_PER_REQUEST) {
    Object.assign(found, roadmapsOfBatch(repository, openRows.slice(from, from + ROADMAP_ROWS_PER_REQUEST), run));
  }
  return found;
}

function roadmapsOfBatch(repository: string, batch: BoardRow[], run: GhRun): RowRoadmaps {
  const answer = rows().roadmapFactsOf({ repo: repository, numbers: batch.map((row) => row.number), run });
  const found: RowRoadmaps = {};
  for (const row of batch) {
    const node = answer[`r${row.number}`];
    if (node) found[row.number] = roadmapNodeOf(node);
  }
  return found;
}

/**
 * @param issue a GraphQL `Issue` node with the fields `plugins/github/rows/board-rows.ts`'s `ROADMAP_ISSUE_FIELDS` asks for, and up to two `parent` levels
 * @returns THROWS on a node that is not shaped so, or whose items were cut short
 */
function roadmapNodeOf(issue: any): RoadmapNode {
  const items = issue?.projectItems;
  const isMalformedItems = typeof issue?.number !== "number" || !Array.isArray(items?.nodes) || (items.totalCount ?? items.nodes.length) > items.nodes.length;
  if (isMalformedItems) {
    throw new Error(`roadmap read: #${issue?.number} came back without all of its project items`);
  }
  return { ref: `${issue.repository?.nameWithOwner}#${issue.number}`,
    items: items.nodes.map((node: any) => ({ project: `${node.project.owner.login}/${node.project.number}`, value: node.value?.name ?? node.value?.text ?? null })),
    parent: issue.parent ? roadmapNodeOf(issue.parent) : null };
}

/**
 * THE CHILDREN OF EACH OPEN EPIC WHOSE CHILDREN ARE ALL CLOSED, read through the ticket port (ADR 0046): one `readItem` for the epic, one per child for its title,
 * body and state (`done` is a closed child), and one `gh api` read per `Chairman-ruling:` URL that a non-build child carries, for its author. Nothing is read for an epic that is not all
 * closed, or for a build row's ruling lines (no question asks them). A refused read, or a child list of exactly the port's cap (it may be cut short), THROWS inside and is `null` (UNREAD):
 * an empty list would say the outcome agrees with its children, and a ruling that could not be read is not a ruling that is missing. The null carries the thrown message as `epicChildrenWhy`, so the
 * question it leaves unread says what failed.
 * A CHILD IS READ THROUGH THE PORT SCOPED TO ITS OWN REPOSITORY: the port answers only for the scope it was built for, so a child of an epic in another repository
 * is `null` through the epic's port, and the whole question went unread every tick.
 * @param repository the tracker's `owner/name`
 * @param openRows the open rows, each asked for its closed children when all of them are closed
 * @param run the function that runs `gh`
 */
function readEpicChildren(repository: string, openRows: BoardRow[], run: GhRun): EpicChildrenOutcome {
  const port = githubTicketAdapter({ run, scope: repository });
  const read = readOrWhy(() => epicChildrenFacts({ openRows, port, repo: repository, run }));
  return "why" in read ? { epicChildren: null, epicChildrenWhy: read.why } : { epicChildren: read.value };
}

function epicChildrenFacts({ openRows, port, repo, run }: EpicChildrenScope): EpicChildren {
  const byEpic: Record<number, BoardRow[]> = {};
  const rulings: Record<string, string | null> = {};
  const allClosed = openRows.filter(isEpicAllClosed);
  for (const epic of allClosed) {
    addEpicChildren({ epic, port, repo, run, byEpic, rulings });
  }
  return { byEpic, rulings };
}

function addEpicChildren(into: EpicChildrenAccumulator): void {
  const { byEpic, rulings, run } = into;
  const read = epicChildrenOf(into);
  byEpic[into.epic.number] = read.closed;
  for (const url of read.rulingUrls) {
    rulings[url] ??= authorOfComment(url, run);
  }
}

function epicChildrenOf({ epic, port, repo, run }: EpicChildrenInput): EpicChildrenRead {
  const parent = port.readItem({ tracker: TRACKER, scope: repo, id: epic.number });
  if (parent === null || parent.relations.children.length >= PORT_CHILDREN_CAP) throw new Error(`#${epic.number} came back without all of its children`);
  const items = parent.relations.children.map((ref) => childOf(epic.number, ref, githubTicketAdapter({ run, scope: ref.scope }).readItem(ref)));
  const closed: BoardRow[] = items.filter((item) => item.state === "done").map((item) => ({ number: item.ref.id, title: item.title, body: item.body, state: "CLOSED" }));
  return { closed, rulingUrls: closed.filter((c) => nonBuildKindOf(c) !== null).flatMap((child) => rulingUrlsOf(child.body)) };
}

/**
 * The child a ticket port returned, or the throw for a child it did not return.
 * @param epicNumber the number of the epic that lists the child
 * @param ref the child as the epic lists it
 * @param item what the port returned for the child, or `null`
 */
function childOf(epicNumber: number, ref: ChildRef, item: TicketItem | null): TicketItem {
  if (item === null) throw new Error(`a child of #${epicNumber}, ${ref.scope}#${ref.id}, was not returned by the ticket port`);
  return item;
}

/**
 * THE LOGIN THAT POSTED THE COMMENT A `Chairman-ruling:` URL NAMES. A URL that is not a comment's own (`.../issues/<n>#issuecomment-<id>` or the pull-request form) is `null`: it cannot be
 * verified, so it does not count. A failed `gh api` read THROWS, as the rest of `readEpicChildren` does.
 * @param url the `Chairman-ruling:` URL
 * @param run the function that runs `gh`
 */
function authorOfComment(url: string, run: GhRun): string | null {
  const match = COMMENT_URL.exec(url);
  if (match === null) return null;
  const [, owner, name, id] = match;
  return rows().commentAuthorOf({ repo: `${owner}/${name}`, id, run }) || null;
}

/**
 * THE DAY'S COMMENTS AND THE EVIDENCE THEY NEED, read once per edition day by `postDaysTable` and never by the tick: the tick's open rows carry comments for CLAIMED rows only, and a
 * handoff is as likely on a parked or closed one. ONE paginated REST call lists every comment of the last day in the repository (measured: 899 comments, 9 pages, 1.0 MB, so it is not a per-tick read); the org accounts' are kept and grouped by row. Then ONE call for the issues created in the day (who filed what, when) and ONE per row
 * holding a handoff comment, for its `labeled` events. REST spends the core pool, not GraphQL's. A refused read is `null` (UNREAD), never "no evidence", which would flag every handoff.
 * THE ROWS CARRY THEIR STATE: the comment list has none, so the issues read (made whenever a comment could raise a finding, and then also the evidence) marks a row it lists as closed `CLOSED`, which
 * `commentsToJudge` skips, and the events are read for open rows only. A row the list does not hold keeps no `state` and is judged as before.
 * Orders are not evidence here: the queue is local state the audit cannot see, so a handoff answered ONLY by an order is flagged, and the label the order also needs is the remedy.
 * @param input the repository, the reader and the clock
 * @param input.repo the tracker's `owner/name`
 * @param input.run the function that runs `gh`
 * @param input.now the clock, in epoch ms
 * @returns facts for `proseAudit` alone: only `openRows` and `proseEvidence` mean anything
 */
export function readProseFacts({ repo, run, now }: ProseFactsInput): BoardFacts | null {
  const since = new Date(now - DAY_MS).toISOString().replace(/\.\d+Z$/, "Z");
  return orUnread(() => dayProseFacts({ repo, run, now, since }));
}

function dayProseFacts({ repo, run, now, since }: DayReadInput): BoardFacts {
  const facts = dayCommentFacts({ repo, run, now, since });
  const askable = commentsToJudge(facts).some(({ text }) => handoffsIn(text).length > 0 || isReadingWithoutField(text));
  if (!askable) return { ...facts, proseEvidence: { rows: [], labelEvents: [] } };
  const issues = rows().issuesSinceOf({ repo, since, run });
  const closed = new Set(issues.filter((issue) => issue.state === "closed").map((issue) => issue.number));
  const stated = { ...facts, openRows: facts.openRows.map((row) => closed.has(row.number) ? { ...row, state: "CLOSED" } : row) };
  const needing = [...new Set(commentsToJudge(stated).filter(({ text }) => handoffsIn(text).length > 0).map(({ row }) => row.number))];
  const labelEvents = needing.flatMap((n) => rows().labeledEventsOfRow({ repo, number: n, run }));
  return { ...stated, proseEvidence: { rows: issues.map(({ author, createdAt, text }) => ({ author, createdAt, text })), labelEvents } };
}

function dayCommentFacts({ repo, run, now, since }: DayReadInput): BoardFacts {
  const comments = rows().orgCommentsSinceOf({ repo, since, loginPrefix: "a11ign-", run });
  const byRow = new Map();
  for (const c of comments) byRow.set(c.number, [...(byRow.get(c.number) ?? []), c]);
  const openRows = [...byRow].map(([number, rowComments]) => ({ number, labels: [], comments: rowComments }));
  return { now, openRows, closedRows: null, mergedPrs: null, liveSessions: null, waitFacts: null };
}
