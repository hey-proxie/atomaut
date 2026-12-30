// @ts-check
/** The run's context made from what was read: its folder, which repository's tree it is in, and what the run's directory and the tree say. */

import { realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve,sep } from "node:path";

import { DEFAULT_KEYWORDS } from "../../../plugins/contracts/tracker-records.ts";
import { ticketDirectory, ticketFolder } from "../../ticket-source/ticket-paths.ts";
import { READY_FILE } from "../../worker-files/worker-files.ts";
import { LOCAL_REVIEW_FILE, LOCAL_REVIEW_RECORD_FILE,readLocalReviews } from "../local-review-record.ts";
import type { TicketContext } from "../pr-open-ticket.types.ts";
import type { ContextInputs, TicketPlaceInputs } from "./run-context.types.ts";

export function contextOf({ key, branch, host, tracker, region, tree, exists, read }: ContextInputs): TicketContext {
  const runDirectory = ticketDirectory(host, key);
  const localReview = exists(join(runDirectory, LOCAL_REVIEW_FILE)) ? { localReview: { record: tree === null ? null : readLocalReviews(join(runDirectory, LOCAL_REVIEW_RECORD_FILE), read)[tree] ?? null } } : {};
  return {
    ...ticketPlaceOf({ key, branch, host, tree, region }),
    readyRun: exists(join(runDirectory, READY_FILE)),
    hasChangesets: tree !== null && exists(join(tree, ".changeset", "config.json")),
    keywords: tracker.keywords ?? DEFAULT_KEYWORDS,
    ...localReview,
    afterMerge: region.afterMerge,
  };
}

function ticketPlaceOf({ key, branch, host, tree, region }: TicketPlaceInputs) {
  return {
    key,
    branch,
    folder: ticketFolder(host, key), runDirectory: ticketDirectory(host, key),
    treeKey: tree === null ? null : treeKeyUnder(ticketFolder(host, key), tree),
    regionText: region.regionText,
    regionFrom: region.regionFrom,
    stepPaths: region.stepPaths,
    prReview: host.prReview,
  };
}

/**
 * The clone name a tree is, when it is a repository's worktree directly under the ticket's folder (`<folder>/<repo>`), or null. The tree is
 * `git rev-parse --show-toplevel`, so a checkout's subfolder is not a tree of its own and reads as null, as does a tree elsewhere.
 * @param folder the ticket's folder, which holds the trees
 * @param tree the tree's path, as git names it
 */
export function treeKeyUnder(folder: string, tree: string): string | null {
  const relativePath = relative(realpathOf(folder), realpathOf(tree));
  const isInsideRoot = relativePath !== "" && relativePath !== ".." && !relativePath.includes(sep) && !isAbsolute(relativePath);
  return isInsideRoot ? relativePath : null;
}

const realpathOf = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
};
