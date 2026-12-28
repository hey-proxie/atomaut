import type { StateMove } from "../../src/plugins/contracts/tracker-records.types.ts";

/** A request to move an issue into the state named, out of one of the states listed. */
export type MoveRequest = { name: string; from: ReadonlySet<string> };

/** What a move did: the state it moved the issue out of, when it moved, and a note on why it did not. */
export type MoveOutcome = { moved: StateMove | null; note: string | null };
