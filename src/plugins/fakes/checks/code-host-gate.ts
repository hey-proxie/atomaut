// @ts-check
/** The fake code host's work gate: the state of its world that the gate reads, its operations (the parts in `code-host-gate/`) and the seeding of a row's label history. */
import type { FakeRowsWorld } from "../code-host-rows.ts";
import type { FakeGate, LabelHistorySeed } from "./code-host-gate.types.ts";
import { pullOperations } from "./code-host-gate/pull-operations.ts";
import { rowReads } from "./code-host-gate/row-reads.ts";
import { rowWrites } from "./code-host-gate/row-writes.ts";

export type { FakeJob, FakeRowEvent } from "./code-host-gate.types.ts";

export const emptyGate = (): FakeGate => ({ events: new Map(), commentsRefused: new Set(), crossReferences: new Map(), tags: new Set(), issueEvents: [], closedPulls: [], mainTip: null, diffs: new Map(),
  checkSummaries: new Map(), failingChecks: new Map(), mergeGroupRuns: [], mergeGroupJobs: new Map(), actionsJobs: new Map(), requiredChecks: null,
  labelListNotAList: false, closedRowsNotWhole: new Set(), closedRowsUnfiltered: false });

/**
 * The operations of the work gate over the world. They act on the world a test seeds, and ignore the run the gate hands them.
 * @param world the world the operations act on
 */
export function gateOperations(world: FakeRowsWorld): ReturnType<typeof rowReads> & ReturnType<typeof rowWrites> & ReturnType<typeof pullOperations> {
  return { ...rowReads(world), ...rowWrites(world), ...pullOperations(world) };
}

/**
 * Seeds who applied `label` to row `number`: `actors` is a login per line, oldest first (`null` for an event whose actor is gone), or an `Error` for a history the code host cannot read. A test that holds the history of
 * several rows calls it once per row. The times are one minute apart and end `endingAt` (default: now).
 * @param world the world the history is seeded into
 * @param options the history to seed
 * @param options.number the row the history is of
 * @param options.label the label that was applied
 * @param options.actors the logins that applied it, or the error a read answers
 * @param options.endingAt when the last event happened, now by default
 */
export function seedLabelHistory(world: FakeRowsWorld, { number, label, actors, endingAt = world.now() }: LabelHistorySeed): void {
  if (Error.isError(actors)) {
    world.gate.events.set(number, actors);
    return;
  }
  const logins = actors.split("\n").filter((line) => line !== "");
  const kept = world.gate.events.get(number);
  const events = kept === undefined || Error.isError(kept) ? [] : kept;
  for (const [at, login] of logins.entries()) events.push({ event: "labeled", label, actor: login === "null" ? null : login, at: new Date(endingAt - (logins.length - at) * 60_000).toISOString() });
  world.gate.events.set(number, events);
}
