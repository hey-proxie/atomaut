/** The `run` is handed in and nothing here spawns `gh`. */
import type { ListedRow, SelectedRow } from "../../../../src/plugins/contracts/code-host-rows/answer-shapes.types.ts";
import type { Page, SinceRead } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import { presentedRows } from "../present-row.ts";
import type { CollectedRows } from "./index.types.ts";
import { readUnlessRefused } from "./rows-by-label.ts";
import type { ConnectionAnswer, ConnectionRead, CutShort, FoldPageArguments, FoldPageResult, NewestMergedOfArguments, NodesCarrying, PageCall, PageWalkResult, ReadMergedPullRequestsArguments, ReadRowsSinceArguments, ReadRowsSinceAsyncArguments, RowsSinceDependencies, WalkedRows, WindowCutShortCarrying } from "./rows-since.types.ts";

/** A GraphQL connection page is 100 at most. */
export const SINCE_PAGE_SIZE = 100;
/** The most pages one read walks: 1,000 rows. A window longer than this is refused with the rows it could not see counted as unseen, not as absent. */
export const SINCE_MAX_PAGES = 10;

const orderField = (ask: SinceRead): "createdAt" | "updatedAt" => (ask.orderBy === "CREATED_AT" ? "createdAt" : "updatedAt");

/**
 * Is this argv one of this reader's pages? For a fake that must tell a window read from another connection read.
 *
 * @param arguments_ the argument list to test
 */
