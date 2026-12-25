// @ts-check
/**
 * The unreviewed-greens source of the board's signals (HEY-329). On 2026-12-23 a11ign/a11ign#5807 had 128 checks, the board read the first 100, no `gate` among them, started no reviewer and listed nothing. The snapshot now reads every page;
 * this lists what still gets no reviewer, whatever the cause: an open pull request of a finished run whose required checks are green, or whose check list cannot be read whole (green or not cannot be told), with no review posted at its head
 * and no reviewer carried or started for it, {@link UNREVIEWED_MS} after the newest check read completed. That is one `unread-pull` signal (`../board-signals/store.ts`, source `unreviewed-greens`) with the reason.
 *
 * THE CLOCK IS GITHUB'S, so a restart of the board does not reset it. Only where no check says when it completed is it counted from the first sweep that saw the head, in memory. A state that could not be read keeps the last signal.
 */
import type { ReviewState } from "../../plugins/contracts/code-host.types.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { loadSignals, setSignals } from "../board-signals/store.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import { reviewLabel } from "../pool-reviewers/pool-reviewers.ts";
import { reviewedRepositories } from "../ticketless-pulls/sweep.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { isReviewPostedAt } from "../reviewer-port/reviewer-port.ts";
import type { WatchedRepositories } from "../ticketless-pulls/sweep.types.ts";

const MS_PER_MINUTE = 60_000;
/** How long a green head may have no reviewer before it is an item: 30 minutes. */
export const UNREVIEWED_MS = 30 * MS_PER_MINUTE;

const KIND = "unread-pull";
const SHORT_HEAD = 8;

/** The words every signal of this source holds, so the sweep can tell its own from the other sources' of the same kind. */
const LEAD = " has had no reviewer at ";

/** When each head (`url@head`) with no completion time was first seen, per board. */
const SEEN = new WeakMap<PoolContext, Map<string, number>>();

/** One open pull request of a finished run: its address and the run's ticket. */
type Held = Readonly<{ url: string; key: string }>;

/** A pull request read: what is held of it, its review state and the time now. */
type Looked = Held & Readonly<{ state: ReviewState; now: number }>;

/**
 * Write the `unreviewed-greens` signals of `ctx`'s board, for the open pull requests its finished runs have in the repositories the reviewer watches (`repositoriesOf`, where a test names them). A board with no reviewer writes none and clears
 * the old ones. THROWS where the reviewer's gate does not load, which `syncBoardSignals` logs.
 */
export async function syncUnreviewedGreens(ctx: PoolContext, repositoriesOf: WatchedRepositories = reviewedRepositories): Promise<void> {
  const { stateDir } = ctx.settings;
  const last = loadSignals(stateDir).filter(({ kind, reason }) => kind === KIND && reason.includes(LEAD));
  if (ctx.reviewer === undefined) {
    if (last.length > 0) setSignals(stateDir, "unreviewed-greens", []);
    return;
  }
  const signals: BoardSignal[] = [];
  for (const held of await heldPulls(ctx, repositoriesOf)) signals.push(...(await signalsOf(ctx, held, last)));
  if (signals.length > 0 || last.length > 0) setSignals(stateDir, "unreviewed-greens", signals);
}

/** The open pull requests of `ctx`'s finished runs that are in a repository `repositoriesOf` names. */
async function heldPulls(ctx: PoolContext, repositoriesOf: WatchedRepositories): Promise<Held[]> {
  const watched = (await repositoriesOf(ctx)).map((repository) => `https://github.com/${repository}/pull/`.toLowerCase());
  return ctx.store.get().entries.filter((entry) => entry.phase === "finished")
    .flatMap((entry) => openPulls(entry).map(({ url }) => ({ url, key: entry.ticket.key })))
    .filter(({ url }) => watched.some((start) => url.toLowerCase().startsWith(start)));
}

/** The signal the pull request `held` comes to on `ctx`'s board, as a list of one or none: the one in `last` for it when its state could not be read. */
async function signalsOf(ctx: PoolContext, held: Held, last: readonly BoardSignal[]): Promise<BoardSignal[]> {
  const state = await ctx.codeHost.readReviewState(held.url);
  if (state === null) return last.filter(({ target }) => target === held.url);
  const signal = signalOf(ctx, { ...held, state, now: ctx.now() });
  return signal === null ? [] : [signal];
}

