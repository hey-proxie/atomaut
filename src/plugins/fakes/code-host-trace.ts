// @ts-check
import type { CodeHostRows } from "../contracts/code-host-rows.ts";
import type { FakeRowsWorld } from "./code-host-rows.ts";

/** What the trace posts: the comments handed over by input, in order. */
export type FakeTrace = { inputComments: { repo: string; number: string; body: string }[] };

export const emptyTrace = (): FakeTrace => ({ inputComments: [] });

/**
 * A stand-in for an operation whose answer is GitHub's own text: it throws, naming the operation, since a test of the code that reads it runs against the GitHub plugin.
 * @param operation the name of the operation it stands in for
 */
const unmodeled = (operation: string) => (): never => {
  throw new Error(`the fake rows do not model ${operation}: its answer is GitHub's own, so a test that needs it runs against the GitHub plugin's rows`);
};

type Operations = Pick<CodeHostRows, "commentOnRowByInput" | "rowSnapshotOf" | "apiTextOf" | "conditionalGetOf">;

export function traceOperations(world: FakeRowsWorld): Operations {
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

const isHome = (world: FakeRowsWorld, repo: string): boolean => ["", "{owner}/{repo}", world.repo].includes(repo);

const rowIn = (world: FakeRowsWorld, repo: string, number: number) => {
  const row = isHome(world, repo) ? world.rows.get(number) : world.foreignRows.get(`${repo}#${number}`);
  if (row === undefined) throw new Error(`the fake holds no row ${repo}#${number}`);
  return row;
};
