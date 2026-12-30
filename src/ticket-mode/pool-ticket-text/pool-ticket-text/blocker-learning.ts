// @ts-check
/**
 * The pass over the queued runs that learns from their blockers' merged pull requests: what each found and what each declared.
 */

import type { PoolContext } from "../../pool/pool-context.types.ts";
import { passReadersOf } from "../../pool-tracker/merged-description.ts";
import type { PassReaders } from "../../pool-tracker/merged-description.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { recordDeclarations } from "./blocker-declarations.ts";
import { learnFindings } from "./blocker-findings.ts";

/**
 * Give each queued run the findings of its blockers' merged pull requests (A11-167): for each merged pull request a run has not learned from, the code host is asked what it found, the answer is saved
 * under the run's folder, and the run records it. A pull request the host cannot read is asked again on the next refresh, and a host that does not read findings gives none. A review round or a talk
 * session continues work that is done, and learns nothing. Every queued run, a round or a session too, also has what each merged pull request declared of its blocker's ticket recorded (A11-206), from
 * its description, which {@link recordDeclarations} says.
 * @param context the pool's context
 */
export async function learnFromBlockers(context: PoolContext): Promise<void> {
  const read = passReadersOf(context.codeHost);
  for (const entry of context.store.get().entries) {
    if (entry.phase !== "queued") continue;
    await learnFromRun(context, entry, read);
  }
}

async function learnFromRun(context: PoolContext, entry: Entry, read: PassReaders): Promise<void> {
  if (read.findings !== null && entry.review === undefined && entry.talk !== true) await learnFindings(context, entry, read.findings);
  await recordDeclarations(context, entry, read.description);
}
