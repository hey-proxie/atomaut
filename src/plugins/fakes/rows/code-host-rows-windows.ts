/**
 * The reads of windows of the fake's rows and pull requests: the nodes a connection read returns, each in the shape its caller reads it.
 */
import { WindowCutShortError } from "../../../ticket-port/window-cut-short.ts";
import type { SelectedRow } from "../../contracts/code-host-rows/answer-shapes.types.ts";
import type { SinceRead } from "../../contracts/code-host-rows/record-shapes.types.ts";
import type { LabelNode } from "../checks/code-host-rules.types.ts";
import type { WindowLabels } from "../code-host-rows.types.ts";
import type { FakeRow, FakeRowPull, FakeRowsWorld } from "../code-host-rows-world/index.types.ts";
import { isClosedUnmerged } from "../pulls/pull-closed.ts";
import type { NodeList } from "../reports/code-host-health.types.ts";

/** The pages a window read may walk when its ask names no `maxPages` (the plugin's `SINCE_MAX_PAGES`). */
const SINCE_DEFAULT_PAGES = 10;
/** A connection page is 100 rows at most (the fake's `sincePageSize`). */
const SINCE_PAGE_SIZE = 100;

/**
 * The names of the labels a node carries, whether it holds them as a list or as a connection of nodes.
 * @param node the row or pull request node
 */
const labelNamesOf = (node: WindowLabels): string[] => (Array.isArray(node.labels) ? node.labels : node.labels?.nodes ?? []).map((label: LabelNode) => label.name);

/**
 * The window of a connection read, as the connection states it: the world's rows or pull requests whose state is among `ask.states` and that carry `ask.label` (when it names one), newest first by the field `ask.orderBy`
 * names, from `ask.since` on or the `ask.newest` of them. A pull request is `MERGED` when it merged, `CLOSED` when it was closed without merging, else `OPEN`. A window of more rows than its pages hold is refused, as the connection refuses it (`rows-since.ts`): the rows past the last page are unseen, and a caller must not read them as absent.
 * @param world the world the window is read from
 * @param ask the read asked: its kind, repository, states, label, order and bounds
 */
export function sinceRows(world: FakeRowsWorld, ask: SinceRead): SelectedRow[] {
  const field = ask.orderBy === "CREATED_AT" ? "createdAt" : "updatedAt";
  const nodes = nodesOfKind(world, ask);
  const from = ask.since === undefined ? 0 : Date.parse(ask.since);
  const inWindow = nodes.filter((node) => (ask.states as readonly string[]).includes(String(node.state)) && (ask.label === undefined || labelNamesOf(node).includes(ask.label)) && Date.parse(String(node[field])) >= from)
    .toSorted((a, b) => Date.parse(String(b[field])) - Date.parse(String(a[field])));
  const limit = (ask.maxPages ?? SINCE_DEFAULT_PAGES) * SINCE_PAGE_SIZE;
  if (ask.since !== undefined && inWindow.length > limit) throw new WindowCutShortError(`the ${ask.kind} of ${ask.repo} since ${ask.since}: more than ${limit} rows, so the window may be cut short`);
  return ask.newest === undefined ? inWindow : inWindow.slice(0, ask.newest);
}

function nodesOfKind(world: FakeRowsWorld, ask: SinceRead): SelectedRow[] {
  return ask.kind === "issues" ? world.rows.values().map(nodeOf).toArray() : world.pulls.values().map((pull) => ({ number: pull.number, ...projected(pull, "number,body,headRefName,labels,isDraft"),
    state: pull.merged ? "MERGED" : (isClosedUnmerged(pull) ? "CLOSED" : "OPEN"), createdAt: pull.createdAt, updatedAt: pull.updatedAt ?? pull.mergedAt ?? pull.closedAt ?? pull.createdAt, ...(pull.mergedAt !== null && { mergedAt: pull.mergedAt }), ...(typeof pull.closedAt === "string" && { closedAt: pull.closedAt }),
    ...sinceExtras(pull, ask.select) })).toArray();
}

/**
 * What a window read selects of a pull request beyond the fields every node carries: its title, the commit it merged at and the paths it changes, each only when the selection names it, in the connection's shape.
 * @param pull the pull request the node is of
 * @param select the selection text the window read asked for
 */
