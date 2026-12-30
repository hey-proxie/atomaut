// @ts-check
/**
 * What the merged pull requests of a queued run's blockers found, saved under the run's folder for its planner (A11-167).
 */

import { attemptAsync } from "../../../lib/attempt.ts";
import type { MergedFindings } from "../../../plugins/contracts/code-host/pull-reads.types.ts";
import type { Finding } from "../../brief-text/brief-ticket-text.types.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log, messageOf, update } from "../../pool/pool-state.ts";
import type { PassReader } from "../../pool-tracker/merged-description.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { recordFindingsUnread, recordLearned } from "../../queue/ticket-reads/queue-ticket-text.ts";
import type { Learned } from "../../queue/ticket-reads/queue-ticket-text.types.ts";
import { saveFindings } from "../findings-file.ts";
import type { FindingRequest, FoundFinding, MergedBlockerPull } from "./blocker-findings.types.ts";

/**
 * What a queued run's planner is given of its blockers' merged pull requests, as the brief names it. PURE.
 * @param entry the queued run
 */
export const findingsOf = (entry: Pick<Entry, "learned">): Finding[] =>
  Object.entries(entry.learned ?? {}).map(([url, { key, number, title, file }]): Finding => ({ key, number, url, title, file }));

/**
 * The pull requests the run has learned from that its stamped plan does not name: a plan written before the merge cannot say how each finding applies. PURE.
 * @param entry the queued run
 */
export const unnamedFindings = (entry: Pick<Entry, "learned" | "plannedAgainst">): string[] => {
  const { plannedAgainst } = entry;
  return plannedAgainst === undefined ? [] : Object.keys(entry.learned ?? {}).filter((url) => !plannedAgainst.named.includes(url));
};

/**
 * Record the findings of the merged pull requests of a queued work run's blockers that it has not learned from yet.
 * @param context the pool's context
 * @param entry the queued run
 * @param read the reader of merged pull requests for this pass
 */
export async function learnFindings(context: PoolContext, entry: Entry, read: PassReader<MergedFindings>): Promise<void> {
  for (const pull of unlearned(entry)) await learnFinding({ context, entry, pull, read });
}

/**
 * Record what one merged pull request of a blocker found. A read or a save that fails is said, and one that gives nothing is not: either holds the run, and is asked again on the next refresh.
 * @param where the run and the merged pull request
 * @param where.context the pool's context
 * @param where.entry the queued run
 * @param where.pull the merged pull request the run has not learned from
 * @param where.read the reader of merged pull requests for this pass
 */
async function learnFinding({ context, entry, pull, read }: FindingRequest): Promise<void> {
  const { url, blocker } = pull;
  const key = entry.ticket.key;
  const learning = await attemptAsync(async () => {
    const found = await read(url);
    if (found !== null) keepFinding({ context, key, pull, found });
    return found !== null;
  });
  if (!learning.ok) log(`${key}: what ${blocker}'s pull request found could not be read: ${messageOf(learning.error)}`);
  if (!learning.ok || !learning.value) update(context, (queue) => recordFindingsUnread(queue, key, url));
}

/** Saves `found`, what the merged pull request at `url` of `blocker` found, for the run of the ticket `key`, and records on `context` that the run learned it. */
function keepFinding({ context, key, pull: { url, blocker }, found }: FoundFinding): void {
  const learned: Learned = { key: blocker, number: found.number, title: found.title, file: saveFindings({ ctx: context, key, blocker, url, found }) };
  update(context, (queue) => recordLearned(queue, key, { url, learned }));
  log(`${key}: learns from ${blocker} (#${found.number} merged)`);
}

/**
 * The merged pull requests of a run's blockers that it has not learned from yet, each with its address and its blocker's key. PURE.
 * @param entry the queued run
 */
function unlearned(entry: Entry): MergedBlockerPull[] {
  const merged = (entry.blockers ?? []).flatMap(({ key, pulls }) => Object.entries(pulls).filter(([, state]) => state === "merged").map(([url]) => ({ url, blocker: key })));
  return merged.filter(({ url }) => entry.learned?.[url] === undefined);
}
