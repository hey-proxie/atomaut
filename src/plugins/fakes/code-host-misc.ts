// @ts-check
import type { CodeHostRows } from "../contracts/code-host-rows.ts";
import type { FakeRow, FakeRowsWorld } from "./code-host-rows.ts";
import { closedUnmerged } from "./pull-closed.ts";

/** The pull request a closed row's closing event names, as the audit reads it. */
export type FakeClosingPull = { number: number; headRefName: string; merged: boolean; createdAt: string; labels: string[] };

/** What the audit and the clock read of the world beyond its rows and the gate's label history. */
export type FakeMisc = {
  /** Why a closed row closed (`COMPLETED`, `NOT_PLANNED`), by number; absent is a row whose listing carries none. */
  stateReasons: Map<number, string>;
  /** The pull request that closed a row, by number; `null` or absent is a row no pull request closed. */
  closingPulls: Map<number, FakeClosingPull | null>;
};

export const emptyMisc = (): FakeMisc => ({ stateReasons: new Map(), closingPulls: new Map() });

const rowOf = (world: FakeRowsWorld, repo: string, number: number): FakeRow => {
  const row = repo === world.repo ? world.rows.get(number) : world.foreignRows.get(`${repo}#${number}`);
  if (row === undefined) throw new Error(`the fake holds no row ${repo}#${number}`);
  return row;
};

const historyOf = (world: FakeRowsWorld, number: number) => {
  const events = world.gate.events.get(number) ?? [];
  if (events instanceof Error) throw events;
  return events;
};

/**
 * Records the read in the world's calls, then makes it.
 * @param world the seeded world whose calls record the read
 * @param line the call's text, as the calls list it
 * @param read the read to make
 */
const noted = <T>(world: FakeRowsWorld, line: string, read: () => T): T => {
  world.calls.push(line);
  return read();
};

/**
 * An open pull request or a closed one, as GitHub words its state.
 * @param pull the pull request, by whether it is merged and when it closed
 * @param pull.merged whether the pull request was merged
 * @param pull.closedAt when the pull request closed, or null while it is open
 */
const stateOfPull = (pull: { merged: boolean; closedAt?: string | null }): string => (pull.merged ? "MERGED" : closedUnmerged(pull) ? "CLOSED" : "OPEN");

const removeLabelsOn = (world: FakeRowsWorld, { repo, number, labels }: Parameters<CodeHostRows["removeLabelsFromRow"]>[0]): void => {
  const row = rowOf(world, repo, number);
  row.labels = row.labels.filter((label) => !labels.includes(label));
  world.calls.push(`removeLabelsFromRow #${number}`);
};

const closingTimelineOf = (world: FakeRowsWorld, number: number): string => {
  const closing = world.misc.closingPulls.get(number) ?? null;
  const nodes = closing === null ? [] : [{ closer: { number: closing.number, headRefName: closing.headRefName, merged: closing.merged, createdAt: closing.createdAt, labels: { nodes: closing.labels.map((name) => ({ name })) } } }];
  return JSON.stringify({ data: { repository: { issue: { timelineItems: { nodes } } } } });
};

const closedRowListingOf = (world: FakeRowsWorld, limit: number): string => JSON.stringify([...world.rows.values()].filter((row) => row.state === "CLOSED").slice(0, limit)
  .map(({ number, title, closedAt }) => ({ number, title, closedAt, ...(world.misc.stateReasons.has(number) ? { stateReason: world.misc.stateReasons.get(number) } : {}) })));

const labelEventLogOf = (world: FakeRowsWorld): string => [...world.gate.events].flatMap(([number, events]) => (events instanceof Error ? [] : events.map(({ event, label, at }) => JSON.stringify({ number, event, label, at })))).map((line) => `${line}\n`).join("");

const rowFactsOf = (world: FakeRowsWorld, repo: string, number: number) => {
  const row = rowOf(world, repo, number);
  return { body: row.body, labels: row.labels.map((name) => ({ name })), state: row.state, closedAt: row.closedAt };
};

const openListingOf = (world: FakeRowsWorld, kind: "issues" | "pulls") => (kind === "issues"
  ? [...world.rows.values()].filter((row) => row.state === "OPEN").map(({ number, title, body }) => ({ number, title, body }))
  : [...world.pulls.values()].filter((pull) => stateOfPull(pull) === "OPEN").map(({ number, title, body, createdAt }) => ({ number, title: title ?? "", body, created_at: createdAt })));

const labelOperations = (world: FakeRowsWorld): Pick<CodeHostRows, "labelEventsOf" | "removeLabelsFromRow" | "labelEventLogTextOf"> => ({
  labelEventsOf: ({ row }) => historyOf(world, row).map(({ event, label, at }) => ({ event, label, at })),
  removeLabelsFromRow: (request) => removeLabelsOn(world, request),
  labelEventLogTextOf: () => labelEventLogOf(world),
});

const closingOperations = (world: FakeRowsWorld): Pick<CodeHostRows, "closingTimelineTextOf" | "closedRowListingTextOf" | "pullStatesOf" | "pullStatesOfBranchIn"> => ({
  closingTimelineTextOf: ({ number }) => closingTimelineOf(world, number),
  closedRowListingTextOf: ({ limit }) => closedRowListingOf(world, limit),
  pullStatesOf: ({ limit }) => [...world.pulls.values()].slice(0, limit).map((pull) => ({ number: pull.number, state: stateOfPull(pull), headRefName: pull.headRefName })),
  pullStatesOfBranchIn: ({ branch }) => [...world.pulls.values()].filter((pull) => pull.headRefName === branch).map((pull) => ({ number: pull.number, state: stateOfPull(pull) })),
});

const rowOperations = (world: FakeRowsWorld): Pick<CodeHostRows, "rowFactsIn" | "openRestListingOf" | "rowBodyIn"> => ({
  rowFactsIn: ({ repo, number }) => rowFactsOf(world, repo, number),
  openRestListingOf: ({ kind }) => noted(world, `openRestListingOf ${kind}`, () => openListingOf(world, kind)),
  rowBodyIn: ({ repo, number }) => noted(world, `rowBodyIn #${number}`, () => rowOf(world, repo, number).body),
});

/**
 * The provenance reads answer GitHub's text, rendered from the rows and events, so a core test seeds rows and not a stubbed answer.
 * A refused read is `world.failures` naming the operation, which `createFakeRows` applies to every operation.
 * @param world the seeded world the operations act on
 */
export function miscOperations(world: FakeRowsWorld): Pick<CodeHostRows, "labelEventsOf" | "removeLabelsFromRow" | "closingTimelineTextOf" | "closedRowListingTextOf" | "labelEventLogTextOf" | "pullStatesOf" | "pullStatesOfBranchIn"
  | "rowFactsIn" | "openRestListingOf" | "rowBodyIn"> {
  return {
    ...labelOperations(world),
    ...closingOperations(world),
    ...rowOperations(world),
  };
}
