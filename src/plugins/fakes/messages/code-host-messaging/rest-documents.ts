/** The REST document the world gives for a path: seeded, a listing, or one comment, row, pull request, run or release. */

import type { FakeRow, FakeRowsWorld } from "../../code-host-rows-world/index.types.ts";
import { listDocumentOf } from "./rest-listings.ts";
import { isHome, notFound, pageOf,rowHeld, rowsOf, stateOfPull } from "./world-rows.ts";

/**
 * One comment the way the comments endpoint gives it.
 * @param repository the repository the row is in
 * @param row the row the comment is on
 * @param comment the comment held by the world
 */
const commentDocument = (repository: string, row: FakeRow, comment: FakeRow["comments"][number]) => ({ id: comment.id, body: comment.body, created_at: comment.createdAt, author_association: comment.association ?? "NONE",
  user: { login: comment.author ?? "" }, html_url: `https://github.com/${repository}/issues/${row.number}#issuecomment-${comment.id}` });

/**
 * The REST document the world gives for `path`: what a test seeded for that exact path (query string included) first; else a LISTING of the rows and pull requests (`issues?...`, `pulls?...`), a comment, a row's comments,
 * a row, a pull request, a run or the latest release the world holds. What it holds none of is GitHub's 404.
 * @param world the fake's world
 * @param path the REST path asked for, query string included
 */
export function restDocumentOf(world: FakeRowsWorld, path: string): unknown {
  if (world.reports.messaging.rest.has(path)) return seededDocument(world.reports.messaging.rest.get(path));
  const listed = listDocumentOf(world, path);
  if (listed !== undefined) return listed;
  const single = singleDocumentOf(world, path);
  if (single !== undefined) return single;
  throw notFound(path);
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
  const [route] = path.split("?", 1);
  const match = /^repos\/([^/]+\/[^/]+)\/issues\/comments\/(\d+)$/.exec(route);
  if (match === null) return undefined;
  const id = Number(match[2]);
  const repository = match[1];
  for (const row of rowsOf(world, repository)) {
    const comment = row.comments.find((held) => held.id === id);
    if (comment !== undefined) return commentDocument(repository, row, comment);
  }
  throw notFound(path);
}

/**
 * The documents of the comments on the row `path` names in `world`, the page the query asks for, or undefined when no route matches.
 * @param world the fake's world
 * @param path the REST path asked for, query string included
 */
function rowCommentsDocument(world: FakeRowsWorld, path: string): unknown {
  const [route, query = ""] = path.split("?", 2);
  const parameters = new URLSearchParams(query);
  const match = /^repos\/([^/]+\/[^/]+)\/issues\/(\d+)\/comments$/.exec(route);
  if (match === null) return undefined;
  const row = foundAt(path, rowHeld(world, match[1], match[2]));
  const repository = match[1];
  return pageOf(row.comments, parameters).map((comment) => commentDocument(repository, row, comment));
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
  const [route] = path.split("?", 1);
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
  const [route] = path.split("?", 1);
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
  const [route] = path.split("?", 1);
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
  const [route] = path.split("?", 1);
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
  if (Error.isError(seeded)) throw seeded;
  return seeded;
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
 * The issue document that `world` gives for `number` of `repository`: a row's, else a home pull request's, else none.
 * @param world the fake's world
 * @param repository the repository named, as `owner/name` or a placeholder
 * @param number the issue's number, as the path writes it
 */
function issueDocument(world: FakeRowsWorld, repository: string, number: string): object | undefined {
  const row = rowHeld(world, repository, number);
  if (row !== undefined) return { number: row.number, state: row.state.toLowerCase(), labels: row.labels.map((name) => ({ name })) };
  const pull = isHome(world, repository) ? world.pulls.get(Number(number)) : undefined;
  return pull === undefined ? undefined : { number: pull.number, state: stateOfPull(pull), labels: pull.labels.map((name) => ({ name })), pull_request: {} };
}
