/**
 * What a review says against a pull request, and what the board tells a person when it could not keep it out of the merge queue (HEY-371): a removal the code host refused, and a merge that happened all the same.
 *
 * @module
 */
import { attemptAsync } from "../../lib/attempt.ts";
import type { ReviewState } from "../../plugins/contracts/code-host/review.types.ts";
import { loadSignals, setSignals } from "../board-signals/store.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { readAnswered, readMissed } from "../repeated-reads/board-reads.ts";
import { reviewerGate } from "../reviewer-port/gate-modules.ts";
import { accountNameOf, earlierBlock, isReviewerAuthor } from "../reviewer-port/reviewer-port.ts";
import { reviewHoldLine } from "./decide.ts";
import type { ReviewHold } from "./decide.types.ts";
import { noteOf } from "./person.ts";
import type { MergedSignalArguments, RefusedSignalArguments, Review } from "./review-told.types.ts";
import { recordedHolds } from "./store.ts";

const KIND = "review-hold-failed";

/** How long a merge with changes requested stays listed: nothing later clears it. */
const MERGED_LISTED_MS = 24 * 60 * 60_000;

const MERGED_ACT = "read the review: the change it refused is on the base branch, so revert it or fix it forward";
const REFUSED_ACT = "take it out of the merge queue by hand (disarm) before it merges; the board asks again on every pass";

const VERDICT_STATES: ReadonlySet<string> = new Set(["APPROVED", "CHANGES_REQUESTED", "DISMISSED"]);

/** The pull requests a review holds, by the record in `stateDirectory`. */
export const reviewHeldPulls = (stateDirectory: string): string[] => Object.entries(recordedHolds(stateDirectory) ?? {}).flatMap(([url, hold]) => (hold.review === undefined ? [] : [url]));

/**
 * Tell a person when the pull request at `url`, which the code host of `context` says has merged, was sent back at the head it merged at. False when that could not be read.
 * @param context the board's pool context
 * @param url the pull request's address
 */
export async function didTellIfMergedSentBack(context: PoolContext, url: string): Promise<boolean> {
  const read = await attemptAsync(async () => ({ state: await context.codeHost.readReviewState(url), merge: await context.codeHost.readPullMerge?.(url) }));
  if (!read.ok || read.value.state === null || read.value.merge === null) {
    readMissed(context, { key: `merged-review ${url}`, service: "github", words: `${url}: it has merged, and its review or its merge commit could not be read, so it is asked again`, undone: "merged pull requests are not checked for a review that stood against them" });
    return false;
  }
  readAnswered(context, `merged-review ${url}`);
  const { state, merge } = read.value;
  const block = sentBackBy(context, url, state);
  if (block !== null) writeReviewHoldSignals(context, mergedSignal({ url, block, commit: merge?.mergeCommit ?? "a commit the code host does not name", now: context.now() }));
  return true;
}

/** The item for the pull request at `url`, merged as `commit` at `now` though `block` stood against it. PURE. */
function mergedSignal({ url, block, commit, now }: MergedSignalArguments): BoardSignal {
  const reason = `${pullLabel(url)} merged at ${commit} though ${block.by} asked for changes at ${block.head.slice(0, 7)}: it was not taken out of the merge queue in time`;
  return { kind: KIND, key: null, target: url, since: now, reason, act: MERGED_ACT };
}

/** The block that stands against the pull request at `url`, read as `state` on the board of `context`, or null: a trusted account's newest verdict at the head asks for changes, or the reviewer's block is at an earlier commit and the verdict door refused a second verdict over it, which it does only for an equal patch. */
export function sentBackBy(context: PoolContext, url: string, state: ReviewState): ReviewHold | null {
  const block = trustedVerdictsAt(state, state.head).find((review) => review.state === "CHANGES_REQUESTED");
  if (block !== undefined) return { head: state.head, by: block.author };
  const refusedOver = context.reviewerMemory.looks.get(`${url}@${state.head}`)?.refusedOver;
  const earlier = earlierBlock(state.reviews, state.head);
  return earlier === null || earlier.commit !== refusedOver ? null : { head: earlier.commit, by: earlier.author };
}

/** The newest verdict of each trusted account on `head` among `reviews`: the reviewer's, and those the host declares by name. Anyone can review a public repository, so no other account counts. */
export function trustedVerdictsAt({ reviews }: ReviewState, head: string): Review[] {
  const declared = declaredLogins();
  const isTrusted = (author: string): boolean => isReviewerAuthor(author) || declared.has(accountNameOf(author));
  const onHead = reviews.filter((review) => review.commit === head && VERDICT_STATES.has(review.state) && isTrusted(review.author));
  return new Map(onHead.toSorted((a, b) => a.at - b.at).map((review) => [accountNameOf(review.author), review])).values().toArray();
}

/** The logins the host declares by exact name, or none when the gate does not load: then only the reviewer counts. */
function declaredLogins(): ReadonlySet<string> {
  try {
    return new Set([...reviewerGate().trust.declaredIdentities().exact].map(accountNameOf));
  } catch (error) {
    log(`the people the host declares could not be read, so only the reviewer's reviews hold a pull request: ${messageOf(error)}`);
    return new Set();
  }
}

/** Bring `needs_attention`'s items of the board of `context` up to date: one for each removal the code host refuses now, and each merge told (`merged` is a new one) in the last day. The file is written only when they changed. */
export function writeReviewHoldSignals(context: PoolContext, merged?: BoardSignal): void {
  const { stateDir: stateDirectory } = context.settings;
  if (recordedHolds(stateDirectory) === null) return;
  const last = loadSignals(stateDirectory).filter(({ kind }) => kind === KIND);
  const signals = [...mergedSignals(last, merged, context.now()), ...refusedSignals(context, last)];
  if (JSON.stringify(signals) === JSON.stringify(last)) return;
  if (merged !== undefined) log(merged.reason);
  setSignals(stateDirectory, "review-holds", signals);
}

/** The merges to list at `now`: those in `last` that are under a day old, and `merged` when its pull request is not among them. PURE. */
function mergedSignals(last: readonly BoardSignal[], merged: BoardSignal | undefined, now: number): BoardSignal[] {
  const kept = last.filter((signal) => signal.act === MERGED_ACT && now - (signal.since ?? 0) < MERGED_LISTED_MS);
  return merged === undefined || kept.some(({ target }) => target === merged.target) ? kept : [...kept, merged];
}

/** An item for each pull request a review holds on the board of `context` that the code host would not take out, dated from when it was first listed in `last`. */
function refusedSignals(context: PoolContext, last: readonly BoardSignal[]): BoardSignal[] {
  const signals: BoardSignal[] = [];
  const held = Object.entries(recordedHolds(context.settings.stateDir) ?? {});
  for (const [url, hold] of held) {
    if (hold.review !== undefined && hold.why !== undefined) signals.push(refusedSignal({ context, last, url, hold, review: hold.review }));
  }
  return signals;
}

/**
 * The item for the pull request, which a review holds and the code host would not take out, dated from when it was first listed in `last`.
 * @param refused the board, the items listed before, the pull request, its hold and the review that holds it
 */
function refusedSignal(refused: RefusedSignalArguments): BoardSignal {
  const { context, last, url, hold, review } = refused;
  const since = last.find(({ act, target }) => act === REFUSED_ACT && target === url)?.since ?? context.now();
  return { kind: KIND, key: null, target: url, since, reason: `${pullLabel(url)}: ${noteOf(hold, reviewHoldLine(review))}`, act: REFUSED_ACT };
}
