import type { fakeRow } from "../../plugins/fakes/code-host-rows.ts";

/** A blocker a row names: its number, and whether that row is open or closed. */
export type Blocker = [number, "OPEN" | "CLOSED"];

/** A row of the world: the blockers it names (a blocker with no row of its own reads as open, as a node with no state does), or `"unread"` for an edge list that cannot be read whole. */
export type RowSpec = Blocker[] | "unread" | "absent";

/** The shape of a verdict this file reads: every verdict has a kind, and some carry a reason. */
export type VerdictLike = { kind: string };

/** A fake code host world that records the calls made to it, in order. */
export type CallRecordingWorld = { calls: string[] };

/** A change made to the world before a case runs. */
export type WorldArrangement = () => void;

/** Seats one row in the fake world: where it goes is up to the caller. */
export type RowPut = (row: ReturnType<typeof fakeRow>) => void;

/** One arm-pr case: the rows the world holds, the comments on the pull request, the call to fail, and the body. */
export type ArmFixture = { rows: Record<number, RowSpec>; comments?: string[]; refuse?: "commentOnPull" | "readPullComments"; body?: string };
