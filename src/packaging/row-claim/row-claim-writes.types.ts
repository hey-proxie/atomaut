import type { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";

/** A piece of work whose result is not known to be a value. */
export type UnknownAct = () => unknown;

/** The outcome of a piece of work: what it threw, or what it returned directly. */
export type ThrownOrReturned = { thrown?: Error, direct?: unknown };

/** The status move a claim asks the board for: the owner, the project number, and the item's url. */
export type ProjectStatusMove = { owner: string; projectNumber: number; url: string };

/** The part of a claim's outcome that names why its status did not move. */
export type StatusReasonOutcome = { statusReason: string };

/** The row operations of the fake code host. */
export type FakeRows = ReturnType<typeof createFakeCodeHost>["rows"];
