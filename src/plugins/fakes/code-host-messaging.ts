// @ts-check
import type { CodeHostRows } from "../contracts/code-host-rows.ts";
import type { FakeRow, FakeRowPull, FakeRowsWorld } from "./code-host-rows.ts";
import { closedUnmerged } from "./pull-closed.ts";

/** What the chairman's watch and answers read beyond the world's rows and pull requests. */
export type FakeMessaging = {
  /** The REST documents by exact path, query string included (`repos/o/n/issues/7/comments?per_page=100&page=2`): what `restGetAsync` answers for a path, FIRST, before the world's own rows, pull requests, runs and releases. A value that is an `Error` is THROWN for that path alone (the world's `failures` refuse the whole operation). */
  rest: Map<string, unknown>;
  /** The workflow runs by id, as `repos/o/n/actions/runs/<id>` reads them: a run still going has a null conclusion. A run the world holds none of is a 404. */
  runs: Map<number, { status: string; conclusion: string | null }>;
  /** The newest PUBLISHED release of a repository (`owner/name`) by its tag, as `repos/o/n/releases/latest` reads it. A repository with none is a 404. */
  latestReleases: Map<string, string>;
  /** The review decision of a pull request by number (`""` where the base requires none), as `pullReviewDecisionAsync` reads it. */
  reviewDecisions: Map<number, string | null>;
  /** The association GitHub gives the commenter of a comment an operation posts. */
  commenterAssociation: string;
};

export const emptyMessaging = (): FakeMessaging => ({ rest: new Map(), runs: new Map(), latestReleases: new Map(), reviewDecisions: new Map(), commenterAssociation: "MEMBER" });

/**
 * Whether `repo` names the world's own repository.
 * @param world the fake's world, which names its repository
 * @param repo the repository named, as `owner/name` or a placeholder
 */
const isHome = (world: FakeRowsWorld, repo: string): boolean => ["", "{owner}/{repo}", world.repo].includes(repo);

const iso = (world: FakeRowsWorld): string => new Date(world.now()).toISOString();

/**
 * What GitHub answers for a document it does not hold.
 * @param path the path that was asked for
 */
const notFound = (path: string): Error => Object.assign(new Error(`gh: Not Found (HTTP 404): the fake holds no document at ${path}`), { status: 1, stderr: "gh: Not Found (HTTP 404)" });

const stateOfPull = (pull: FakeRowPull): "open" | "closed" => (pull.merged || closedUnmerged(pull) ? "closed" : "open");

/**
 * One comment the way the comments endpoint gives it.
 * @param repo the repository the row is in
 * @param row the row the comment is on
 * @param comment the comment held by the world
 */
const commentDocument = (repo: string, row: FakeRow, comment: FakeRow["comments"][number]) => ({ id: comment.id, body: comment.body, created_at: comment.createdAt, author_association: comment.association ?? "NONE",
  user: { login: comment.author ?? "" }, html_url: `https://github.com/${repo}/issues/${row.number}#issuecomment-${comment.id}` });

type Operations = Pick<CodeHostRows, "readRowAsync" | "commentOnRowAsync" | "removeLabelAsync" | "addLabelAsync" | "issueCommentsAsync" | "openPullChecksAsync" | "restGetAsync" | "pullReviewDecisionAsync">;

/**
 * The chairman's watch and answers' operations over the world a test seeds. A refused read or write is the world's `failures`, which `createFakeRows` applies to every operation by its name.
 * @param world the fake's world, which the operations read and write
 */
export function messagingOperations(world: FakeRowsWorld): Operations {
  return {
    ...rowOperations(world),
    ...pullOperations(world),
  };
}

