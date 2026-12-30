// @ts-check
/**
 * The review-checkouts source of the board's signals (HEY-262). On 2026-12-22 a11ign/control#207 had no `refs/pull/207/head`, every start of its reviewer ended at the checkout, and the one line that said so was logged once: nothing was
 * listed, and a person found it by looking. The feedback sweep tries a refused start again by itself, so what is left is to say when that does not help: a pull request whose head could not be checked out for {@link CHECKOUT_REFUSED_MS}
 * is one `unread-pull` signal (`../board-signals/store.ts`, source `review-checkouts`) naming it and git's error.
 *
 * A head that is checked out and whose packages could not be installed (HEY-275) is refused as often and as quietly, so it is the same signal, in its own words.
 *
 * It reads what the pool last read of each pull request (`pullReads`) and runs nothing. The clock is per pull request and head and is in memory: a restart starts it again, which delays the item and never loses it.
 */
import { forgetIfLost } from "../../lib/state-files/kept-writes.ts";
import { boardSignalsPath, setSignals } from "../board-signals/store.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { CHECKOUT_REFUSAL_PREFIX } from "../board-view/pull-reviews/pull-review-state.ts";
import type { PullRead } from "../board-view/pull-reviews/pull-review-state.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { heldBy } from "../pool/standoff/pool-standoff/rereview-record.ts";
import { DEPENDENCIES_REFUSAL_PREFIX } from "../reviewer-gate/review-tree/dependencies-refusal.ts";
import type { RefusalFailure, Refused, SignalAt, Tracked } from "./sweep.types.ts";

const MS_PER_MINUTE = 60_000;
/** How long a checkout may be refused before it is an item: 15 minutes. */
export const CHECKOUT_REFUSED_MS = 15 * MS_PER_MINUTE;

const TRACKED = new WeakMap<PoolContext, Tracked>();

/**
 * Write the `review-checkouts` signals of `ctx`'s board: one for each pull request whose checkout has been refused for {@link CHECKOUT_REFUSED_MS} or more. The file is written only when the list changed, and once after a start, so an item
 * left by an earlier start is cleared. An item's reason counts its minutes, so a list that stands changes at each sweep. A write that fails THROWS, which `syncBoardSignals` logs, and the next sweep writes again.
 * @param context the board
 */
export function syncReviewCheckouts(context: PoolContext): void {
  const now = context.now();
  const before = TRACKED.get(context);
  const refused = refusedAfter(before?.refused ?? new Map<string, Refused>(), context.pullReads, now);
  TRACKED.set(context, { refused, written: before?.written });
  const signals = [...refused].filter(([, { since }]) => now - since >= CHECKOUT_REFUSED_MS)
    .map(([url, stands]) => signalOf(url, stands, { now, key: heldBy(context, url)?.ticket.key ?? null }));
  const list = JSON.stringify(signals);
  if (list === before?.written) return;
  setSignals(context.settings.stateDir, "review-checkouts", signals);
  noteWritten(context, { refused, written: list });
}

/** Hold `tracked` for the board `context` until the write of its list proves lost: then no list is held as written, and the refusals are kept as they are by then. */
function noteWritten(context: PoolContext, tracked: Tracked): void {
  TRACKED.set(context, tracked);
  forgetIfLost(boardSignalsPath(context.settings.stateDir), () => { TRACKED.set(context, { refused: TRACKED.get(context)?.refused ?? tracked.refused, written: undefined }); });
}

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
  if (read.refusal !== null && isCheckoutRefusal(read.refusal)) return { head: read.head, since: standing?.since ?? now, refusal: read.refusal };
  return read.refusal === null && !read.reviewing && read.verdict === null ? standing : null;
}

/** Whether a start was refused, in the words `refusal`, for its checkout: the head could not be checked out, or its packages could not be given. PURE. */
const isCheckoutRefusal = (refusal: string): boolean => refusal.startsWith(CHECKOUT_REFUSAL_PREFIX) || isDependenciesRefusal(refusal);

const isDependenciesRefusal = (refusal: string): boolean => refusal.startsWith(DEPENDENCIES_REFUSAL_PREFIX);

/** The signal for the pull request at `url`, held by the run of ticket `key` (null for none), at `now`: refused since `since`, in the words of `refusal`. PURE. */
function signalOf(url: string, { since, refusal }: Refused, { now, key }: SignalAt): BoardSignal {
  const { what, look } = failureOf(refusal);
  return {
    kind: "unread-pull", key, target: url, since,
    reason: `${pullLabel(url)} is not reviewed: ${what} for ${Math.floor((now - since) / MS_PER_MINUTE)} min: ${refusal}`,
    act: `no board action: the board tries the checkout again on each sweep that finds the head ready for review; ${look}`,
  };
}

/** What failed, and where to see why, for a start refused in the words `refusal`. PURE. */
function failureOf(refusal: string): RefusalFailure {
  return isDependenciesRefusal(refusal)
    ? { what: "its checkout's packages could not be installed", look: "run the install the reason names in that checkout to see why it fails" }
    : { what: "its head could not be checked out", look: "fetch the pull request's head in the host's clone to see why it fails" };
}
