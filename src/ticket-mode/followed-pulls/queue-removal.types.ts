import type { Unreadable } from "../../lib/unreadable.types.ts";
import type { PullFeedback, PullQueue } from "../../plugins/contracts/code-host.ts";
import type { FollowedRead } from "./problem.types.ts";

/** What an item says of a removal, and what it says to do about it; `isWaiting` says nothing of it waits on a person, so it is only watched. */
export type Told = Readonly<{ words: string; act: string; isWaiting?: true }>;

/**
 * What the board keeps of the merge queue for a followed pull request, at one `head`:
 * `removedAt` is the removal whose failed jobs `failed` names ({@link Unreadable} when they could not be read, asked again from `readRetryAt`; `null` in the file); `asked` is when the board asked for it to be queued, and after which removal (`after`, null for a new head);
 * `spared` says the change did not cause the newest removal (HEY-545, HEY-679): `answered` for one the head is put back after or waits to be, `again` once its put-backs are spent, and `awaitsMain` that it waits on the default branch. `refused` is why the arm bot could not be asked; `stopped` is why the last look did not ask; `thrownOut` says this head or an earlier one was thrown out for failed checks and no other removal followed; `told` is what the item says.
 */
export type QueueWatch = Readonly<{
  head: string;
  thrownOut?: boolean;
  removedAt?: number;
  failed?: string | Unreadable;
  readRetryAt?: number;
  asked?: Readonly<{ at: number; after: number | null }>;
  refused?: Readonly<{ words: string; retryAt: number }>;
  stopped?: string;
  spared?: "answered" | "again";
  awaitsMain?: true;
  told?: Told;
}>;

/** The feedback of a pull request whose host says what its merge queue did. */
export type QueuedFeedback = PullFeedback & Readonly<{ queue: PullQueue }>;

/** One look's reads of a pull request whose host says what its merge queue did. */
export type QueuedRead = FollowedRead & Readonly<{ feedback: QueuedFeedback }>;

/** A look's reads with what the board knows besides: whether the code host can ask the arm bot, and the caller's clock. */
export type QueueLook = Readonly<{ read: QueuedRead; canAsk: boolean; now: number }>;

/** The ask the board owes, naming the removal it answers: `after` is null for a new head. */
export type AskedAfter = Readonly<{ after: number | null }>;
