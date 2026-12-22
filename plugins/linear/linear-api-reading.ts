/**
 * Split out of `plugins/linear/linear.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: ATTACHMENTS, Attached, Attachments, BEFORE_PLANNING, BEFORE_WORK, CLAIMS, CLAIM_PREFIX, Client, Completed, Connection, FILE_NAME, FINISHED_TYPES, Fetch, HistoryMove, ISSUE_FIELDS, IssueNode, KEYWORDS, LABELS, LINEAR_API, NOT_OPEN, OPEN_CHILDREN, Operation, PEOPLE_PAGE, PickQuery, Planning, SEARCH_RESULTS, STATE_BATCH, Sent, Stateful, TICKET_KEY, UPLOADS, UPLOAD_ORIGIN, Upload, addBlockersTo, answered, attachFile, attachedUploads, callsOf, collectIssues, commentOn, completionOf, createOnce, deleteAttachment, detachPlanOf, downloadName, downloadTicket, downloadUpload, eachIssue, issue, linkedPulls, linkedTitles, me, moveTo, noMatchFor, once, operate, orThrow, post, postComment, pullState, query, reasonOf, recordBlocker, reportAnswered, searchOf, searchQuery, send, setState, textsOf, toTicket, updateTicketTextOf, uploadLinks, uploadsIn. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import type { ServiceCall } from "../../src/plugins/manifest.ts";
import { failureOf, logged } from "./call-line.ts";
import { describeCounts, type CallLog } from "./call-log.ts";
import { OPEN } from "./setup.ts";
import { type Create, type LinearCalls } from "./tracker-writes.ts";
import type {
  Assignee, Keywords, PullState, StateMove, Ticket, TicketLabel, TicketText, SearchOptions,
} from "../../src/plugins/contracts/tracker.ts";

export const LINEAR_API = "https://api.linear.app/graphql";

/**
 * The words Linear's GitHub integration reads in a pull request's body: `Closes` completes its ticket on merge, `Refs` only links it. Linear reads any of `closingWords` followed by a key ANYWHERE in the
 * body, a code span or a quoted example included, and completes the ticket on merge whatever else the body says (A11-178): its documented magic words are close, fix, resolve, complete and implement,
 * each with its -s, -d or -ed, and -ing forms.
 */
export const KEYWORDS: Keywords = Object.freeze({
  closing: "Closes", nonClosing: "Refs",
  closingWords: Object.freeze([
    "close", "closes", "closed", "closing", "fix", "fixes", "fixed", "fixing", "resolve", "resolves", "resolved", "resolving",
    "complete", "completes", "completed", "completing", "implement", "implements", "implemented", "implementing",
  ]),
});

/** Linear stores uploads here, and only a request carrying the key may read one. */
const UPLOADS = /https:\/\/uploads\.linear\.app\/[^\s)"'<>]+/g;

const UPLOAD_ORIGIN = "https://uploads.linear.app/";

/** A tracker key, split into its team and number. */
const TICKET_KEY = /^([A-Za-z][A-Za-z0-9]*)-(\d+)$/;

/** Keys read in one batched request: each is an aliased query, and a long query text is one Linear may refuse. */
const STATE_BATCH = 25;

/** A ticket's attachments: Linear's first page of 50, read the same way for the board's list and for a worker's download. */
export const ATTACHMENTS = "attachments(first: 50) { nodes { url title } }";

/**
 * A ticket's open sub-issues, by key: Linear's first page of 50, filtered by state type as the Pick list is, so a sub-issue finished, canceled or
 * a duplicate does not count and an epic whose parts are all done reads as an ordinary ticket. Read with the list, in the same request.
 */
const OPEN_CHILDREN = 'children(first: 50, filter: { state: { type: { nin: ["completed", "canceled", "duplicate"] } } }) { nodes { identifier } }';

/**
 * A ticket's labels, each with the label group above it (Linear's parent label), so the Pick view can make a filter row of each group: Linear's
 * first page of 50, which no ticket comes near. Read with the list, in the same request. Only a group's name is read, as only its name is shown.
 */
const LABELS = "labels(first: 50) { nodes { name parent { name } } }";

export const ISSUE_FIELDS = `identifier title description updatedAt url branchName priority state { name position type } team { key } project { name summary: description } assignee { id name } parent { identifier } ${OPEN_CHILDREN} ${ATTACHMENTS} ${LABELS}`;

