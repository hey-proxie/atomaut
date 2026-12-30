/** The REST listings of a repository's issues and pull requests. */

import type { FakeRowPull, FakeRowsWorld } from "../../code-host-rows-world/index.types.ts";
import { isHome, pageOf,stateOfPull } from "./world-rows.ts";

/**
 * The listing of `world` that `path` asks for: the issues listing or the pulls listing of the home repository, or undefined when no listing route matches.
 * @param world the fake's world
 * @param path the REST path asked for, query string included
 */
export function listDocumentOf(world: FakeRowsWorld, path: string): unknown[] | undefined {
  const [route, query = ""] = path.split("?", 2);
  const parameters = new URLSearchParams(query);
  const issues = /^repos\/([^/]+\/[^/]+)\/issues$/.exec(route);
  if (issues !== null && isHome(world, issues[1])) return issuesListing(world, parameters);
  const pulls = /^repos\/([^/]+\/[^/]+)\/pulls$/.exec(route);
  if (pulls !== null && isHome(world, pulls[1])) return pullsListing(world, parameters);
  return undefined;
}

/**
 * `repos/o/n/issues?...`: the repository's rows AND its pull requests, as the issues endpoint lists both (a pull request carries `pull_request`), newest number first, filtered by `state` (open when absent) and `labels`.
 * @param world the fake's world
 * @param parameters the query of the request: `state` and `labels` among it
 */
function issuesListing(world: FakeRowsWorld, parameters: URLSearchParams): unknown[] {
  const state = parameters.get("state") ?? "open";
  const wanted = (parameters.get("labels") ?? "").split(",").filter((name) => name !== "");
  const listed = [
    ...world.rows.values().map((row) => ({ number: row.number, title: row.title, state: row.state.toLowerCase(), labels: row.labels, created_at: row.createdAt, updated_at: row.updatedAt ?? row.createdAt, pull: false })),
    ...world.pulls.values().map((pull) => ({ number: pull.number, title: pull.title ?? `Pull ${pull.number}`, state: stateOfPull(pull), labels: pull.labels, created_at: pull.createdAt, updated_at: pull.mergedAt ?? pull.closedAt ?? pull.createdAt, pull: true })),
  ].filter((item) => (state === "all" || item.state === state) && wanted.every((name) => item.labels.includes(name))).toSorted((a, b) => b.number - a.number);
  return pageOf(listed, parameters).map(({ labels, pull, ...item }) => ({ ...item, labels: labels.map((name) => ({ name })), ...(pull && { pull_request: {} }) }));
}

/**
 * The most recent time a pull request was touched: when it merged, else when it was closed, else when it was created.
 * @param pull the pull request
 */
const updatedAtOf = (pull: FakeRowPull): string => pull.mergedAt ?? pull.closedAt ?? pull.createdAt;

/**
 * `repos/o/n/pulls?...`: the repository's pull requests of a `state` (open when absent) against a `base` (any when absent), the most recently updated first.
 * @param world the fake's world
 * @param parameters the query of the request: `state` and `base` among it
 */
function pullsListing(world: FakeRowsWorld, parameters: URLSearchParams): unknown[] {
  const state = parameters.get("state") ?? "open";
  const base = parameters.get("base");
  const listed = world.pulls.values().filter((pull) => (state === "all" || stateOfPull(pull) === state) && (base === null || (pull.baseRefName ?? "main") === base))
    .toArray().toSorted((a, b) => Date.parse(updatedAtOf(b)) - Date.parse(updatedAtOf(a)));
  return pageOf(listed, parameters).map((pull) => ({ number: pull.number, state: stateOfPull(pull), merged_at: pull.mergedAt, updated_at: updatedAtOf(pull), base: { ref: pull.baseRefName ?? "main" }, labels: pull.labels.map((name) => ({ name })) }));
}