export function isSinceRead(arguments_: readonly string[]): boolean {
  return arguments_[0] === "api" && arguments_[1] === "graphql" && arguments_.some((argument) => argument.startsWith("query=") && /(?:issues|pullRequests)\(states:\[[A-Z,]+\],(?:labels:\[\$label\],)?first:\d+,after:\$after,orderBy:/.test(argument));
}

/**
 * {@link readRowsSince} for a caller that holds an ASYNC `run` (the chairman's watch, A11-160 step 8): every page through that run, the rows in the shape `gh <kind> list --json` gave. It keeps no memory of refusals (the watch
 * reads once a tick, in a process of its own) and a caller's `guard` on the run applies to each page's argument list.
 *
 * @param input the arguments of the read
 * @param input.ask the read's ask: the kind of rows, their states, the repository and the window's bound
 * @param input.run the async run that asks gh for each page
 * @param deps the read's helpers
 * @param deps.WindowCutShort the error thrown when a window longer than its pages cannot be read
 */
export async function readRowsSinceAsync({ ask, run }: ReadRowsSinceAsyncArguments, { WindowCutShort }: WindowCutShortCarrying): Promise<ListedRow[]> {
  const walk = pageWalk(ask, WindowCutShort);
  let step: CollectedRows | PageCall = { args: walk.first };
  while ("args" in step) step = walk.fold(await run(step.args));
  return step.rows.map((row) => asListJson(row) as ListedRow);
}

/**
 * THE WINDOW'S PAGE LOOP, ONCE: the argument list of the page to ask now, and what to do with the raw answer. `fold` answers the rows when the read is whole, or the argument list of the page still to ask. The sync reader and
 * the async one differ only in how they run a page, so the order of pages, the cut-short refusal and the cursor rule cannot drift between them.
 *
 * @param ask the read's ask: the kind of rows, the repository and the window's bound
 * @param WindowCutShort the error thrown when the window is longer than its pages
 */
function pageWalk(ask: SinceRead, WindowCutShort: CutShort): PageWalkResult {
  const walked: WalkedRows = { rows: [], pagesRead: 0 };
  return {
    first: sincePageArguments(ask, null),
    fold(raw) {
      walked.pagesRead += 1;
      const folded = foldPage({ ask, rows: walked.rows, page: parsePage(raw, ask), pagesRead: walked.pagesRead }, WindowCutShort);
      walked.rows = folded.rows;
      return folded.next === null ? { rows: walked.rows } : { args: sincePageArguments(ask, folded.next) };
    },
  };
}

/**
 * Fold one page into the rows so far. `next` is the cursor of the page still to read, or `null` when the read is whole.
 * Throws when the window is longer than `maxPages` pages: the rows past the last page are unseen, and a caller must not read them as absent.
 *
 * @param input the arguments of the fold
 * @param input.ask the read's ask: the kind of rows, the repository and the window's bound
 * @param input.rows the rows folded so far
 * @param input.page the page just read
 * @param input.pagesRead how many pages have been read, this one included
 * @param WindowCutShort the error thrown when the window is longer than its pages
 */
export function foldPage({ ask, rows, page, pagesRead }: FoldPageArguments, WindowCutShort: CutShort): FoldPageResult {
  const all = [...rows, ...page.nodes];
  const cut = windowCut(ask, all);
  if (cut !== null) return { rows: cut, next: null };
  if (!page.hasNextPage) return { rows: all, next: null };
  if (pagesRead >= (ask.maxPages ?? SINCE_MAX_PAGES)) {
    throw new WindowCutShort(`the ${ask.kind} of ${ask.repo} since ${ask.since ?? "the newest"}: more than ${pagesRead * SINCE_PAGE_SIZE} rows, so the window may be cut short`);
  }
  return { rows: all, next: page.endCursor };
}

/** The rows of `all` that are inside the window of `ask` when `all` reaches past it (the `newest` asked for, or those before the first row older than `since`), or `null` when it does not. */
function windowCut(ask: SinceRead, all: SelectedRow[]): SelectedRow[] | null {
  if (ask.newest !== undefined) return all.length >= ask.newest ? all.slice(0, ask.newest) : null;
  if (ask.since === undefined) return null;
  const from = Date.parse(ask.since);
  const field = orderField(ask);
  const cut = all.findIndex((row) => Date.parse(String(row?.[field])) < from);
  return cut === -1 ? null : all.slice(0, cut);
}

/**
 * One page, parsed. A payload that is not a connection THROWS: "could not read" is never an empty page.
 * @param raw the page's JSON text, as `gh` answered it
 * @param ask the read's ask: the kind of rows and the repository
 */
export function parsePage(raw: string, ask: SinceRead): Page {
  const parsed: ConnectionAnswer | null = JSON.parse(raw);
  const connection = parsed?.data?.repository?.[ask.kind];
  if (!Array.isArray(connection?.nodes)) throw connectionRefusal(ask, parsed);
  const hasNextPage = connection.pageInfo?.hasNextPage === true;
  const endCursor = endCursorOf(connection);
  if (hasNextPage && endCursor === null) throw cursorlessPage(ask);
  return { nodes: presentedRows(connection.nodes), hasNextPage, endCursor };
}

/**
 * The refusal for a payload that holds no connection of the ask's kind, naming the payload's first error when it names one.
 * @param ask the read's ask: the kind of rows and the repository
 * @param parsed the payload the page came back as
 */
function connectionRefusal(ask: SinceRead, parsed: ConnectionAnswer | null): Error {
  return new Error(`the ${ask.kind} of ${ask.repo} did not come back as a connection: ${String(parsed?.errors?.[0]?.message ?? "no `data`")}`);
}

/**
 * The page's end cursor when it names a non-empty one, else `null`.
 * @param connection the connection the page holds, already known to hold `nodes`
 */
function endCursorOf(connection: ConnectionRead): string | null {
  const cursor = connection.pageInfo?.endCursor;
  return typeof cursor === "string" && cursor !== "" ? cursor : null;
}

/**
 * The throw for a page that says another follows and names no cursor to ask it with: `foldPage` reads a null cursor as "the read is whole", which would end the read short and call it complete.
 * @param ask the read's ask: the kind of rows and the repository
 */
function cursorlessPage(ask: SinceRead): Error {
  return new Error(`the ${ask.kind} of ${ask.repo} came back with pageInfo.hasNextPage and no endCursor: another page follows that cannot be asked for`);
}

/**
 * The `gh` argv of one page: a GraphQL call, whose variables are the repository and the cursor.
 *
 * @param ask the read's ask: the kind of rows and the repository
 * @param after the cursor of the page to read, or null for the first page
 */
export function sincePageArguments(ask: SinceRead, after: string | null): string[] {
  const [owner, name] = ask.repo.split("/", 2);
  return ["api", "graphql", "-f", `query=${queryOf(ask)}`, "-F", `owner=${owner}`, "-F", `name=${name}`,
    ...(ask.label === undefined ? [] : ["-F", `label=${ask.label}`]), ...(after === null ? [] : ["-F", `after=${after}`])];
}

function queryOf(ask: SinceRead): string {
  const states = ask.states.join(",");
  const selection = ask.select.split(/\s+/).includes(orderField(ask)) ? ask.select : `${ask.select} ${orderField(ask)}`;
  const labelled = ask.label === undefined ? "" : "$label:String!,";
  const filter = ask.label === undefined ? "" : "labels:[$label],";
  return `query($owner:String!,$name:String!,${labelled}$after:String){repository(owner:$owner,name:$name){`
    + `${ask.kind}(states:[${states}],${filter}first:${SINCE_PAGE_SIZE},after:$after,orderBy:{field:${ask.orderBy},direction:DESC})`
    + `{pageInfo{hasNextPage endCursor} nodes{${selection}}}}}`;
}

/**
 * A node in the shape `gh <kind> list --json` gave, so the comparisons that read it did not change: a connection property (`{ nodes: [...] }`) is its array, so
 * `labels` is `[{ name }]` and `files` is `[{ path }]`, and `author`, `mergeCommit` and the scalars are untouched.
 *
 * @param node the connection-shaped node as the page read it
 */
export function asListJson(node: Record<string, unknown>): Record<string, unknown> {
  const entries = Object.entries(node).map(([key, value]) => {
    const nodes = (value as NodesCarrying | null)?.nodes;
    return [key, Array.isArray(nodes) ? nodes : value] as const;
  });
  return Object.fromEntries(entries);
}

/**
 * The pull requests MERGED, with the fields asked, in `gh pr list --json` shape. `window` is `{ since }` for the merges at or after a time (refused when it does not fit
 * the pages), or `{ newest }` for the newest N by creation, which is what `gh pr list --state merged --limit N` was. The window is a superset: a row merged at or after `since` has an `updatedAt` at or after it, so it is inside the pages read, and the filter keeps only the merges themselves.
 * @param input what the read asks for: the repository, the fields, the run, the window and the base branch to keep
 * @param input.repo the repository to read
 * @param input.select the fields to ask for, beside `mergedAt`
 * @param input.run how the connection is read
 * @param input.window `{ since }` for the merges at or after a time, or `{ newest }` for the newest N by creation
 * @param input.base keep only pull requests merged into this branch
 * @param dependencies the read's helpers
 * @param dependencies.pool what core knows of GitHub's rate-limit answers, to note a refusal with
 * @param dependencies.WindowCutShort the error thrown when a window longer than its pages cannot be read
 */
export function readMergedPullRequests({ repo, select, run, window, base }: ReadMergedPullRequestsArguments, dependencies: RowsSinceDependencies): Record<string, unknown>[] {
  const fields = `${select} mergedAt${base === undefined ? "" : " baseRefName"}`;
  const states = ["MERGED"] as const;
  if ("newest" in window) return newestMergedOf({ ask: { kind: "pullRequests", states, orderBy: "CREATED_AT", repo, select: fields, newest: window.newest }, run, base }, dependencies);
  const ask: SinceRead = { kind: "pullRequests", states, orderBy: "UPDATED_AT", repo, select: fields, since: window.since, ...(window.maxPages !== undefined && { maxPages: window.maxPages }) };
  const from = Date.parse(window.since);
  return readRowsSince({ ask, run }, dependencies).filter((row) => Date.parse(String(row.mergedAt)) >= from && (base === undefined || row.baseRefName === base)).map(asListJson);
}

function newestMergedOf({ ask, run, base }: NewestMergedOfArguments, dependencies: RowsSinceDependencies): Record<string, unknown>[] {
  return readRowsSince({ ask, run }, dependencies).filter((row) => base === undefined || row.baseRefName === base).map(asListJson);
}

/**
 * The rows of `ask`, each as the `select` asked, in the connection's own shape, or a THROW when they could not be read whole. A connection has no merged or closed filter, so the window is read by the one thing it can order by, `createdAt` or `updatedAt`, newest first, paged until a row falls before `since`. A read refused for a limit is not asked again in the process.
 * @param ask `since` bounds the window by time and refuses one that does not fit; `newest` bounds it by count and truncates
 * @param ask.ask the read's own ask: the kind of rows, their states, repo, fields and the window's bound
 * @param ask.run how the connection is read
 * @param ask.log where a refusal is said, when the caller gives one
 * @param deps the read's helpers
 * @param deps.pool what core knows of GitHub's rate-limit answers, to note a refusal with
 * @param deps.WindowCutShort the error thrown when a window longer than its pages cannot be read
 */
export function readRowsSince({ ask, run, log }: ReadRowsSinceArguments, { pool, WindowCutShort }: RowsSinceDependencies): SelectedRow[] {
  if (ask.since === undefined && ask.newest === undefined) throw new Error("readRowsSince needs `since` or `newest`: an unbounded read of a connection is a read of every row there is");
  if (ask.since !== undefined && !Number.isFinite(Date.parse(ask.since))) throw new Error(`readRowsSince: \`since\` is not a time: ${ask.since}`);
  const what = `the ${ask.kind} of ${ask.repo} (${ask.states.join("/")}), ${ask.since === undefined ? `${ask.newest} newest` : `since ${ask.since}`}`;
  return readUnlessRefused({ what, run, pool, ...(log !== undefined && { log }), read: () => {
    const walk = pageWalk(ask, WindowCutShort);
    let step: CollectedRows | PageCall = { args: walk.first };
    while ("args" in step) step = walk.fold(run(step.args));
    return step.rows;
  } });
}
