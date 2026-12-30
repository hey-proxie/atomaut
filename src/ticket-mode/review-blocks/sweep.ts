// @ts-check
/**
 * The review-blocks source of the board's signals (HEY-275): the blocked reviews no worker is mending. The board starts no other reviewer for a blocked head by itself, so a block that is the environment's, one with no run to ask, or
 * one still there {@link UNMENDED_MS} after its worker was asked, is one `unread-pull` signal (`../board-signals/store.ts`, source `review-blocks`) for the managing session, naming what to mend and how to start the review again.
 *
 * It reads the reviewers' memory, which a restart keeps, and runs nothing. The pool drops a block when its head moves, its review is posted or its reviewer is restarted, and the signal goes with it.
 */
import { loadSignals, setSignals } from "../board-signals/store.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { inPersonsHandsOf } from "../followed-pulls/following.ts";
import { missList } from "../paperwork/list.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { heldBy } from "../pool/standoff/pool-standoff/rereview-record.ts";
import type { Blocked } from "../reviewer-port/reviewer-memory-file.types.ts";
import { splitHeadKey } from "../reviewer-port/reviewer-port.ts";
import { couldNotRun } from "./block.ts";
import type { BlockedAt, BlockedPull, HeldBlock } from "./sweep.types.ts";

const MS_PER_MINUTE = 60_000;
/** How long a worker has to mend its acceptance before the block is an item: an hour from its round, or from the block when no round was asked. */
export const UNMENDED_MS = 60 * MS_PER_MINUTE;

/** The kind of every signal of this source. */
const KIND = "unread-pull";

/** The list last written for each board, as text. */
const WRITTEN = new WeakMap<PoolContext, string>();

/**
 * Write the `review-blocks` signals of `ctx`'s board. The file is written only when the list changed, and once after a start that finds an item an earlier one may have left; a board that never had one never gains the source's key. A write that fails THROWS, which `syncBoardSignals` logs, and
 * the next sweep writes again.
 * @param context the board
 */
export function syncReviewBlocks(context: PoolContext): void {
  const signals = signalsOf(context);
  const list = JSON.stringify(signals);
  if (list === WRITTEN.get(context)) return;
  const { stateDir } = context.settings;
  if (signals.length > 0 || loadSignals(stateDir).some(({ kind }) => kind === KIND)) setSignals(stateDir, "review-blocks", signals);
  WRITTEN.set(context, list);
}

/**
 * The signals of `context`'s blocked reviews that no worker is mending.
 * @param context the pool's context
 */
function signalsOf(context: PoolContext): BoardSignal[] {
  if (context.reviewer === undefined) return [];
  return [...context.reviewerReposts].flatMap(([key, { blocked }]) => {
    const { url, head } = splitHeadKey(key);
    if (blocked === undefined || context.settledPulls.has(url)) return [];
    const ticket = heldBy(context, url)?.ticket.key ?? null;
    if (isToldByFollowing(context, url, { blocked, ticket })) return [];
    const why = unmendedWords(blocked, { ticket, now: context.now() });
    return why === null ? [] : [signalOf({ url, head, ticket, started: context.reviewerStarted.has(key) }, blocked, why)];
  });
}

/**
 * Whether the block is a paperwork hold of a followed pull request, which its look tells once it is old (HEY-393). A follow record that cannot be read hides nothing.
 * @param context the board
 * @param url the pull request's address
 * @param review the block, and the ticket whose run holds the pull request
 * @param review.blocked the blocked review
 * @param review.ticket the ticket's key, or null
 */
const isToldByFollowing = (context: PoolContext, url: string, { blocked, ticket }: HeldBlock): boolean =>
  blocked.misses !== undefined && ticket === null && inPersonsHandsOf(context, url) === true;

/** Why the `blocked` review of a pull request held by the run of `ticket` (null for none) is the session's at `now`, or null while the worker is to mend it. PURE. */
function unmendedWords(blocked: Blocked, { ticket, now }: BlockedAt): string | null {
  const { fault, at, asked, misses } = blocked;
  if (fault === "environment") return "the checkout, its sandbox or the host is at fault";
  const subject = misses === undefined ? "acceptance" : "paperwork";
  if (ticket === null) return `its ${subject} is at fault, and no run holds the pull request`;
  if (now - (asked ?? at) < UNMENDED_MS) return null;
  const minutes = UNMENDED_MS / MS_PER_MINUTE;
  return asked === undefined ? `its ${subject} is at fault, and no worker could be asked in ${minutes} min` : `its ${subject} is at fault, and the commit is the same ${minutes} min after the worker was asked`;
}

/** The signal for the `blocked` review of `pull`, which is the session's for `why`. PURE. */
function signalOf(pull: BlockedPull, blocked: Blocked, why: string): BoardSignal {
  const { url, head, ticket, started } = pull;
  return {
    kind: KIND, key: ticket, target: url, since: blocked.at,
    reason: `${pullLabel(url)} is not reviewed at ${head.slice(0, 8)}: ${blocked.misses === undefined ? couldNotRun(blocked) : `its paperwork is incomplete.\n${missList(url, blocked.misses)}`} (${why})`,
    act: blocked.misses === undefined ? `mend what the reason names, then call review(pull: "${url}", restart: true, confirm: true); a new commit starts a review by itself`
      : `add what the reason lists to ${url}; ${started ? `then call review(pull: "${url}", restart: true, confirm: true) if no review follows` : "the review starts by itself after the edit"}`,
  };
}
