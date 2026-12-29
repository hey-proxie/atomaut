// @ts-check
/**
 * The workflow states of the fake's teams: the ones every team has, and those the setup made.
 */

import type { FakeCreated } from "./tracker-setup.types.ts";
import type { NamedState } from "./tracker-states.types.ts";

/** The states every team of the fake has, by name, with the type the tracker gives each (contract 1.10's `setState` moves by name). */
export const FAKE_STATES: readonly NamedState[] = Object.freeze([
  { name: "Backlog", type: "backlog" }, { name: "Todo", type: "unstarted" }, { name: "In Progress", type: "started" },
  { name: "Done", type: "completed" }, { name: "Canceled", type: "canceled" }, { name: "Duplicate", type: "duplicate" },
]);

/** The states of `team`: every team's {@link FAKE_STATES}, and those of `created` that are states setup made in it. */
export const statesOf = (team: string, created: readonly FakeCreated[]): readonly NamedState[] =>
  [...FAKE_STATES, ...created.flatMap((made) => (made.kind === "state" && made.team === team ? { name: made.name, type: made.type } : []))];
