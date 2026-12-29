/** What the gate's operations read of the world a test seeds: its rows, their events and comments, and an answer that is an error. */

import type { FakeRow, FakeRowsWorld } from "../../code-host-rows.ts";
import type { FakeRowEvent } from "../code-host-gate.types.ts";

export const answer = <T>(found: T | Error): T => {
  if (Error.isError(found)) throw found;
  return found;
};

export const rowOf = (world: FakeRowsWorld, number: number | string): FakeRow => {
  const row = world.rows.get(Number(number));
  if (row === undefined) throw new Error(`the fake holds no row #${number}`);
  return row;
};

export const iso = (world: FakeRowsWorld): string => new Date(world.now()).toISOString();

export const eventsOf = (world: FakeRowsWorld, number: number): FakeRowEvent[] => (answer(world.gate.events.get(number) ?? []));

/**
 * Whether `repository` names the world's own repository: by name, by `gh`'s own placeholder, or by naming none.
 * @param world the world whose repository is the home one
 * @param repository the repository the read names, if any
 */
const isHome = (world: FakeRowsWorld, repository: string | undefined): boolean => [undefined, "", "{owner}/{repo}", world.repo].includes(repository);

/**
 * The row `repository#number` is, in this repository's world or among the foreign rows.
 * @param world the world whose rows are read
 * @param repository the repository the row is in
 * @param number the row's number
 */
export function rowIn(world: FakeRowsWorld, repository: string | undefined, number: number): FakeRow {
  if (isHome(world, repository)) return rowOf(world, number);
  const foreign = world.foreignRows.get(`${repository}#${number}`);
  if (foreign === undefined) throw new Error(`the fake holds no row ${repository}#${number}`);
  return foreign;
}

export function commentsOfRow(world: FakeRowsWorld, number: number) {
  if (world.gate.commentsRefused.has(number)) throw new Error(`the fake refuses the comments of #${number}`);
  return rowOf(world, number).comments;
}