function rowOperations(world: FakeRowsWorld): Pick<CodeHostRows, "readRowAsync" | "commentOnRowAsync" | "removeLabelAsync" | "addLabelAsync" | "issueCommentsAsync"> {
  return {
    readRowAsync: async ({ repo, number }) => readRowOf(world, repo, number),
    commentOnRowAsync: async (request) => addCommentTo(world, request),
    removeLabelAsync: async (request) => removeLabelFrom(world, request),
    addLabelAsync: async (request) => addLabelTo(world, request),
    issueCommentsAsync: async ({ repo, number }) => rowIn(world, repo, number).comments.map((c) => ({ id: c.id, body: c.body, createdAt: c.createdAt, authorAssociation: c.association ?? "NONE", author: { login: c.author ?? "" } })),
  };
}

function pullOperations(world: FakeRowsWorld): Pick<CodeHostRows, "openPullChecksAsync" | "restGetAsync" | "pullReviewDecisionAsync"> {
  return {
    openPullChecksAsync: async ({ limit }) => [...world.pulls.values()].filter((pull) => !pull.merged && !closedUnmerged(pull)).slice(0, limit)
      .map((pull) => ({ number: pull.number, labels: pull.labels.map((name) => ({ name })), ...(pull.rollup === undefined ? {} : { statusCheckRollup: pull.rollup }) })),
    restGetAsync: async ({ path }) => structuredClone(restDocumentOf(world, path)),
    pullReviewDecisionAsync: async ({ number }) => reviewDecisionOf(world, number),
  };
}

function readRowOf(world: FakeRowsWorld, repo: string, number: number) {
  const row = rowIn(world, repo, number);
  return { state: row.state.toLowerCase(), labels: [...row.labels], comments: row.comments.map((c) => ({ body: c.body, createdAt: c.createdAt, authorAssociation: c.association ?? "NONE" })) };
}

function addCommentTo(world: FakeRowsWorld, { repo, number, body }: Parameters<CodeHostRows["commentOnRowAsync"]>[0]): void {
  rowIn(world, repo, number).comments.push({ id: world.takeCommentId(), body, createdAt: iso(world), association: world.reports.messaging.commenterAssociation });
}

function removeLabelFrom(world: FakeRowsWorld, { repo, number, label }: Parameters<CodeHostRows["removeLabelAsync"]>[0]): void {
  const row = rowIn(world, repo, number);
  row.labels = row.labels.filter((existing) => existing !== label);
}

function addLabelTo(world: FakeRowsWorld, { repo, number, label }: Parameters<CodeHostRows["addLabelAsync"]>[0]): void {
  const row = rowIn(world, repo, number);
  if (!row.labels.includes(label)) row.labels.push(label);
}

function reviewDecisionOf(world: FakeRowsWorld, number: number) {
  if (!world.pulls.has(number)) throw new Error(`the fake holds no pull request #${number}`);
  return world.reports.messaging.reviewDecisions.get(number) ?? world.pulls.get(number)!.reviewDecision ?? null;
}

/**
 * The REST document the world gives for `path`: what a test seeded for that exact path (query string included) first; else a LISTING of the rows and pull requests (`issues?...`, `pulls?...`), a comment, a row's comments,
 * a row, a pull request, a run or the latest release the world holds. What it holds none of is GitHub's 404.
 * @param world the fake's world
 * @param path the REST path asked for, query string included
 */
function restDocumentOf(world: FakeRowsWorld, path: string): unknown {
  if (world.reports.messaging.rest.has(path)) return seededDocument(world.reports.messaging.rest.get(path));
  const listed = listDocumentOf(world, path);
  if (listed !== undefined) return listed;
  const single = singleDocumentOf(world, path);
  if (single !== undefined) return single;
  throw notFound(path);
}

/**
 * The listing of `world` that `path` asks for: the issues listing or the pulls listing of the home repository, or undefined when no listing route matches.
 * @param world the fake's world
 * @param path the REST path asked for, query string included
 */