function sinceExtras(pull: FakeRowPull, select: string): Record<string, unknown> {
  const isAsked = (field: string) => new RegExp(String.raw`\b${field}\b`).test(select);
  return {
    ...(isAsked("title") && { title: pull.title ?? "" }),
    ...(isAsked("mergeCommit") && pull.mergeCommit !== undefined && { mergeCommit: { oid: pull.mergeCommit } }),
    ...(isAsked("files") && { files: { nodes: (pull.files ?? []).map((path) => ({ path })) } }),
  };
}

/**
 * The rows `readClaimedRows` reads in `repository`: the world's own when none is named or it names the world's repository, and a keyed tracker's (`foreignRows`, keyed `<repo>#<number>`) when it names another
 * one the world holds rows of. A repository the world holds none of reads as the world's own.
 * @param world the world whose rows and foreign rows are read
 * @param repository the repository the read names, when it names one
 */
export function claimedRowsOf(world: FakeRowsWorld, repository: string | undefined): FakeRow[] {
  const prefix = `${repository}#`;
  const keyed = repository === undefined || repository === world.repo ? [] : world.foreignRows.entries().filter(([key]) => key.startsWith(prefix)).map(([, row]) => row).toArray();
  return keyed.length > 0 ? keyed : world.rows.values().toArray();
}

/**
 * The nodes of a connection read, in the shape a caller reads them (`number`, `body`, `labels.nodes[].name`, `blockedBy.nodes[].number`).
 * @param row the row the node describes
 */
export const nodeOf = (row: FakeRow): SelectedRow => ({ number: row.number, title: row.title, body: row.body, state: row.state, createdAt: row.createdAt, updatedAt: row.updatedAt ?? row.createdAt, ...(row.closedAt !== null && { closedAt: row.closedAt }),
  labels: { nodes: row.labels.map((name) => ({ name })) }, blockedBy: { nodes: row.blockedBy.map((number) => ({ number })) }, comments: { nodes: row.comments.map(({ body }) => ({ body })) } });


/**
 * A connection read that SELECTS `comments(first:N)` is answered as GitHub answers it (A11-160, step 9): a row's first N comments, OLDEST first and whole (`id`, `body`, `createdAt`, `author`), and nothing
 * of the rest. A row with more than N comments shows only the first N, which is the cut the claimed rows' reader re-reads the end of. A select that names no `comments(first:N)` keeps `nodeOf`'s bodies.
 * @param node the row's node as `nodeOf` gives it
 * @param row the row whose comments are read
 * @param select the selection the connection read names
 */
export const withSelectedCommentsPage = (node: SelectedRow, row: FakeRow, select = ""): SelectedRow => {
  const first = /comments\(first:(\d+)\)/.exec(select)?.[1];
  return first === undefined ? node : { ...node, comments: { nodes: row.comments.slice(0, Number(first)).map((c) => ({ id: c.id, body: c.body, createdAt: c.createdAt, author: { login: c.author ?? "" } })) } };
};

/**
 * A node in the shape `gh <kind> list --json` gave: a connection property (`{ nodes: [...] }`) is its array.
 * @param node the node, with its connections still in their `{ nodes }` shape
 */
export const asListJsonOf = (node: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(node).map(([key, value]) => {
  return [key, hasNodeList(value) ? value.nodes : value] as const;
}));

/**
 * The fields of a pull request a caller names in a `--json` list, projected from what the fake holds.
 * @param pull the pull request the fake holds
 * @param fields the comma-separated fields the caller names
 */
export function projected(pull: FakeRowPull, fields: string): Record<string, unknown> {
  const all: Record<string, unknown> = { number: pull.number, body: pull.body, headRefName: pull.headRefName, labels: pull.labels.map((name) => ({ name })), isDraft: pull.isDraft, state: pull.merged ? "MERGED" : "OPEN",
    url: `https://github.com/fake/pull/${pull.number}`, comments: pull.comments.map((body) => ({ body })), ...(pull.headRefOid !== undefined && { headRefOid: pull.headRefOid }) };
  return Object.fromEntries(fields.split(",").filter((field) => Object.hasOwn(all, field)).map((field) => [field, all[field]]));
}

/** Whether `value` is a connection, `{ nodes }` with a list. */
export const hasNodeList = (value: unknown): value is NodeList => typeof value === "object" && value !== null && "nodes" in value && Array.isArray(value.nodes);