/** The words a claim comment starts with: `atomaut: claimed by <claimant>` (A11-168). The tracker is asked only for comments that start with them. */
export const CLAIM_PREFIX = "atomaut: claimed by ";

/** A ticket's claim comments with their times: Linear's first page of 50, which a ticket comes nowhere near, since a claim is written only when the claimant changes. */
export const CLAIMS = `comments(first: 50, filter: { body: { startsWith: ${JSON.stringify(CLAIM_PREFIX)} } }) { nodes { body createdAt } }`;

/** A file name that is safe as it stands: no folder, and an extension. A plan's attachment title is one. */
const FILE_NAME = /^[\w.-]+\.\w{1,8}$/;

export type Fetch = typeof fetch;

export type IssueNode = {
  identifier: string; title: string; description: string | null; updatedAt: string; createdAt?: string; url: string; branchName: string; priority: number;
  state: { name: string; position: number; type: string }; team: { key: string }; project: { name: string; summary: string | null } | null; assignee: Assignee | null; parent: { identifier: string } | null;
  /** Absent from an answer to a query that did not ask for it: such a ticket is read as having none. */
  children?: { nodes: { identifier: string }[] };
  /** Absent from an answer to a query that did not ask for them: such a ticket is read as having none. */
  labels?: { nodes: { name: string; parent: { name: string } | null }[] };
} & Attachments;

type Attachments = { attachments?: { nodes: { url: string; title: string }[] } };

/** A ticket's links, as read for the state of its pull requests. Linear's GitHub integration keeps each one's state in its metadata. */
export type Attached = { attachments: { nodes: { url: string; sourceType: string; title?: string | null; metadata: { status?: string } | null }[] } };

/** What attaching a plan reads of its ticket: its id, its state's type, its team's states, and the files already attached. */
export type Planning = Stateful & Attachments;

/** What moving a ticket's state reads of it: its id, its state's type and name, and the states its team has, with each one's type and position. */
export type Stateful = { id: string; state: { type: string; name: string }; team: { states: { nodes: { id: string; name: string; type: string; position: number }[] } } };

/** The state types a ticket is finished in: a ticket of one is left alone when a run's pull request merges. */
export const FINISHED_TYPES = new Set(["completed", "canceled", "duplicate"]);

/** Linear's answer to a request to upload a file: where to PUT it, with which headers, and the address it is then read from. */
type Upload = { fileUpload: { success: boolean; uploadFile: { uploadUrl: string; assetUrl: string; headers: { key: string; value: string }[] } | null } };

/** The state types a plan moves a ticket on from: new work only, never work already planned or started back. */
export const BEFORE_PLANNING = new Set(["backlog", "triage"]);

/** The state types a worker starting moves a ticket on from: any work not yet started, a planned ticket included. */
export const BEFORE_WORK = new Set([...BEFORE_PLANNING, "unstarted"]);

