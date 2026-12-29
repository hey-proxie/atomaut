import type { StackSettle } from "../../../src/plugins/contracts/code-host/merge-queue.types.ts";
import type { AsyncGh } from "../index.types.ts";

/** A row of GitHub's answer. */
export type Row = Readonly<Record<string, unknown>>;

/** A settle without the pull request it is of. */
export type Settle = Omit<StackSettle, "number" | "url">;

/** What a timeline said of a pull request: whether it is in a stack, and its first settle (null when nothing settled it yet). */
export type Timeline = Readonly<{ stacked: boolean; settle: Settle | null }>;

/** One pull request of the list, as much of it as is read here. */
export type ListedPull = Readonly<{ number: number; url: string; updatedAt: number; open: boolean; merged: boolean }>;

/** The timelines read, by `owner/name#number`, with the `updated_at` of the pull request each was read at. */
export type Memory = Map<string, Readonly<{ updatedAt: number; timeline: Timeline }>>;

/** One read: the plugin's `gh`, the timelines already read, the repository and the time to read from. */
export type Ask = Readonly<{ gh: AsyncGh; memory: Memory; repository: string; since: number }>;

/** The read of the stacked settles of a repository from a time. */
export type StackSettleReader = (repository: string, since: number) => Promise<readonly StackSettle[] | null>;

/** An event of a timeline, as GitHub answers it. */
export type Event = Record<string, unknown>;

/** The account that acted on an event: its login, and whether it is a bot or a person. */
export type Who = Readonly<{ login: string; type: "Bot" | "User" }>;
