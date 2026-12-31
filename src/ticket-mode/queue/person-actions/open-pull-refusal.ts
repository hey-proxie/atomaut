// @ts-check
import { pullLabel } from "../../board-view/pull-label.ts";
import type { OpenPullRefused } from "./open-pull-refusal.types.ts";

/** Why the run of `key` is not taken off the board while `urls` are open: the run is the board's way to answer them. `doing` is what was asked and `instead` what to do first. The MCP tools and the pool's Dismiss both say it. PURE. */
export function openPullSentence({ key, urls, doing, instead }: OpenPullRefused): string {
  return `${key} has an open pull request (${urls.map(pullLabel).join(", ")}), and ${doing} the run would leave it with nothing to answer it: ${instead}`;
}
