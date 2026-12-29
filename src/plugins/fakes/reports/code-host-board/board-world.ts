/** What the board's operations read of the world a test seeds: a repository's rows, what it refuses, and only the fields a caller names. */

import type { FakeRow, FakeRowsWorld } from "../../code-host-rows.ts";

export const isHome = (world: FakeRowsWorld, repository: string): boolean => ["", "{owner}/{repo}", world.repo].includes(repository);

/**
 * A repository or a document the world holds nothing for is a refused read, so this throws for it.
 * @param held the value the world holds, if any
 * @param what what the value is, for the message
 */
export const seeded = <T>(held: T | undefined, what: string): T => {
  if (held === undefined) throw new Error(`the fake holds no ${what}`);
  return held;
};

export const updatedOf = (row: FakeRow): string => row.updatedAt ?? row.closedAt ?? row.createdAt;

/**
 * A read aimed at `repo` is refused when the world says that repository refuses, and a read of one state of a listing is refused when `world.failures` names it (`rowsListedIn closed`, `pullsListedIn merged`).
 * @param world the world a test seeds
 */
export const reachOf = (world: FakeRowsWorld) => (repository: string, operation?: string): void => {
  const refusal = world.reports.board.refusals.get(repository);
  if (refusal !== undefined) throw refusal;
  const failure = operation === undefined ? undefined : world.failures.get(operation);
  if (failure !== undefined) throw failure;
};

export const commentsOfRow = (world: FakeRowsWorld, repository: string, number: string | number) => {
  const row = rowsOf(world, repository).find((held) => held.number === Number(number));
  if (row === undefined) throw new Error(`the fake holds no row ${repository}#${number}`);
  return row.comments;
};

export function rowsOf(world: FakeRowsWorld, repository: string): FakeRow[] {
  if (isHome(world, repository)) return world.rows.values().toArray();
  return [...world.foreignRows].filter(([key]) => key.startsWith(`${repository}#`)).map(([, row]) => row);
}

/**
 * `row`, less the fields a caller did not name: `gh` answers only what was asked.
 * @param row every field the listing holds of it
 * @param fields the comma-separated fields the caller names
 */
export function onlyAsked<Row extends object>(row: Row, fields: string): Row {
  const asked = new Set(fields.split(","));
  for (const field of Object.keys(row)) if (!asked.has(field)) Reflect.deleteProperty(row, field);
  return row;
}
