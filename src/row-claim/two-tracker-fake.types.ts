import type { createFakeCodeHost } from "../plugins/fakes/code-host.ts";

/** One call a watched row operation was made with: the operation, and the repository it was aimed at. */
export type RowCallSeen = { op: string; repo: string | null };

/** The fake code host that the rows of the fake are built on. */
export type FakeCodeHost = ReturnType<typeof createFakeCodeHost>;

/** The fake's world: the rows, the rules and the failures of one fake code host. */
export type FakeWorld = FakeCodeHost["rowsWorld"];

/** A Status move of a row on a project board: its owner, board number, address and the status it is put to. */
export type StatusMove = { owner: string; projectNumber: number; url: string; status: string };

/** What the fake's rows are watched with: the world, the moves made, the calls seen, and the row operations. */
export type WatchedRows = { world: FakeWorld; moves: StatusMove[]; seen: RowCallSeen[]; rows: NonNullable<FakeCodeHost["rows"]> };

/** The labels and bodies the fake's two rows start with; a missing one takes the default. */
export type FakeSeed = { first?: string[], second?: string[], bodies?: { first?: string, second?: string }, referenced?: "open" | "closed" };

/** A request whose repository a row operation is aimed at. */
export type RepositoryRequest = { repo?: string };

/** A row operation of the fake as the watch wraps it: any arguments in, any value out. */
export type WatchedMember = (...given: unknown[]) => unknown;

/** Makes the next comment id. */
export type NextCommentId = () => number;

/** Stamps a comment with the time it is written at, as an ISO string. */
export type CommentStamp = () => string;