function listDocumentOf(world: FakeRowsWorld, path: string): unknown[] | undefined {
  const [route, query = ""] = path.split("?");
  const params = new URLSearchParams(query);
  const issues = /^repos\/([^/]+\/[^/]+)\/issues$/.exec(route);
  if (issues !== null && isHome(world, issues[1])) return issuesListing(world, params);
  const pulls = /^repos\/([^/]+\/[^/]+)\/pulls$/.exec(route);
  if (pulls !== null && isHome(world, pulls[1])) return pullsListing(world, params);
  return undefined;
}

/**
 * The document of a single resource that `path` names in `world`, or undefined when no single-resource route matches it.
 * @param world the fake's world
 * @param path the REST path asked for
 */
function singleDocumentOf(world: FakeRowsWorld, path: string): unknown {
  const comment = singleCommentDocument(world, path);
  if (comment !== undefined) return comment;
  const rowComments = rowCommentsDocument(world, path);
  if (rowComments !== undefined) return rowComments;
  return heldDocumentOf(world, path);
}

/**
 * The document of one comment `path` names by id in `world`: the row that holds it, or GitHub's 404 when the route matches and the world holds no such comment.
 * @param world the fake's world
 * @param path the REST path asked for
 */
function singleCommentDocument(world: FakeRowsWorld, path: string): unknown {
  const [route] = path.split("?");
  const match = /^repos\/([^/]+\/[^/]+)\/issues\/comments\/(\d+)$/.exec(route);
  if (match === null) return undefined;
  const id = Number(match[2]);
  const repo = match[1];
  for (const row of rowsOf(world, repo)) {
    const comment = row.comments.find((held) => held.id === id);
    if (comment !== undefined) return commentDocument(repo, row, comment);
  }
  throw notFound(path);
}

/**
 * The documents of the comments on the row `path` names in `world`, the page the query asks for, or undefined when no route matches.
 * @param world the fake's world
 * @param path the REST path asked for, query string included
 */
function rowCommentsDocument(world: FakeRowsWorld, path: string): unknown {
  const [route, query = ""] = path.split("?");
  const params = new URLSearchParams(query);
  const match = /^repos\/([^/]+\/[^/]+)\/issues\/(\d+)\/comments$/.exec(route);
  if (match === null) return undefined;
  const row = foundAt(path, rowHeld(world, match[1], match[2]));
  const repo = match[1];
  return pageOf(row.comments, params).map((comment) => commentDocument(repo, row, comment));
}

/**
 * The document of a row, pull request, run or latest release that `path` names in `world`, or undefined when no such route matches.
 * @param world the fake's world
 * @param path the REST path asked for, query string included
 */
function heldDocumentOf(world: FakeRowsWorld, path: string): unknown {
  const issue = issueRouteDocument(world, path);
  if (issue !== undefined) return issue;
  const pull = pullDocumentOf(world, path);
  if (pull !== undefined) return pull;
  const run = runDocumentOf(world, path);
  if (run !== undefined) return run;
  return latestReleaseDocumentOf(world, path);
}

/**
 * The row document `path` names as an issue in `world`: a row's, or none.
 * @param world the fake's world
 * @param path the REST path asked for, query string included
 */
function issueRouteDocument(world: FakeRowsWorld, path: string): object | undefined {
  const [route] = path.split("?");
  const match = /^repos\/([^/]+\/[^/]+)\/issues\/(\d+)$/.exec(route);
  if (match === null) return undefined;
  return issueDocument(world, match[1], match[2]);
}

/**
 * The pull request document `path` names in `world`'s home repository, when the world holds it.
 * @param world the fake's world
 * @param path the REST path asked for, query string included
 */
function pullDocumentOf(world: FakeRowsWorld, path: string): object | undefined {
  const [route] = path.split("?");
  const match = /^repos\/([^/]+\/[^/]+)\/pulls\/(\d+)$/.exec(route);
  if (match === null) return undefined;
  if (!isHome(world, match[1])) return undefined;
  const held = world.pulls.get(Number(match[2]));
  if (held === undefined) return undefined;
  return { number: held.number, state: stateOfPull(held), merged_at: held.mergedAt };
}

