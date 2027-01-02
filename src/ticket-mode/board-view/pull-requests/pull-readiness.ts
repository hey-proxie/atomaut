// @ts-check
import { pullLabel } from "../pull-label.ts";
import { shortHead } from "../pull-reviews/pull-review-state.ts";
import { openPulls, type PullHead, type ViewEntry } from "../view-types-and-filters.ts";
import type { NotMergingPull } from "./pull-readiness.types.ts";

/** What a pull request's red check that is not the run's is marked with on the card, beside the note that names where it is red and who owns it (`checkNote`). */
const NOT_THIS_RUNS = "not this run's";

/** The clause that says a head has not been read for readiness: the watch has not run since the run ended, or the code host does not say. */
const NOT_READ = "not read yet";

/**
 * Whether a head's readiness was read: its review, its red checks and its running checks are all there.
 * @param head the head as the watch recorded it, or none
 */
const isRead = (head: PullHead | undefined): head is PullHead & Required<Pick<PullHead, "review" | "red" | "pending">> =>
  head?.review !== undefined && head.red !== undefined && head.pending !== undefined;

/**
 * Whether one open pull request of the run is ready to merge: read at its current head, approved there, and with no required check red or running. A pull request the watch has not read, or whose host does not say, is not proven ready. PURE.
 * A reviewed outcome says only that the worker's feedback round ended, and nothing of GitHub: readiness is read from what each watch recorded (`pullHeads`), never from GitHub.
 * @param entry the run's view entry
 * @param url the address of the pull request
 */
export const isPullReadyToMerge = (entry: ViewEntry, url: string): boolean => clausesOf(entry, url).length === 0;

/**
 * What one open pull request waits on, one clause each: its review, its red checks, its running checks, or that none of that was read yet. Empty when it is ready. PURE.
 * @param entry the run's view entry
 * @param url the address of the pull request
 */
function clausesOf(entry: ViewEntry, url: string): string[] {
  const head = entry.pullHeads?.[url];
  if (!isRead(head)) return [NOT_READ];
  const at = shortHead(head.head);
  const notOurs = notOursOf(entry, url, head);
  const named = (name: string): string => (notOurs.includes(name) ? `${name} (${NOT_THIS_RUNS})` : name);
  return [
    ...(head.review === "approved" ? [] : [entry.rereviewing?.includes(url) === true ? `the reviewer is looking again at ${at}` : withNoReviewer(reviewClause(head, at), entry.noReviewer?.[url])]),
    ...(head.red.length === 0 ? [] : [`checks red: ${head.red.map(named).join(", ")}`]),
    ...(head.pending.length === 0 ? [] : [`checks not passed: ${head.pending.join(", ")}`]),
  ];
}

const notOursOf = (entry: ViewEntry, url: string, head: PullHead): string[] => {
  const record = entry.checkHeads?.[url];
  return record?.step === "not-ours" && record.head === head.head ? Object.keys(record.notOurs ?? {}) : [];
};

/**
 * The clause for a head no review approves and no re-review is under way on (one that is says so instead, HEY-325): changes requested, a review comment the code host named there (`tickets.reviewComments`), which is said and NEVER counted as an approval (the clause stays, so the head is not
 * ready), or no review at all. No "; " in it: that separates the card's clauses. PURE.
 * @param head the pull request's head, read at its current commit
 * @param at the short form of the head's commit
 */
function reviewClause(head: PullHead, at: string): string {
  if (head.review === "changes-requested") return `changes requested at ${at}`;
  return head.commentReview === undefined ? `review: none yet at ${at}` : `review comment by ${head.commentReview.author} at ${at}, awaiting approval`;
}

/** `clause` with why no reviewer has started (`refused`), when the board has said it (HEY-706). No "; " is left in it: that separates the card's clauses. PURE. */
const withNoReviewer = (clause: string, refused: string | undefined): string => (refused === undefined ? clause : `${clause}, ${refused.replaceAll("; ", ", ")}`);

/**
 * Whether every open pull request of the run is ready to merge ({@link isPullReadyToMerge}). A run with no open pull request has none to wait for. PURE.
 * @param entry the run's view entry
 */
export const isReadyToMerge = (entry: ViewEntry): boolean => openPulls(entry).every(({ url }) => isPullReadyToMerge(entry, url));

/**
 * Whether every open pull request of the run waits on its review and nothing else: read at its current head, with no required check red or running there. A pull request the watch has not read is not. What a
 * machine whose people review (`tickets.providers.publish.when: "awaiting-review"`) publishes on, since the post is how a reviewer finds it. PURE.
 * @param entry the run's view entry
 */
export const isWaitingOnlyOnReview = (entry: ViewEntry): boolean => openPulls(entry).every(({ url }) => {
  const head = entry.pullHeads?.[url];
  return isRead(head) && head.red.length === 0 && head.pending.length === 0;
});

/**
 * What a run waits on before it can be merged, or null when it waits on nothing: one clause for each thing, per open pull request, in the order review, red checks, checks not passed. With more than one
 * open pull request each is named by its address (`owner/repo #number: ...`), and they are told apart by " · ". PURE.
 * @param entry the run's view entry
 */
export function mergeWaitLine(entry: ViewEntry): string | null {
  const open = openPulls(entry);
  const waits = open.flatMap(({ url }) => {
    const clauses = clausesOf(entry, url);
    return clauses.length === 0 ? [] : [open.length === 1 ? clauses.join("; ") : `${pullLabel(url)}: ${clauses.join("; ")}`];
  });
  return waits.length === 0 ? null : waits.join(" · ");
}

/**
 * Whether a finished run is one the board speaks of when its pull requests do not merge (A11-291): not a draft awaiting its Approve, whose pull request is not meant to merge yet. PURE.
 * @param entry the run's view entry
 */
export const isSpeakingOfMerge = (entry: ViewEntry): boolean => entry.phase === "finished" && entry.outcome?.kind !== "draft-pr";

/**
 * Whether every open pull request of the run is approved, green and not merging (A11-291): what its status reads "Approved, not merging" for. A run with one pull request that merges nothing and another that still waits for its review is waiting, and says so. PURE.
 * @param entry the run's view entry
 */
export const isNotMerging = (entry: ViewEntry): boolean => isSpeakingOfMerge(entry) && notMergingPulls(entry).length > 0 && notMergingPulls(entry).length === openPulls(entry).length;

/**
 * The open pull requests of the run whose head the watch has recorded as approved, green and not merging (`PullHead.notMerging`), with the head and the reason. PURE.
 * @param entry the run's view entry
 */
export function notMergingPulls(entry: ViewEntry): readonly NotMergingPull[] {
  return openPulls(entry).flatMap(({ url }) => {
    const head = entry.pullHeads?.[url];
    return head?.notMerging === undefined ? [] : { url, head, why: head.notMerging };
  });
}