/** The signal for the pull request `looked` on `ctx`'s board, or null when it owes no reviewer or has not waited {@link UNREVIEWED_MS}. */
function signalOf(ctx: PoolContext, looked: Looked): BoardSignal | null {
  if (!owesReviewer(ctx, looked)) return null;
  const since = newestCompletion(looked.state) ?? firstSeen(ctx, `${looked.url}@${looked.state.head}`, looked.now);
  return looked.now - since < UNREVIEWED_MS ? null : unreviewedSignal(ctx, looked, since);
}

/** The signal for the pull request at `url` of ticket `key`, read as `state`, which has had no reviewer from `since` to `now` (ms), in the words `ctx`'s board has for why. */
function unreviewedSignal(ctx: PoolContext, { url, key, state, now }: Looked, since: number): BoardSignal {
  const cut = typeof state.view.checksCut === "string" ? state.view.checksCut : null;
  const minutes = Math.floor((now - since) / MS_PER_MINUTE);
  const stays = cut === null ? "" : "; nothing starts by itself until the list can be read whole";
  return {
    kind: KIND, key, target: url, since,
    reason: `${pullLabel(url)}${LEAD}${state.head.slice(0, SHORT_HEAD)} for ${minutes} min: ${cut ?? notStartedWords(ctx, url, state.head)}`,
    act: `call review(pull: "${url}", confirm: true), which reads the checks afresh${stays}`,
  };
}

/** Whether the head of the pull request at `url`, read as `state`, is one a reviewer of `ctx`'s board should be on and is not: open, the org's own, no draft, green or unreadable in full, with no review posted and none carried or started. */
function owesReviewer(ctx: PoolContext, { url, state }: Looked): boolean {
  const key = `${url}@${state.head}`;
  if (state.view.state !== "OPEN" || state.trust !== "inside" || state.view.isDraft === true) return false;
  if (!state.settled && state.view.checksCut === undefined) return false;
  return !isReviewPostedAt(state.reviews, state.head) && !ctx.reviewerStarted.has(key) && !ctx.reviewerMemory.carried.has(key);
}

/** Why no reviewer started for `head` of the pull request at `url`, as far as `ctx`'s board recorded it. */
function notStartedWords(ctx: PoolContext, url: string, head: string): string {
  const key = `${url}@${head}`;
  const refusal = refusalOf(ctx, url, head);
  if (refusal !== null) return `the reviewer's start was refused: ${refusal}`;
  if (ctx.refusedHeads.has(key)) return "the reviewer's start was refused";
  if (ctx.fit.owed.has(key) || ctx.fit.waits.has(reviewLabel(url))) return "the reviewer waits for room on the host";
  return "no reviewer started, and the board recorded no reason";
}

/** The words `ctx`'s board recorded when a start for `head` of `url` was refused, or null. */
function refusalOf(ctx: PoolContext, url: string, head: string): string | null {
  const read = ctx.pullReads.get(url);
  const said = read?.head === head ? (read.refusal ?? read.unclaimed?.reason) : undefined;
  return said ?? ctx.reviewerMemory.refusals.get(`${url}@${head}`)?.reason ?? null;
}

/** When the newest check of `state` completed (ms), or null when none says. PURE. */
function newestCompletion(state: ReviewState): number | null {
  const events: readonly { event?: unknown; at?: unknown }[] = Array.isArray(state.view.checkEvents) ? state.view.checkEvents : [];
  const times = events.flatMap(({ event, at }) => (event === "completed" && typeof at === "number" ? [at] : []));
  return times.length === 0 ? null : Math.max(...times);
}

/** When `ctx`'s board first saw the head `key`, which is `now` for one not seen before. */
function firstSeen(ctx: PoolContext, key: string, now: number): number {
  const seen = SEEN.get(ctx) ?? new Map<string, number>();
  SEEN.set(ctx, seen);
  const first = seen.get(key) ?? now;
  seen.set(key, first);
  return first;
}