/** One page of a list of tickets, as Linear answers it. */
export type Connection = { nodes: IssueNode[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };

/** How the Pick view's list is read: the query, its variables beside the page cursor `after`, and where the page sits in the answer. */
export type PickQuery = Readonly<{ text: string; variables: Readonly<Record<string, string>>; page: (data: unknown) => Connection }>;

/** Pages of the people read, which carry only the assignee, so a page can be large. */
export const PEOPLE_PAGE = 250;

/**
 * The seams every call to Linear goes through: the key, which goes only to Linear, the `fetch` that sends it (the board gives one that opens a connection for each call, so none can be stale: A11-359), the
 * board's outside client (`outside`), which times, retries, holds off and counts each call (A11-436), the log of attempts kept for doctor, and where a failed attempt is said.
 */
export type Client = Readonly<{ key: string; request: Fetch; outside: ServiceCall; calls: CallLog; log: (line: string) => void }>;

/**
 * A call made once, with nothing to time, retry or class it: what a source made without the board's client does (onboard's key check, which has its own time, and a process that is not the board). The attempt
 * is still told, so the log doctor reads counts it: a throw as a failed attempt, an answer as a good one.
 */
export const once: ServiceCall = async (attempt, options = {}) => {
  try {
    const value = await attempt(new AbortController().signal);
    return reportAnswered(value, options.onAttempt);
  } catch (err) {
    options.onAttempt?.({ failed: true, failure: err, kind: null, threw: true, retryInMs: null });
    throw err;
  }
};

/** Reports to `onAttempt` that an attempt answered, and passes its `value` on. */
function reportAnswered<T>(value: T, onAttempt: NonNullable<Parameters<ServiceCall>[1]>["onAttempt"]): T {
  onAttempt?.({ failed: false, failure: null, kind: null, threw: false, retryInMs: null });
  return value;
}

/** A call's address and request, and who is told when an attempt of it may have reached Linear and got no answer. */
type Sent = Readonly<{ url: string; init: RequestInit; unanswered?: () => void }>;

/** A GraphQL operation: its text and its variables, and who is told of an attempt that got no answer. */
type Operation = Readonly<{ text: string; variables: Record<string, unknown>; unanswered?: () => void }>;

/** A move Linear's history records: when, the states it left and entered, and who made it. A person is its `actor`; an integration is its `botActor`, with no person. */
export type HistoryMove = {
  createdAt: string; toState: { id: string } | null; fromState: { id: string; name: string } | null; actor: { id: string } | null; botActor: { name: string | null } | null;
};

/** What undoing a completion reads of its ticket: its id, the state it is in, its team's states, and the newest of its history. */
export type Completed = { id: string; state: { id: string; type: string; name: string }; team: { states: { nodes: { id: string; name: string; type: string }[] } }; history: { nodes: HistoryMove[] } };

/** How many tickets a search answers: the first page of Linear's ranking, which is what a person reads. */
export const SEARCH_RESULTS = 25;

/** The state types of a ticket that is not open, as {@link OPEN} leaves them out. */
const NOT_OPEN = ["completed", "canceled", "duplicate"];

/** The calls to Linear bound to `client`, as contract 1.10's writes (`tracker-writes.ts`) and 1.11's upkeep (`archive.ts`) make them. */
export const callsOf = (client: Client): LinearCalls => ({
  query: (text, variables) => query(client, text, variables),
  issue: (identifier, fields) => issue(client, identifier, fields),
  create: (creation) => createOnce(client, creation),
  setState: (identifier, id, stateId, state) => setState(client, identifier, id, stateId, state),
  noMatchFor,
});

/**
 * The open tickets of the whole workspace that match `text`, whoever holds them and whatever their project (A11-378). A key (`A11-12`) is also read by key, so the ticket it names comes first
 * even where Linear's ranking puts it lower; a closed ticket by that key is left out, as the search leaves closed ones out, unless `closed` asks for closed tickets too (contract 1.10). Empty words find nothing.
 */
export async function searchOf(client: Client, text: string, options: SearchOptions): Promise<Ticket[]> {
  const term = text.trim();
  if (term === "") return [];
  const closed = options.closed === true;
  const found = (await query<{ searchIssues: { nodes: IssueNode[] } }>(client, searchQuery(options), { term })).searchIssues.nodes.map(toTicket);
  if (!TICKET_KEY.test(term)) return found;
  const named = await issue<IssueNode>(client, term, ISSUE_FIELDS);
  const skipNamed = named === null || (!closed && NOT_OPEN.includes(named.state.type));
  if (skipNamed) return found;
  return [toTicket(named), ...found.filter(({ key }) => key !== named.identifier)];
}

export function toTicket(node: IssueNode): Ticket {
  return Object.freeze({
    key: node.identifier, title: node.title, description: node.description ?? "", updatedAt: node.updatedAt, ...(node.createdAt === undefined ? {} : { createdAt: node.createdAt }), url: node.url, branch: node.branchName,
    status: node.state.name, statusType: node.state.type, statusOrder: node.state.position, team: node.team.key, project: node.project?.name ?? null, projectSummary: node.project?.summary ?? null, priority: node.priority,
    assignee: node.assignee ?? null, parent: node.parent?.identifier ?? null,
    children: (node.children?.nodes ?? []).map(({ identifier }) => identifier),
    uploads: uploadsIn(node).map(({ title }) => title),
    labels: (node.labels?.nodes ?? []).map(({ name, parent }): TicketLabel => Object.freeze({ name, group: parent?.name ?? null })),
  });
}

/**
 * The search of the whole workspace's open tickets by words (A11-378): Linear's `searchIssues`, the words passed as a variable. With `closed` (contract 1.10, A11-476) it drops the open filter and asks for
 * archived tickets too, since Linear archives a closed ticket after a while. PURE.
 */
export const searchQuery = (options: SearchOptions = {}): string =>
  `query($term: String!) { searchIssues(term: $term, first: ${SEARCH_RESULTS}${options.closed === true ? ", includeArchived: true" : `, filter: { ${OPEN} }`}) { nodes { ${ISSUE_FIELDS} } } }`;

export async function downloadTicket(client: Client, ticket: Ticket, dir: string): Promise<string[]> {
  const linked = uploadLinks(ticket.description);
  const attached = (await attachedUploads(client, ticket.key)).filter(({ url }) => !linked.includes(url));
  const files = [...linked.map((url) => ({ url, title: null })), ...attached];
  const paths: string[] = [];
  for (const [index, file] of files.entries()) {
    const path = await downloadUpload(client, { ...file, position: index + 1 }, dir);
    if (path !== null) paths.push(path);
  }
  return paths;
}

/** Saves the `upload`, fetched by `client`, in `dir` under its download name, and answers the path, or null when Linear's storage refuses it. */
async function downloadUpload(client: Client, upload: Readonly<{ url: string; title: string | null; position: number }>, dir: string): Promise<string | null> {
  const response = await send(client, { url: upload.url, init: { headers: { Authorization: client.key } } });
  if (!response.ok) return null;
  const path = join(dir, downloadName(upload.position, upload.url, upload.title, response.headers.get("content-type") ?? ""));
  writeFileSync(path, Buffer.from(await response.arrayBuffer()));
  return path;
}

/** Every Linear upload a description links to, once each, in the order they appear. PURE. */
export function uploadLinks(description: string): string[] {
  return [...new Set(description.match(UPLOADS) ?? [])];
}

/** The name the `position`th download is saved as: its attachment title when that names a file, or else `attachment-<position>` and an extension. PURE. */
export function downloadName(position: number, link: string, title: string | null, contentType: string): string {
  if (title !== null && FILE_NAME.test(title)) return `attachment-${position}-${title}`;
  const extension = extname(new URL(link).pathname) || (contentType.startsWith("image/") ? `.${contentType.slice(6).split(";")[0]}` : "");
  return `attachment-${position}${extension}`;
}

/** The uploads attached to a ticket. */
async function attachedUploads(client: Client, identifier: string): Promise<{ url: string; title: string }[]> {
  const found = await issue<Attachments>(client, identifier, ATTACHMENTS);
  return found === null ? [] : uploadsIn(found);
}

/**
 * The attachments that are uploads, as Linear lists them beside a ticket's description; a link to elsewhere, such as a pull request, is left out.
 * Anchored at the upload origin, because every download carries the key: a link that only mentions an upload goes somewhere else. PURE.
 */
export const uploadsIn = (node: Attachments): { url: string; title: string }[] => (node.attachments?.nodes ?? []).filter(({ url }) => url.startsWith(UPLOAD_ORIGIN));

/** Post `body` on the ticket `identifier`, in whatever state it is in (A11-173). */
export async function commentOn(client: Client, identifier: string, body: string): Promise<void> {
  const found = await issue<{ id: string }>(client, identifier, "id");
  if (found === null) throw new Error(noMatchFor(identifier));
  await postComment(client, { identifier, id: found.id }, body);
}

/** Post, through `client`, `body` as a comment on the ticket `id`, which is named `identifier` for the error that says so. The comment has an id of its own, so it is posted once however often the call is tried (HEY-272). */
export async function postComment(client: Client, { identifier, id }: Readonly<{ identifier: string; id: string }>, body: string): Promise<void> {
  const comment = randomUUID();
  const posted = await createOnce(client, {
    text: "mutation($id: String!, $issueId: String!, $body: String!) { commentCreate(input: { id: $id, issueId: $issueId, body: $body }) { success } }",
    variables: { id: comment, issueId: id, body },
    made: (data) => ((data as { commentCreate: { success: boolean } }).commentCreate.success ? true : null),
    find: async () => ((await query<{ comment: { id: string } | null }>(client, "query($id: String!) { comment(id: $id) { id } }", { id: comment })).comment === null ? null : true),
  });
  if (posted === null) throw new Error(`Linear did not post a comment on ${identifier}`);
}

/**
 * Run through `client` a create whose input names its own id (HEY-272) -- the mutation `text` with its `variables`, what its answer `made`, and how to `find` the thing by that id -- and answer what it made, or null when Linear did not make it. An attempt that got no answer may have been applied, so a create that then ends in any way but
 * success, the same id refused as taken included, asks for the thing by that id: found, the create succeeded. A lookup that fails leaves the create's own end.
 */
async function createOnce<T>(client: Client, { text, variables, made, find }: Create<T>): Promise<T | null> {
  let lost = false;
  const found = async (): Promise<T | null> => (lost ? find().catch(() => null) : null);
  const run = async (): Promise<T | null> => made(await operate(client, { text, variables, unanswered: () => { lost = true; } }));
  return run().then(async (answer) => answer ?? found(), async (err: unknown) => orThrow(await found(), err));
}

/** `found`, or a throw of `err` when nothing was. */
function orThrow<T>(found: T | null, err: unknown): T {
  if (found === null) throw err;
  return found;
}

export async function updateTicketTextOf(client: Client, identifier: string, text: Readonly<{ title?: string; description?: string }>): Promise<void> {
  const found = await issue<{ id: string }>(client, identifier, "id");
  if (found === null) throw new Error(noMatchFor(identifier));
  const { issueUpdate }: { issueUpdate: { success: boolean } } = await query(client,
    "mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success } }", { id: found.id, input: text });
  if (!issueUpdate.success) throw new Error(`Linear did not update the text of ${identifier}`);
}

/**
 * Who moved a ticket into the state `stateId` it is in now, and the state it left (A11-178): the newest history entry that entered `stateId`. A person's move has an `actor`; the integration's has a
 * `botActor` and no person, which is how Linear records the GitHub integration completing a ticket on merge. A person's move wins even where a bot is named beside it. An entry with neither, or no
 * entry at all, is `unknown`. PURE.
 */
export function completionOf(history: readonly HistoryMove[], stateId: string): Readonly<{ by: "integration" | "person" | "unknown"; from: { id: string; name: string } | null }> {
  const [newest] = history.filter(({ toState }) => toState?.id === stateId).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  if (newest === undefined) return { by: "unknown", from: null };
  const by = newest.actor !== null ? "person" : newest.botActor !== null ? "integration" : "unknown";
  return { by, from: newest.fromState };
}

/**
 * Move the ticket to its team's state named `state`, when its state's type is one of `from`. Teams name their states differently, so a team
 * without one of that name keeps the ticket's current state, and the returned note says so. `moved` is the state it moved from, and null when
 * it did not move.
 */
export async function moveTo(client: Client, identifier: string, found: Stateful, state: string, from: ReadonlySet<string>): Promise<Readonly<{ moved: StateMove | null; note: string | null }>> {
  if (!from.has(found.state.type)) return { moved: null, note: null };
  const target = found.team.states.nodes.find(({ name }) => name === state);
  if (target === undefined) return { moved: null, note: `${identifier}'s team has no state named ${state}, so it stays in ${found.state.name}` };
  await setState(client, identifier, found.id, target.id, state);
  return { moved: { from: found.state.name, to: state }, note: null };
}

/** Set the ticket `id` to the state `stateId`, which is named `state` for the error that says so. */
export async function setState(client: Client, identifier: string, id: string, stateId: string, state: string): Promise<void> {
  const { issueUpdate }: { issueUpdate: { success: boolean } } = await query(client,
    "mutation($id: String!, $stateId: String!) { issueUpdate(id: $id, input: { stateId: $stateId }) { success } }", { id, stateId });
  // Linear can answer a mutation it did not carry out with success false and no error, so the answer is read, not assumed.
  if (!issueUpdate.success) throw new Error(`Linear did not move ${identifier} to ${state}`);
}

/**
 * Delete the ticket's uploads titled `titles` (A11-167). Only an upload is touched, as a plan's file is one, and a pull request link or a person's own upload under another title is left alone.
 * A title the ticket does not have is skipped, so an attempt that was cut off can be repeated.
 */
export async function detachPlanOf(client: Client, identifier: string, titles: readonly string[]): Promise<void> {
  const found = await issue<{ attachments: { nodes: { id: string; url: string; title: string }[] } }>(client, identifier, "attachments(first: 50) { nodes { id url title } }");
  if (found === null) throw new Error(noMatchFor(identifier));
  const named = new Set(titles);
  for (const { id, url, title } of found.attachments.nodes) {
    if (url.startsWith(UPLOAD_ORIGIN) && named.has(title)) await deleteAttachment(client, id, `${title} from ${identifier}`);
  }
}

/** Deletes with `client` the attachment `id`, which `what` names for the error when Linear does not remove it. */
async function deleteAttachment(client: Client, id: string, what: string): Promise<void> {
  const { attachmentDelete }: { attachmentDelete: { success: boolean } } = await query(client, "mutation($id: String!) { attachmentDelete(id: $id) { success } }", { id });
  if (!attachmentDelete.success) throw new Error(`Linear did not remove ${what}`);
}

/** Each key's description and `updatedAt`, in the batched requests `stateTypes` uses (A11-167). */
export async function textsOf(client: Client, keys: readonly string[]): Promise<ReadonlyMap<string, TicketText>> {
  const found = await eachIssue<{ description: string | null; updatedAt: string }>(client, keys, "description updatedAt");
  return new Map([...found].map(([key, node]): [string, TicketText] => [key, { description: node.description ?? "", updatedAt: node.updatedAt }]));
}

/** Upload the markdown file at `path` and attach it to the ticket `issueId` under `title`. */
export async function attachFile(client: Client, issueId: string, path: string, title: string): Promise<void> {
  const body = readFileSync(path);
  const { fileUpload }: Upload = await query(client,
    "mutation($contentType: String!, $filename: String!, $size: Int!) { fileUpload(contentType: $contentType, filename: $filename, size: $size) { success uploadFile { uploadUrl assetUrl headers { key value } } } }",
    { contentType: "text/markdown", filename: title, size: body.length });
  if (!fileUpload.success || fileUpload.uploadFile === null) throw new Error(`Linear would not take the upload of ${title}`);
  const { uploadUrl, assetUrl, headers } = fileUpload.uploadFile;
  // The file goes to the storage address Linear signed, without the key: the signature is the permission.
  const put = await send(client, { url: uploadUrl, init: { method: "PUT", body, headers: { "Content-Type": "text/markdown", "Cache-Control": "public, max-age=31536000",
    ...Object.fromEntries(headers.map(({ key: name, value }) => [name, value])) } } });
  if (!put.ok) throw answered(`the upload of ${title} was refused (${put.status})`, put.status);
  const { attachmentCreate }: { attachmentCreate: { success: boolean } } = await query(client,
    "mutation($issueId: String!, $url: String!, $title: String!) { attachmentCreate(input: { issueId: $issueId, url: $url, title: $title }) { success } }",
    { issueId, url: assetUrl, title });
  if (!attachmentCreate.success) throw new Error(`Linear did not attach ${title}`);
}

/** The state of each pull request a ticket links, by URL. Its other links, such as an upload, are left out. PURE. */
export function linkedPulls(node: Attached): Record<string, PullState> {
  return Object.fromEntries(node.attachments.nodes.filter(({ sourceType }) => sourceType === "github").map(({ url, metadata }) => [url, pullState(metadata?.status)]));
}

/** A pull request's state from Linear's word for it: `merged` and `closed` are final, and anything else, a draft included, is still open. PURE. */
export function pullState(status: string | undefined): PullState {
  return status === "merged" || status === "closed" ? status : "open";
}

/** The title of each pull request a ticket links, by URL, from the GitHub attachment's title (A11-207). A pull request whose attachment has no title is left out. PURE. */
export function linkedTitles(node: Attached): Record<string, string> {
  const titled = node.attachments.nodes.flatMap(({ url, sourceType, title }) => (sourceType === "github" && title?.trim() ? [[url, title.trim()] as const] : []));
  return Object.fromEntries(titled);
}

export async function addBlockersTo(client: Client, identifier: string, blockerKeys: readonly string[]): Promise<void> {
  type Blocked = { id: string; inverseRelations: { nodes: { type: string; issue: { identifier: string } }[] } };
  const found = await issue<Blocked>(client, identifier, "id inverseRelations(includeArchived: true) { nodes { type issue { identifier } } }");
  if (found === null) throw new Error(noMatchFor(identifier));
  const already = new Set(found.inverseRelations.nodes.filter(({ type }) => type === "blocks").map(({ issue: blocker }) => blocker.identifier));
  const missing = [...new Set(blockerKeys)].filter((key) => !already.has(key));
  if (missing.length === 0) return;
  const ids = await eachIssue<{ id: string }>(client, missing, "id");
  for (const key of missing) await recordBlocker(client, { key, found: ids.get(key) }, { id: found.id, identifier });
}

/**
 * One ticket's `fields`, or `null` for a string that is no key or a key that matches no ticket, archived ones included. It reads by team and number, so a missing
 * ticket is an empty list: nothing hangs on the wording of an error.
 */
export async function issue<T>(client: Client, identifier: string, fields: string): Promise<T | null> {
  const parts = TICKET_KEY.exec(identifier);
  if (parts === null) return null;
  const data: { issues: { nodes: T[] } } = await query(client,
    `query($team: String!, $number: Float!) { issues(first: 1, includeArchived: true, filter: { team: { key: { eq: $team } }, number: { eq: $number } }) { nodes { ${fields} } } }`,
    { team: parts[1].toUpperCase(), number: Number(parts[2]) });
  return data.issues.nodes[0] ?? null;
}

/** `fields` of each ticket `keys` names, by key, in one request per batch, each key an aliased read by team and number as `issue` does it. */
export async function eachIssue<T>(client: Client, keys: readonly string[], fields: string): Promise<Map<string, T>> {
  const found = new Map<string, T>();
  const parsed = keys.map((key) => [key, TICKET_KEY.exec(key)] as const).filter((pair): pair is readonly [string, RegExpExecArray] => pair[1] !== null);
  for (let start = 0; start < parsed.length; start += STATE_BATCH) await collectIssues(client, { batch: parsed.slice(start, start + STATE_BATCH), fields }, found);
  return found;
}

/** Reads with `client` the `fields` of every ticket of the `batch` in one request, and puts each one Linear has into `found` under its key. */
async function collectIssues<T>(client: Client, { batch, fields }: Readonly<{ batch: readonly (readonly [string, RegExpExecArray])[]; fields: string }>, found: Map<string, T>): Promise<void> {
  const params = batch.map((_, slot) => `$t${slot}: String!, $n${slot}: Float!`).join(", ");
  const reads = batch.map((_, slot) => `k${slot}: issues(first: 1, includeArchived: true, filter: { team: { key: { eq: $t${slot} } }, number: { eq: $n${slot} } }) { nodes { ${fields} } }`).join(" ");
  const variables = Object.fromEntries(batch.flatMap(([, parts], slot) => [[`t${slot}`, parts[1].toUpperCase()], [`n${slot}`, Number(parts[2])]]));
  const data: Record<string, { nodes: T[] }> = await query(client, `query(${params}) { ${reads} }`, variables);
  batch.forEach(([key], slot) => {
    const [node] = data[`k${slot}`]?.nodes ?? [];
    if (node !== undefined) found.set(key, node);
  });
}

/** Records through `client` that the ticket `blocker` names blocks the `blocked` one. Throws when Linear has no such ticket or does not record it. */
async function recordBlocker(client: Client, blocker: Readonly<{ key: string; found: { id: string } | undefined }>, blocked: Readonly<{ id: string; identifier: string }>): Promise<void> {
  if (blocker.found === undefined) throw new Error(noMatchFor(blocker.key));
  // "A blocks B" is stored on A, with B as the related issue: the same relation `blockers` reads back from B.
  const { issueRelationCreate }: { issueRelationCreate: { success: boolean } } = await query(client,
    "mutation($issueId: String!, $relatedIssueId: String!) { issueRelationCreate(input: { issueId: $issueId, relatedIssueId: $relatedIssueId, type: blocks }) { success } }",
    { issueId: blocker.found.id, relatedIssueId: blocked.id });
  if (!issueRelationCreate.success) throw new Error(`Linear did not record that ${blocker.key} blocks ${blocked.identifier}`);
}

/**
 * What a by-key lookup that found nothing says (A11-360): the filter it asked with, so a lookup that is wrong shows as the lookup and is not told as a ticket that does not exist.
 * Archived tickets are part of the filter: Linear leaves them out of `issues` unless asked, and a closed ticket is archived after a while.
 */
export function noMatchFor(identifier: string): string {
  const parts = TICKET_KEY.exec(identifier);
  const filter = parts === null ? `${identifier} is not a ticket key` : `team key ${parts[1].toUpperCase()}, number ${Number(parts[2])}, archived tickets included`;
  return `Linear matched no ticket for ${identifier} (filter: ${filter})`;
}

/** The key's person: their id, and the name Linear has for them, or their email when it has none. */
export async function me(client: Client): Promise<Assignee> {
  const { viewer }: { viewer: { id: string; name: string | null; email: string | null } } = await query(client, "query { viewer { id name email } }", {});
  return { id: viewer.id, name: viewer.name || viewer.email || "the key's user" };
}

export const query = <T>(client: Client, text: string, variables: Record<string, unknown>): Promise<T> => operate<T>(client, { text, variables });

/** The data of the `operation`'s answer from Linear, asked through `client`. THROWS what Linear answered when it is not data. */
async function operate<T>(client: Client, operation: Operation): Promise<T> {
  const response = await post(client, operation);
  const body = await response.json().catch(() => null) as { data?: T; errors?: { message: string }[] } | null;
  if (!response.ok || body === null || body.errors?.length) {
    throw answered(`Linear answered ${response.status}: ${body?.errors?.map((e) => e.message).join("; ") ?? "no JSON"}`, response.status);
  }
  return body.data as T;
}

/** An error that carries the HTTP `status` the server answered with, as data, so the board tries a 5xx again without reading the message (tracker contract 1.7). */
const answered = (message: string, status: number): Error => Object.assign(new Error(message), { status });

/** A GraphQL call: the operation, its `text` and `variables`, posted to Linear with the key of `client`, telling `unanswered` as {@link send} does. */
const post = (client: Client, { text, variables, unanswered }: Operation): Promise<Response> => send(client, {
  url: LINEAR_API,
  init: { method: "POST", headers: { "Content-Type": "application/json", Authorization: client.key }, body: JSON.stringify({ query: text, variables }) },
  unanswered,
});

/**
 * Send one call to Linear through the board's outside client (A11-436), which owns when it is tried again: a call that fails to reach Linear, runs past its time, or is answered with a 429 or a 5xx is tried again
 * on a new connection, and a refusal (a 4xx, an error in a 200) is not. A mutation is tried again too: the board's mutations are each safe to repeat, because a state set twice is the same state and a comment or a
 * ticket is created with an id of its own, which Linear holds once ({@link createOnce}, HEY-272). Every attempt is counted in the call log doctor reads (but an error thrown before Linear was asked), and a failed
 * one that is tried again is logged with the rate (A11-359); the board's own figure counts the call once, in the client (A11-345). `client` sends the call to `url` with `init`, and `unanswered` is told of an
 * attempt that got no answer.
 */
const send = (client: Client, { url, init, unanswered }: Sent): Promise<Response> => client.outside((signal) => logged({ url, init: { ...init, signal }, request: client.request, log: client.log }), {
  statusOf: (response) => response.status,
  release: (response) => response.arrayBuffer(),
  onAttempt: ({ failed, failure, kind, threw, retryInMs }) => {
    // An error of this process's own (a bad body, a programming error) is not a call that Linear failed: it is thrown on, and doctor's rate does not count it (A11-359).
    if (threw && kind === "refused") return;
    if (threw || kind === "server") unanswered?.();
    const counts = client.calls.record(failed);
    if (retryInMs !== null) client.log(`Linear: a call failed (${reasonOf(failure)}), trying again on a new connection in ${retryInMs} ms; ${describeCounts(counts)}`);
  },
});

/** The reason an attempt that did not answer failed, of its error `err`: the sentence of a timeout, else the code `fetch failed` carries in its cause, such as `ECONNRESET`, the status Linear answered with, or the error's own message. */
const reasonOf = (err: unknown): string => {
  const code = ((err as { cause?: { code?: unknown } } | null)?.cause)?.code;
  return typeof code === "string" ? failureOf(err) : String((err as Error)?.message ?? err);
};
