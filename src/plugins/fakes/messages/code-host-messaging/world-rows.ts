/** What the messaging reads of the world a test seeds: its rows by repository, a pull request's state, a page of a listing and GitHub's 404. */

import type { FakeRow, FakeRowPull, FakeRowsWorld } from "../../code-host-rows-world/index.types.ts";
import { isClosedUnmerged } from "../../pulls/pull-closed.ts";

/**
 * Whether `repository` names the world's own repository.
 * @param world the fake's world, which names its repository
 * @param repository the repository named, as `owner/name` or a placeholder
 */
export const isHome = (world: FakeRowsWorld, repository: string): boolean => ["", "{owner}/{repo}", world.repo].includes(repository);

export const iso = (world: FakeRowsWorld): string => new Date(world.now()).toISOString();

/**
 * What GitHub answers for a document it does not hold.
 * @param path the path that was asked for
 */
export const notFound = (path: string): Error => Object.assign(new Error(`gh: Not Found (HTTP 404): the fake holds no document at ${path}`), { status: 1, stderr: "gh: Not Found (HTTP 404)" });

export const stateOfPull = (pull: FakeRowPull): "open" | "closed" => (pull.merged || isClosedUnmerged(pull) ? "closed" : "open");

/**
 * The rows of a repository the world holds (the home repository's, or a foreign row's).
 * @param world the fake's world
 * @param repository the repository named, as `owner/name` or a placeholder
 */
export function rowsOf(world: FakeRowsWorld, repository: string): FakeRow[] {
  return isHome(world, repository) ? world.rows.values().toArray() : world.foreignRows.entries().filter(([key]) => key.startsWith(`${repository}#`)).map(([, row]) => row).toArray();
}

/**
 * The row `repo#number` of the world, or a foreign row it holds.
 * @param world the fake's world
 * @param repository the repository named, as `owner/name` or a placeholder
 * @param number the row's number
 */
export function rowIn(world: FakeRowsWorld, repository: string, number: number): FakeRow {
  const row = isHome(world, repository) ? world.rows.get(number) : world.foreignRows.get(`${repository}#${number}`);
  if (row === undefined) throw new Error(`the fake holds no row ${repository}#${number}`);
  return row;
}

/**
 * The row of `repository` numbered `number` that `world` holds, if it holds it.
 * @param world the fake's world
 * @param repository the repository named, as `owner/name` or a placeholder
 * @param number the row's number, as the path writes it
 */
export function rowHeld(world: FakeRowsWorld, repository: string, number: string): FakeRow | undefined {
  return isHome(world, repository) ? world.rows.get(Number(number)) : world.foreignRows.get(`${repository}#${number}`);
}

/**
 * The page `params` ask of `items`, as the REST listings page: `per_page` (30 when absent) and `page` (1 when absent).
 * @param items the whole listing, in order
 * @param parameters the query of the request, `per_page` and `page` among it
 */
export function pageOf<T>(items: T[], parameters: URLSearchParams): T[] {
  const perPage = Number(parameters.get("per_page") ?? 30);
  const page = Number(parameters.get("page") ?? 1);
  return items.slice((page - 1) * perPage, page * perPage);
}
