/**
 * The end of a run's wait by a merge (HEY-530): once every pull request the run opened has merged or closed, with one merged, nothing it can still do to them is left, and its worker is told so.
 */
import { pullLabel } from "../board-view/pull-label.ts";
import type { PullStanding } from "./merged-pull.types.ts";

/** The signature under which the record of what a worker was told keeps a merged pull request. */
export const MERGED_SIG = "merged";

/** The merged ones of the pull requests at `urls` once every one of them has merged or closed, as `standing` says; none while one is open or unknown. PURE. */
export function mergedEnding(urls: readonly string[], standing: PullStanding): string[] {
  const isAllEnded = urls.every((url) => standing(url) === "merged" || standing(url) === "closed");
  return isAllEnded ? urls.filter((url) => standing(url) === "merged") : [];
}

/** The one line sent to an idle worker whose pull requests at `urls` have merged. PURE. */
export const mergedPrompt = (urls: readonly string[]): string => {
  const named = urls.map((url) => `${pullLabel(url)} (${url})`).join(" and ");
  const [has, it, of] = urls.length === 1 ? ["has", "that pull request", "it"] : ["have", "those pull requests", "them"];
  return `${named} ${has} merged, so your wait is over: stop the check you wait for, and write a ready-pr outcome naming ${it}; no change to a description or a file is asked of ${of} now. If this run has work left, such as another pull request to open, do that first. Declare a new wait only for work the merge leaves this run to do.`;
};