/**
 * The run document `path` names in `world`, when the world holds the run.
 * @param world the fake's world
 * @param path the REST path asked for, query string included
 */
function runDocumentOf(world: FakeRowsWorld, path: string): object | undefined {
  const [route] = path.split("?");
  const match = /^repos\/([^/]+\/[^/]+)\/actions\/runs\/(\d+)$/.exec(route);
  if (match === null) return undefined;
  if (!world.reports.messaging.runs.has(Number(match[2]))) return undefined;
  return { id: Number(match[2]), ...world.reports.messaging.runs.get(Number(match[2])) };
}

/**
 * The latest release document `path` names for the repository it holds in `world`.
 * @param world the fake's world
 * @param path the REST path asked for, query string included
 */
function latestReleaseDocumentOf(world: FakeRowsWorld, path: string): object | undefined {
  const [route] = path.split("?");
  const match = /^repos\/([^/]+\/[^/]+)\/releases\/latest$/.exec(route);
  if (match === null) return undefined;
  if (!world.reports.messaging.latestReleases.has(match[1])) return undefined;
  return { tag_name: world.reports.messaging.latestReleases.get(match[1]), draft: false, prerelease: false };
}

/**
 * A path a test seeds with an `Error` is a read GitHub refuses (HTTP 502), for that path alone: throws such a `seeded` value, and answers any other.
 * @param seeded the value a test seeded for the path
 */
function seededDocument(seeded: unknown): unknown {
  if (seeded instanceof Error) throw seeded;
  return seeded;
}

/**
 * The row of `repo` numbered `number` that `world` holds, if it holds it.
 * @param world the fake's world
 * @param repo the repository named, as `owner/name` or a placeholder
 * @param number the row's number, as the path writes it
 */
function rowHeld(world: FakeRowsWorld, repo: string, number: string): FakeRow | undefined {
  return isHome(world, repo) ? world.rows.get(Number(number)) : world.foreignRows.get(`${repo}#${number}`);
}

/**
 * `found`, or GitHub's 404 for `path` when there is nothing.
 * @param path the REST path asked for
 * @param found what the world holds at the path, when it holds something
 */
function foundAt<T>(path: string, found: T | undefined): T {
  if (found === undefined) throw notFound(path);
  return found;
}

/**
 * The issue document that `world` gives for `number` of `repo`: a row's, else a home pull request's, else none.
 * @param world the fake's world
 * @param repo the repository named, as `owner/name` or a placeholder
 * @param number the issue's number, as the path writes it
 */
function issueDocument(world: FakeRowsWorld, repo: string, number: string): object | undefined {
  const row = rowHeld(world, repo, number);
  if (row !== undefined) return { number: row.number, state: row.state.toLowerCase(), labels: row.labels.map((name) => ({ name })) };
  const pull = isHome(world, repo) ? world.pulls.get(Number(number)) : undefined;
  return pull === undefined ? undefined : { number: pull.number, state: stateOfPull(pull), labels: pull.labels.map((name) => ({ name })), pull_request: {} };
}

/**
 * The page `params` ask of `items`, as the REST listings page: `per_page` (30 when absent) and `page` (1 when absent).
 * @param items the whole listing, in order
 * @param params the query of the request, `per_page` and `page` among it
 */
function pageOf<T>(items: T[], params: URLSearchParams): T[] {
  const perPage = Number(params.get("per_page") ?? 30);
  const page = Number(params.get("page") ?? 1);
  return items.slice((page - 1) * perPage, page * perPage);
}

/**
 * `repos/o/n/issues?...`: the repository's rows AND its pull requests, as the issues endpoint lists both (a pull request carries `pull_request`), newest number first, filtered by `state` (open when absent) and `labels`.
 * @param world the fake's world
 * @param params the query of the request: `state` and `labels` among it
 */
