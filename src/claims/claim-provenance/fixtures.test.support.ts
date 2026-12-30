/** The closed rows and label events the provenance tests are fed, and the fake code host that serves them. */
import { substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import type { ClosedRowListingEntry, LabelEvent } from "../claim-provenance.types.ts";

/**
 * The fake code host holding closed rows (`closed`: number, close time and, where a test names it, why it closed) and the repository's label events (`events`, by row number, oldest first), which is what the
 * audit's three reads (the closed listing, the event log and the pull request that closed a row) are rendered from. `refuse` names an operation whose read is refused, as GitHub refuses one.
 */
export function fakeProvenance({ closed = [] as Pick<ClosedRowListingEntry, "number" | "closedAt" | "stateReason">[], events = {} as Record<number, LabelEvent[]>, refuse = [] as string[] } = {}) {
  const host = createFakeCodeHost();
  const { rowsWorld: world } = host;
  for (const { number, closedAt, stateReason } of closed) {
    world.rows.set(number, fakeRow(world, number, { title: number === 1 ? "a" : `row ${number}`, state: "CLOSED", closedAt }));
    if (stateReason !== undefined) world.misc.stateReasons.set(number, stateReason);
  }
  for (const [number, history] of Object.entries(events)) world.gate.events.set(Number(number), history.map((event) => ({ ...event, actor: null })));
  for (const operation of refuse) world.failures.set(operation, new Error("gh exploded"));
  substituteCodeHost(host);
  return world;
}

export const row = (number: number, closedAt: string, events: unknown[] = []) =>
  ({ number, title: `row ${number}`, closedAt, events }) as never;
export const labelEvent = (event: LabelEvent["event"], label: string, at: string): LabelEvent => ({ event, label, at });

/**
 * One line of the event log.
 * @param number the row's issue number
 * @param event `labeled` or `unlabeled`
 * @param when the label and its time
 * @param when.label the label
 * @param when.at the time it was applied or removed
 */
export const line = (number: number, event: string, { label, at }: Pick<LabelEvent, "label" | "at">) =>
  JSON.stringify({ number, event, label, at });
export const FIRST_CLOSED = [{ number: 1, closedAt: "2026-09-09T10:00:00Z" }];

export const closedRow = (number: number, closedAt: string, stateReason?: string) =>
  ({ number, title: `row ${number}`, closedAt, events: [], stateReason });
