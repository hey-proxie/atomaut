import type { CodeHost } from "../../plugins/contracts/code-host.ts";
import type { MergedPull, MergedPullsRepository } from "../../plugins/contracts/code-host-merged-pulls.types.ts";
import type { Offering } from "../../plugins/has-features.types.ts";
import type { QueueRemoval } from "./figures.types.ts";

/** A clock and a timer, which a test controls. */
export type Clock = Readonly<{ now: () => number; wait: (ms: number) => Promise<void> }>;

/** What one reading of the code host is given: the host, the repositories the board names, the state folder, the clock, and the time by which it must have answered. */
export type HostAsk = Readonly<{ codeHost: CodeHost; repositories: readonly string[]; stateDir: string; clock: Clock; deadline: number }>;

/** A {@link HostAsk} whose code host reads merged pull requests. */
export type MergedPullsAsk = HostAsk & Readonly<{ codeHost: Offering<CodeHost, "readMergedPulls"> }>;

/** The reading of one day: `staleDeadline` is when the reading of a day already held gives up. */
export type DayAsk = MergedPullsAsk & Readonly<{ staleDeadline: number }>;

/** One day asked of the code host: its start, the repositories asked, and whether all of them are already held. */
export type AskedDay = Readonly<{ day: number; missing: readonly string[]; isHeld: boolean }>;

/** What the code host answered: the merged pull requests (null when it has no such read), the queue's removals, whether the period before was read whole, and what was not read. */
export type HostRead = Readonly<{ pulls: readonly MergedPullsRepository[] | null; removals: readonly QueueRemoval[]; pullsBeforeRead: boolean; notRead: readonly string[] }>;

/** A removal before the test that failed in it is read. */
export type RawRemoval = Readonly<{ url: string; at: number; reason: string; groupCommit: string | null }>;

/** A read of the host, and the time by which it must be back. */
export type Read<T> = () => Promise<T>;
export type Limit = Readonly<{ clock: Clock; deadline: number }>;

/** What is done with one item of a list. */
export type Act<T> = (item: T) => Promise<void>;

/** The days read, by their start, and by repository the days not read. */
export type DaysRead = Readonly<{ days: ReadonlyMap<number, Record<string, readonly MergedPull[]>>; unread: ReadonlyMap<string, readonly number[]> }>;

/** The removals found, and whether those of open pull requests were read. */
export type Removals = Readonly<{ removals: readonly RawRemoval[]; isOpenRead: boolean }>;

/** A read of one source of the figures. */
export type Source<T> = () => T | Promise<T>;

/** What a merge group failed on: the test's name, or null when it failed on no test. */
export type FoundTest = Readonly<{ name: string | null }>;

/** What the board's own sources are read by: its state directory and the repositories it names. */
export type OwnAsk = Pick<HostAsk, "stateDir" | "repositories">;
