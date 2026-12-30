// @ts-check
/**
 * The worker told, with one prompt, of the troubles it has not been told of, and what the board records of each.
 */

import { atRefusalLevel } from "../../../../herdr-agents/prompt-refusals.ts";
import { pullLabel } from "../../../board-view/pull-label.ts";
import { offerToAgentAsync } from "../../../pool-resume/pool-resume.ts";
import type { Entry } from "../../../queue/queue-entries-and-outcomes.ts";
import { recordFed } from "../../../queue/waits/queue-wait-pulls.ts";
import type { FedTrouble } from "../../../wait-on/index.types.ts";
import { MERGED_SIG } from "../../../wait-on/merged-pull.ts";
import { troublePrompt } from "../../../wait-on/wait-pulls.ts";
import type { PullTrouble } from "../../../wait-on/wait-pulls.types.ts";
import type { PoolContext } from "../../pool-context.types.ts";
import { log, runMembers, runPlace, updateEach } from "../../pool-state.ts";
import type { Troubles } from "../pool-wait-pulls.types.ts";
import type { FedJudgement, WorkerTellOutcome } from "./tell-worker.types.ts";

/**
 * Whether `fed` already says the worker was told of `trouble`: the same head and the same kinds, and the prompt was delivered.
 * @param fed what the board recorded for the pull request before, if anything
 * @param trouble the trouble found now
 */
const wasTold = (fed: FedTrouble | undefined, trouble: PullTrouble): boolean => fed?.sig === trouble.sig && fed.told !== undefined;

/**
 * Tell the worker of the troubles not yet told, and record what was done: the record the run's `working` note holds afterwards.
 * @param context the pool's context
 * @param entry the running run
 * @param troubles the read of the run's pull requests
 */
export async function tellWorkerAndRecord(context: PoolContext, entry: Entry, troubles: Troubles): Promise<WorkerTellOutcome> {
  const { now } = context;
  const before = entry.working?.fed ?? {};
  const fresh = [...troubles.found].filter(([url, trouble]) => !wasTold(before[url], trouble));
  const refusal = await tellWorker(context, entry, fresh);
  const fed = fedAfter(troubles, { before, now: now(), delivery: { told: fresh.length > 0 && refusal === null, refusal } });
  if (JSON.stringify(fed) !== JSON.stringify(before)) updateEach(context, runMembers(context, entry), (queue, key) => recordFed(queue, key, fed));
  return { fed, prompted: fresh.length > 0 && refusal === null };
}

/**
 * Tell the worker, with one prompt, of the pull requests in `fresh`, and say so in the log. Returns herdr's refusal, or null when it took the prompt or there was nothing to tell.
 * @param context the pool's context
 * @param entry the run whose worker is told
 * @param fresh each pull request to tell of, with its trouble
 */
async function tellWorker(context: PoolContext, entry: Entry, fresh: readonly (readonly [string, PullTrouble])[]): Promise<string | null> {
  if (fresh.length === 0) return null;
  const who = entry.batch ?? entry.ticket.key;
  const named = fresh.map(([url]) => pullLabel(url)).join(", ");
  const refusal = await offerToAgentAsync(context, runPlace(context, entry), troublePrompt(fresh.map(([, trouble]) => trouble.line)));
  log(refusal === null ? `${who} was told of ${named}` : atRefusalLevel(`${who} could not be told of ${named}: ${refusal}`, refusal));
  return refusal;
}

/**
 * What the board recorded for each trouble after this pass, and every record of a merge the worker was told of, which has no trouble: the time it first saw the same trouble kept, the delivery of its prompt kept or made now, and a refusal said. A pull request that could not be read keeps the record it had, so a
 * read that failed neither tells the worker again nor starts the hour over.
 * @param troubles the read of the run's pull requests
 * @param troubles.found the trouble found for each pull request
 * @param troubles.unread the pull requests the host could not be asked about
 * @param options what the pass knows
 * @param options.before what the board recorded for each pull request before this pass
 * @param options.now the time now, in milliseconds
 * @param options.delivery whether the prompt was delivered in this pass (`told`), and herdr's refusal of it if not (`refusal`, or null)
 */
function fedAfter(
  { found, unread }: Pick<Troubles, "found" | "unread">,
  { before, now, delivery }: FedJudgement,
): Record<string, FedTrouble> {
  const kept = Object.entries(before).filter(([url, record]) => unread.has(url) || record.sig === MERGED_SIG);
  return Object.fromEntries([...kept, ...[...found].map(([url, trouble]) => {
    const earlier = before[url]?.sig === trouble.sig ? before[url] : undefined;
    const told = wasTold(earlier, trouble) ? earlier?.told : (delivery.told ? now : undefined);
    const refusal = told === undefined ? delivery.refusal ?? earlier?.refusal : undefined;
    return [url, { sig: trouble.sig, since: earlier?.since ?? now, ...(told !== undefined && { told }), ...(!(refusal === null || refusal === undefined) && { refusal }) }] as const;
  })]);
}
