import type { ViewEntry } from "../view-types-and-filters.ts";

/** One wait a run's worker declared, as the board reads it. */
export type DeclaredWait = NonNullable<NonNullable<ViewEntry["working"]>["waits"]>[number];

/** The ticket a queued run waits on and why: a `blocker` that holds it back, or the `files` of a run that holds paths it needs. */
export type WaitTarget = Readonly<{ key: string; kind: "blocker" | "files" }>;

/** Whether a ticket's run can move by itself, and the sentence that says why: the status the board shows for it, and what it waits on when it is Blocked or Waiting. */
export type HolderMove = Readonly<{ moves: boolean; words: string }>;

/** Whether a run moves with no person, and what the sentence names after its status: what it waits on, or what a queued one waits behind. */
export type RunMove = Readonly<{ moves: boolean; on: string }>;

/** A queued run that has waited longer than {@link LONG_WAIT_MS} on the same ticket. */
export type LongWait = Readonly<{ key: string; on: string; kind: WaitTarget["kind"]; since: number; holder: HolderMove }>;
