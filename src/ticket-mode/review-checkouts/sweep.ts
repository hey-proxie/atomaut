// @ts-check
/**
 * The review-checkouts source of the board's signals (HEY-262). On 2026-12-22 a11ign/control#207 had no `refs/pull/207/head`, every start of its reviewer ended at the checkout, and the one line that said so was logged once: nothing was
 * listed, and a person found it by looking. The feedback sweep tries a refused start again by itself, so what is left is to say when that does not help: a pull request whose head could not be checked out for {@link CHECKOUT_REFUSED_MS}
 * is one `unread-pull` signal (`../board-signals/store.ts`, source `review-checkouts`) naming it and git's error.
 *
 * It reads what the pool last read of each pull request (`pullReads`) and runs nothing. The clock is per pull request and head and is in memory: a restart starts it again, which delays the item and never loses it.
 */
import { pullLabel } from "../board-view/pull-label.ts";
import { CHECKOUT_REFUSAL_PREFIX, type PullRead } from "../board-view/pull-review-state.ts";
import { loadSignals, setSignals, type BoardSignal } from "../board-signals/store.ts";
import type { PoolContext } from "../pool-context.ts";
import { heldBy } from "../pool-standoff.ts";

const MS_PER_MINUTE = 60_000;
/** How long a checkout may be refused before it is an item: 15 minutes. */
export const CHECKOUT_REFUSED_MS = 15 * MS_PER_MINUTE;

/** A checkout refused at `head` since `since` (ms), in the words of the last refusal. */
type Refused = Readonly<{ head: string; since: number; refusal: string }>;

type Tracked = { refused: ReadonlyMap<string, Refused> };

const TRACKED = new WeakMap<PoolContext, Tracked>();

/**
 * Write the `review-checkouts` signals of `ctx`'s board: one for each pull request whose checkout has been refused for {@link CHECKOUT_REFUSED_MS} or more. Nothing is written while nothing is, and was not, listed, so a board with no such
 * pull request keeps no list; an item left by an earlier start is cleared. A read or write that fails THROWS, which `syncBoardSignals` logs, and the next sweep tries again.
 * @param ctx the board
 */
export function syncReviewCheckouts(ctx: PoolContext): void {
  const tracked = TRACKED.get(ctx) ?? { refused: new Map<string, Refused>() };
  TRACKED.set(ctx, tracked);
  const now = ctx.now();
  tracked.refused = refusedAfter(tracked.refused, ctx.pullReads, now);
  const signals = [...tracked.refused].filter(([, { since }]) => now - since >= CHECKOUT_REFUSED_MS)
    .map(([url, refused]) => signalOf(url, refused, { now, key: heldBy(ctx, url)?.ticket.key ?? null }));
  if (signals.length > 0 || holdsItemsOfThisSource(ctx.settings.stateDir)) setSignals(ctx.settings.stateDir, "review-checkouts", signals);
}

/** Whether the board's signals in `stateDir` hold an item of this source: the one `unread-pull` source that names a `target`. */
const holdsItemsOfThisSource = (stateDir: string): boolean => loadSignals(stateDir).some(({ kind, target }) => kind === "unread-pull" && target !== undefined);

/** The refused checkouts after the reads `reads` at `now`, given those `before`; a pull request no longer read is dropped. PURE. */
function refusedAfter(before: ReadonlyMap<string, Refused>, reads: ReadonlyMap<string, PullRead>, now: number): ReadonlyMap<string, Refused> {
  return new Map([...reads].flatMap(([url, read]) => {
    const refused = refusedAt(before.get(url), read, now);
    return refused === null ? [] : [[url, refused] as const];
  }));
}

/**
 * Where the clock of one pull request stands after `read`, given what stood `before`: a checkout refusal starts it, or updates its words at the same head; a read of the same head with no refusal, no live reviewer and no verdict keeps it,
 * since no start was tried (the host had no room, say); anything else ends it. A clock started by this read starts at `now`. PURE.
 */
function refusedAt(before: Refused | undefined, read: PullRead, now: number): Refused | null {
  const standing = before?.head === read.head ? before : null;
  if (read.refusal?.startsWith(CHECKOUT_REFUSAL_PREFIX) === true) return { head: read.head, since: standing?.since ?? now, refusal: read.refusal };
  return read.refusal === null && !read.reviewing && read.verdict === null ? standing : null;
}

/** The signal for the pull request at `url`, held by the run of ticket `key` (null for none), at `now`: refused since `since`, in the words of `refusal`. PURE. */
function signalOf(url: string, { since, refusal }: Refused, { now, key }: Readonly<{ now: number; key: string | null }>): BoardSignal {
  return {
    kind: "unread-pull", key, target: url, since,
    reason: `${pullLabel(url)} is not reviewed: its head could not be checked out for ${Math.floor((now - since) / MS_PER_MINUTE)} min: ${refusal}`,
    act: "no board action: the board tries the checkout again whenever it starts this head's reviewer; fetch the pull request's head in the host's clone to see why it fails",
  };
}
