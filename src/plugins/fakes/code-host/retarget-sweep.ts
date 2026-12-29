// @ts-check
/**
 * The fake's stack retarget sweep: a stacked pull request whose base merged is moved to the default branch.
 */

import type { CodeHost } from "../../contracts/code-host.types.ts";
import type { RetargetRequest } from "../../contracts/code-host/pull-writes.types.ts";
import type { FakePull, Pulls } from "../repository/code-host-fake-state.types.ts";
import type { NoteRetargetScope, Retarget, SweepPullArguments } from "./retarget-sweep.types.ts";

export function sweepOf(pulls: Pulls, retargets: Retarget[]): CodeHost["sweepRetargets"] {
  return async (request: RetargetRequest) => {
    const notes: Record<string, string> = {};
    for (const url of request.urls) {
      const note = sweepPull(url, { pulls, retargets, request });
      if (note !== undefined) notes[url] = note;
    }
    return notes;
  };
}

/**
 * The stack retarget sweep of one pull request: a stacked pull request whose base merged is moved to the default branch, and a pull request it cannot read keeps its note.
 * @param url the pull request's address
 * @param scope what the sweep reads and writes
 * @param scope.pulls every pull request the fake holds, by address
 * @param scope.retargets where each retarget is recorded
 * @param scope.request the sweep asked for
 * @returns the note the pull request keeps, or undefined when it keeps none
 */
function sweepPull(url: string, { pulls, retargets, request }: SweepPullArguments): string | undefined {
  const pull = pulls.get(url);
  if (pull === undefined) return request.previous[url];
  if (pull.state === "open" && request.stacked.has(pull.base) && isBaseMerged(pulls, pull)) {
    pull.base = defaultBranchKept(request.defaults, pull.repository);
    noteRetarget({ url, base: pull.base }, { retargets, log: request.log });
  }
  return undefined;
}

/**
 * Whether a merged pull request of the repository was the head of `base`: the base the run stacked on has landed.
 * @param pulls every pull request the fake holds, by address
 * @param pull the pull request whose base is asked about
 */
const isBaseMerged = (pulls: Pulls, pull: FakePull): boolean => pulls.values().some((other) => other.repository === pull.repository && other.head === pull.base && other.state === "merged");

/** The default branch of `repository`, which `defaults` keeps from now on. */
function defaultBranchKept(defaults: RetargetRequest["defaults"], repository: string): string {
  const fallback = defaults.get(repository) ?? "main";
  defaults.set(repository, fallback);
  return fallback;
}

/** Notes the `retarget` in `retargets`, and tells `log` of it. */
function noteRetarget(retarget: Retarget, { retargets, log }: NoteRetargetScope): void {
  retargets.push(retarget);
  log(`retargeted ${retarget.url} to ${retarget.base}`);
}