function issuesListing(world: FakeRowsWorld, params: URLSearchParams): unknown[] {
  const state = params.get("state") ?? "open";
  const wanted = (params.get("labels") ?? "").split(",").filter((name) => name !== "");
  const listed = [
    ...[...world.rows.values()].map((row) => ({ number: row.number, title: row.title, state: row.state.toLowerCase(), labels: row.labels, created_at: row.createdAt, updated_at: row.updatedAt ?? row.createdAt, pull: false })),
    ...[...world.pulls.values()].map((pull) => ({ number: pull.number, title: pull.title ?? `Pull ${pull.number}`, state: stateOfPull(pull), labels: pull.labels, created_at: pull.createdAt, updated_at: pull.mergedAt ?? pull.closedAt ?? pull.createdAt, pull: true })),
  ].filter((item) => (state === "all" || item.state === state) && wanted.every((name) => item.labels.includes(name))).sort((a, b) => b.number - a.number);
  return pageOf(listed, params).map(({ labels, pull, ...item }) => ({ ...item, labels: labels.map((name) => ({ name })), ...(pull ? { pull_request: {} } : {}) }));
}

/**
 * `repos/o/n/pulls?...`: the repository's pull requests of a `state` (open when absent) against a `base` (any when absent), the most recently updated first.
 * @param world the fake's world
 * @param params the query of the request: `state` and `base` among it
 */
function pullsListing(world: FakeRowsWorld, params: URLSearchParams): unknown[] {
  const state = params.get("state") ?? "open";
  const base = params.get("base");
  const updatedAt = (pull: FakeRowPull): string => pull.mergedAt ?? pull.closedAt ?? pull.createdAt;
  const listed = [...world.pulls.values()].filter((pull) => (state === "all" || stateOfPull(pull) === state) && (base === null || (pull.baseRefName ?? "main") === base))
    .sort((a, b) => Date.parse(updatedAt(b)) - Date.parse(updatedAt(a)));
  return pageOf(listed, params).map((pull) => ({ number: pull.number, state: stateOfPull(pull), merged_at: pull.mergedAt, updated_at: updatedAt(pull), base: { ref: pull.baseRefName ?? "main" }, labels: pull.labels.map((name) => ({ name })) }));
}

/**
 * The rows of a repository the world holds (the home repository's, or a foreign row's).
 * @param world the fake's world
 * @param repo the repository named, as `owner/name` or a placeholder
 */
function rowsOf(world: FakeRowsWorld, repo: string): FakeRow[] {
  return isHome(world, repo) ? [...world.rows.values()] : [...world.foreignRows.entries()].filter(([key]) => key.startsWith(`${repo}#`)).map(([, row]) => row);
}

/**
 * The row `repo#number` of the world, or a foreign row it holds.
 * @param world the fake's world
 * @param repo the repository named, as `owner/name` or a placeholder
 * @param number the row's number
 */
function rowIn(world: FakeRowsWorld, repo: string, number: number): FakeRow {
  const row = isHome(world, repo) ? world.rows.get(number) : world.foreignRows.get(`${repo}#${number}`);
  if (row === undefined) throw new Error(`the fake holds no row ${repo}#${number}`);
  return row;
}

/**
 * An open pull request with nothing on it, against `main`, created at `2026-10-01T00:00:00Z`; `over` sets what a test is about (a merge: `merged: true, mergedAt`; the checks: `rollup`; a review: `reviewDecision`).
 * @param number the pull request's number
 * @param over what a test is about, as the pull request's fields
 */
export const fakeRowPull = (number: number, over: Partial<FakeRowPull> = {}): FakeRowPull => ({ number, body: "", headRefName: `agent/pull-${number}`, labels: [], isDraft: false, armed: false, merged: false, mergedAt: null,
  createdAt: "2026-10-01T00:00:00Z", comments: [], ...over });
