import type { FollowedRead } from "./problem.types.ts";

/** What an item says of a removal, and what it says to do about it; `isWaiting` says nothing of it waits on a person, so it is only watched. */
export type Told = Readonly<{ words: string; act: string; isWaiting?: true }>;

/**
 * What the board keeps of the merge queue for a followed pull request, at one `head`:
 * `removedAt` is the removal whose failed jobs `failed` names (null when they could not be read, asked again from `readRetryAt`); `asked` is when the board asked for it to be queued, and after which removal (`after`, null for a new head);
 * `refused` is why the arm bot could not be asked; `stopped` is why the last look did not ask; `thrownOut` says this head or an earlier one was thrown out for failed checks and no other removal followed; `told` is what the item says.
 */
export type QueueWatch = Readonly<{
  head: string;
  thrownOut?: boolean;
  removedAt?: number;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the board's own state file, written as JSON: `failed` is null when the removal's jobs could not be read (src/ticket-mode/followed-pulls/queue-requeue.ts:61), and absent on a record of a head with no removal read yet (src/ticket-mode/followed-pulls/queue-removal.ts:23)
  failed?: string | null;
  readRetryAt?: number;
  asked?: Readonly<{ at: number; after: number | null }>;
  refused?: Readonly<{ words: string; retryAt: number }>;
  stopped?: string;
  told?: Told;
}>;

/** A look's reads with what the board knows besides: whether the code host can ask the arm bot, and the caller's clock. */
export type QueueLook = Readonly<{ read: FollowedRead; canAsk: boolean; now: number }>;

/** The ask the board owes, naming the removal it answers: `after` is null for a new head. */
export type AskedAfter = Readonly<{ after: number | null }>;
