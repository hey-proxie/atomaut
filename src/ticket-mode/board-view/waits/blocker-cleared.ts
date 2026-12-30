// @ts-check
/**
 * This file stays in board-view/, because the card words its line from it and the page runs only what that folder holds.
 */
import { pullLabel } from "../pull-label.ts";
import { liftedBlocks } from "../pull-requests/pull-answer.ts";
import { settledByPulls } from "../pull-requests/pull-settled.ts";
import { pullsOf, type ViewEntry } from "../view-types-and-filters.ts";
import type { PullAddress } from "./blocker-cleared.types.ts";

/** A pull request address, as a worker writes it in a reason. */
const PULL_URL = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g;

/** `owner/repo#N` or `repo#N`, after the start of the text or a character that is no part of a name or path: a bare `#N` names no repository, so it is not read. (No lookbehind: the page runs this folder in the browser.) */
const PULL_SHORTHAND = /(?:^|[^\w/.-])(?:([\w.-]+)\/)?([\w.-]+)#(\d+)\b/g;

/**
 * The pull requests a finished `needs-human` run that holds none is about, once they have merged: the ones its reason names that the tracker links to the ticket and the board last read OPEN (`entry.pullStates`), given the
 * states it reads now (`now`). Empty while any of them is still open, and when none has merged. One that stood merged or closed the first time the board read it is context the worker cited, not what it waits on, and is
 * never adopted: a merged pull request quoted in an unrelated question must not release it. Adopted only when they have merged, because a run that holds a pull request is watched, retried and held against as a round
 * (`review`), and a named pull request that is still open must not change what the board does with the run. PURE.
 * @param entry the finished run
 * @param now each pull request's state now, by its address
 */
export function namedBlockers(entry: ViewEntry, now: Readonly<Record<string, string>>): string[] {
  const reason = entry.outcome?.kind === "needs-human" ? entry.outcome.reason : undefined;
  if (reason === undefined || entry.phase !== "finished" || pullsOf(entry).length > 0) return [];
  const open = Object.entries(entry.pullStates ?? {}).filter(([, state]) => state === "open").map(([url]) => url);
  const named = namedPulls(reason, open);
  const isSettled = named.every((url) => now[url] === "merged" || now[url] === "closed");
  return isSettled && named.some((url) => now[url] === "merged") ? named : [];
}

/**
 * The pull requests of `linked` (the ones the tracker links to the ticket) that `reason` names, in the order they are linked: by address, or as `owner/repo#N` or `repo#N`. A pull request the tracker does not link to the
 * ticket is nothing the board can read, so it is never named here. PURE.
 * @param reason the run's reason, as written
 * @param linked the pull requests the tracker links to the ticket
 */
export function namedPulls(reason: string, linked: readonly string[]): string[] {
  const addresses = new Set(reason.match(PULL_URL));
  const shorthands = Array.from(reason.matchAll(PULL_SHORTHAND), ([, owner, repository, number]) => ({ owner, repo: repository, number }));
  return linked.filter((url) => {
    const address = addressOf(url);
    return addresses.has(url) || (address !== null && shorthands.some((said) => said.repo === address.repo && said.number === address.number && (said.owner === undefined || said.owner === address.owner)));
  });
}

/**
 * The owner, repository and number of a GitHub pull request address, or null for any other.
 * @param url the pull request's address
 */
function addressOf(url: string): PullAddress | null {
  const found = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)$/.exec(url);
  if (found === null) return null;
  const [, owner, repository, number] = found;
  return { owner, repo: repository, number };
}

/** The tracker states of a ticket that will not be done: its card reads Cancelled, so it does not say a blocker cleared. */
const CANCELLED: ReadonlySet<string> = new Set(["canceled", "duplicate"]);

/** The outcomes of a parked run that the merge of its pull requests lets go: a question (`needs-human`), and a run that stopped without writing an outcome. */
const RELEASED_ON_MERGE: ReadonlySet<string> = new Set(["needs-human", "no-outcome"]);

/**
 * Whether a finished run ended `needs-human`, or stopped without an outcome, and every pull request it is about has merged or closed with one merged: nothing is left for a person to answer. PURE.
 * @param entry the run
 */
export const isMergedBlocker = (entry: ViewEntry): boolean =>
  entry.phase === "finished" && RELEASED_ON_MERGE.has(entry.outcome?.kind ?? "") && settledByPulls(entry) === "completed";

/**
 * Whether the board lets a run's parked workspace go: it is parked (and no talk session, a person at its terminal), ended `needs-human` or stopped without an outcome, its pull requests merged, and their
 * bodies are read, so the `Closes` or `Partial:` that decides what the merge means is known before the next step is queued or the ticket completed. PURE.
 * A parked run is skipped by the merge machinery: its next plan step was never queued, and a Closes merge left it parked under the old question. The pool's sweep (pool-blocker-cleared.ts) closes the workspace of a released run, and the merge machinery acts on it as on any finished run.
 * @param entry the run
 */
export const isReleasable = (entry: ViewEntry): boolean =>
  isMergedBlocker(entry) && entry.workspace !== undefined && entry.talk !== true && entry.declared !== undefined;

/**
 * Whether a run asked a question (`needs-human`) that the merge of its pull requests answered. PURE.
 * @param entry the run
 */
const isAnsweredByMerge = (entry: ViewEntry): boolean => entry.outcome?.kind === "needs-human" && isMergedBlocker(entry);

/**
 * The merged pull requests of a run, as a card names them.
 * @param entry the run
 */
const mergedNames = (entry: ViewEntry): string => pullsOf(entry).filter(({ url }) => entry.pullStates?.[url] === "merged").map(({ url }) => pullLabel(url)).join(", ");

/**
 * `the blocker cleared: <the merged pull requests> merged`, the head of a card line for a `needs-human` run whose pull requests merged.
 * @param names the merged pull requests, as the card names them
 */
export const blockerClearedHead = (names: string): string => `the blocker cleared: ${names} merged`;

/**
 * The head of the card line of a run whose `needs-human` blocker merged ({@link blockerClearedHead}), or null for a run that is not one. A run that stopped without an outcome asked nothing, so no blocker of it cleared: its
 * card says what completed it. PURE.
 * @param entry the run
 */
export function blockerClearedLine(entry: ViewEntry): string | null {
  return isAnsweredByMerge(entry) && !CANCELLED.has(entry.trackerState ?? "") ? blockerClearedHead(mergedNames(entry)) : null;
}

/**
 * `the blocker cleared: the requested changes on <the pull requests> were lifted`, the card line of a `needs-human` run whose open pull requests stopped it on changes requested and are lifted and mergeable now, or null. PURE.
 * @param entry the run
 */
export function liftedBlockLine(entry: ViewEntry): string | null {
  const lifted = liftedBlocks(entry);
  return lifted.length === 0 ? null : `the blocker cleared: the requested changes on ${lifted.map(pullLabel).join(", ")} were lifted`;
}
