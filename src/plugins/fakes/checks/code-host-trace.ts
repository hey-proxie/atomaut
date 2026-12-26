// @ts-check
import type { CodeHostRows } from "../../contracts/code-host-rows.types.ts";
import type { FakeRowsWorld } from "../code-host-rows-world/index.types.ts";
import type { FakeTrace, TraceOperations } from "./code-host-trace.types.ts";

export const emptyTrace = (): FakeTrace => ({ inputComments: [] });

/**
 * A stand-in for an operation whose answer is GitHub's own text: it throws, naming the operation, since a test of the code that reads it runs against the GitHub plugin.
 * @param operation the name of the operation it stands in for
 */
const unmodeled = (operation: string) => (): never => {
  throw new Error(`the fake rows do not model ${operation}: its answer is GitHub's own, so a test that needs it runs against the GitHub plugin's rows`);
};

export function traceOperations(world: FakeRowsWorld): TraceOperations {
  return {
    commentOnRowByInput: (request) => commentOnRow(world, request),
    rowSnapshotOf: (request) => snapshotOfRow(world, request),
    apiTextOf: unmodeled("apiTextOf"),
    conditionalGetOf: unmodeled("conditionalGetOf"),
  };
}

function commentOnRow(world: FakeRowsWorld, { repo, number, body }: Parameters<CodeHostRows["commentOnRowByInput"]>[0]): void {
  rowIn(world, repo, Number(number)).comments.push({ id: world.takeCommentId(), body, createdAt: new Date(world.now()).toISOString() });
  world.reports.trace.inputComments.push({ repo, number: String(number), body });
}

function snapshotOfRow(world: FakeRowsWorld, { repo, number }: Parameters<CodeHostRows["rowSnapshotOf"]>[0]) {
  const row = rowIn(world, repo, number);
  return { number: row.number, state: row.state, title: row.title, body: row.body, labels: row.labels.map((name) => ({ name })) };
}

const isHome = (world: FakeRowsWorld, repository: string): boolean => ["", "{owner}/{repo}", world.repo].includes(repository);

const rowIn = (world: FakeRowsWorld, repository: string, number: number) => {
  const row = isHome(world, repository) ? world.rows.get(number) : world.foreignRows.get(`${repository}#${number}`);
  if (row === undefined) throw new Error(`the fake holds no row ${repository}#${number}`);
  return row;
};
