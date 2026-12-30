/**
 * The prompt an idle run gets once every pull request it opened has merged or closed, with one merged, which ends its wait (HEY-530).
 */
import { atRefusalLevel } from "../../../herdr-agents/prompt-refusals.ts";
import { pullLabel } from "../../board-view/pull-label.ts";
import { openPulls } from "../../board-view/view-types-and-filters.ts";
import { offerToAgentAsync } from "../../pool-resume/pool-resume.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { recordFed } from "../../queue/waits/queue-wait-pulls.ts";
import { MERGED_SIG, mergedEnding, mergedPrompt } from "../../wait-on/merged-pull.ts";
import type { PoolContext } from "../pool-context.types.ts";
import { isSameRun, log, runMembers, runPlace, updateEach } from "../pool-state.ts";
import type { Troubles } from "./pool-wait-pulls.types.ts";

/**
 * Tell the worker once that its pull requests have merged. A run whose declared wait is that merge is woken by the wait itself. A refused prompt is offered again at the next read.
 * @param context the pool's context
 * @param entry the running run
 * @param reads what was read of the run's pull requests
 * @returns whether the worker was prompted
 */
export async function didTellMerged(context: PoolContext, entry: Entry, reads: Troubles["reads"]): Promise<boolean> {
  const untold = untoldMerged(entry, reads);
  const isTold = untold.length > 0 && await didSendMerged(context, entry, untold);
  if (isTold && isSameRun(context, entry)) recordTold(context, entry, untold);
  return isTold;
}

/** Sends the prompt for the merged pull requests at `urls` to the worker of `entry`, and says in the log of `context` whether herdr took it. */
async function didSendMerged(context: PoolContext, entry: Entry, urls: readonly string[]): Promise<boolean> {
  const refusal = await offerToAgentAsync(context, runPlace(context, entry), mergedPrompt(urls));
  const who = entry.batch ?? entry.ticket.key;
  const named = urls.map(pullLabel).join(", ");
  log(refusal === null ? `${who} was told that ${named} merged` : atRefusalLevel(`${who} could not be told that ${named} merged: ${refusal}`, refusal));
  return refusal === null;
}

/** Records on `context` that the worker of `entry` was told of the merge of each pull request at `urls`. */
function recordTold(context: PoolContext, entry: Entry, urls: readonly string[]): void {
  const at = context.now();
  const told = Object.fromEntries(urls.map((url) => [url, { sig: MERGED_SIG, since: at, told: at }]));
  const fed = context.store.get().entries.find((each) => each.ticket.key === entry.ticket.key)?.working?.fed;
  updateEach(context, runMembers(context, entry), (queue, key) => recordFed(queue, key, { ...fed, ...told }));
}

/**
 * The merged pull requests of the run `entry` its worker is still to be told of: none while one it opened is open as `reads` has it, or when it declared a wait for one of them to merge. PURE.
 */
function untoldMerged(entry: Entry, reads: Troubles["reads"]): string[] {
  const opened = openPulls({ opened: entry.opened }).map(({ url }) => url);
  const merged = mergedEnding(opened, (url) => reads.get(url)?.state ?? entry.pullStates?.[url]);
  const isAwaited = (entry.working?.waits ?? []).some((wait) => wait.kind === "pullRequest" && wait.until === "merged" && merged.includes(wait.url));
  return isAwaited ? [] : merged.filter((url) => entry.working?.fed?.[url]?.sig !== MERGED_SIG);
}
