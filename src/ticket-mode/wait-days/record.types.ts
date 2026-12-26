import type { WaitTarget } from "../board-view/long-waits.types.ts";

/**
 * One wait: the run `key` queued on the ticket `on`, from `since` (its `waitSince`) until `seen`, the last pass that saw it, to the minute. `pull` is the holder's pull request whose files hold the run, and `merged` whether
 * the board read that one as merged while the run still waited.
 */
export type RecordedWait = Readonly<{ key: string; on: string; kind: WaitTarget["kind"]; since: number; seen: number; pull?: string; merged: boolean }>;

/** The waits of one day, by `<key>><on>`. A day with a pass and no wait holds none, and is still a day the record covers. */
export type WaitDay = Readonly<{ waits: Readonly<Record<string, RecordedWait>> }>;

/** The record: the day it began to be kept, and each day the board ran a pass. */
export type WaitDays = Readonly<{ since: string; days: Readonly<Record<string, WaitDay>> }>;

/** What is known besides the queue: the `record` as kept so far, and the pull requests the code host has `confirmed` merged. */
export type Known = Readonly<{ record?: WaitDays | null; confirmed?: ReadonlySet<string> }>;

/** A wait's identity: its run `key`, the ticket `on` it waits, and the time `since` it began. */
export type WaitIdentity = Readonly<{ key: string; on: string; since: number }>;

/** The options of a holding pull request: the pull requests the host has confirmed merged, and the one the wait was named with before. */
export type HoldingOptions = Readonly<{ confirmed?: ReadonlySet<string>; before?: string }>;

/** A pull request that holds a wait's files: its address, and whether it is read as merged. */
export type HeldPull = Readonly<{ url: string; merged: boolean }>;

