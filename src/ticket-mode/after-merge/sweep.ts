// @ts-check
import { attemptAsync } from "../../lib/attempt.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { readCurrentPlanText } from "../pool-ticket-text/pool-ticket-text.ts";
import { queueCheckRuns } from "../pool-tracker/pool-check-runs.ts";
import { fileCapabilityRequests, fileFollowUps } from "../pool-tracker/pool-check-runs/board-requests.ts";
import { syncCheckWork } from "../pool-tracker/pool-check-work.ts";
import type { ChecksFile } from "./checks.ts";
import type { PlannedCheck } from "./checks.types.ts";
import { unpostedChecks } from "./checks/posting.ts";
import { listedIds, pruneChecks, seedChecks, ticketsToSeed } from "./checks/seeding.ts";
import { markOverdue, markShownToPerson } from "./dispatch.ts";
import { dueByEvent } from "./due/wait-event.ts";
import { plannedChecksLeniently } from "./plan-section.ts";
import { afterMergeChecksPath, changeChecks, loadChecks } from "./store.ts";
import { postCloses } from "./sweep/close-posts.ts";
import { sweepReadings } from "./sweep/install-readings.ts";
import { closeObservedChecks } from "./sweep/observed.ts";
import { refreshJournalHosts } from "./verify/journal-runners.ts";

/**
 * One sweep, run at the end of each tracker refresh: every After-merge line a run listed that has no record yet becomes an open check, with what its ticket's plan says of it, so a check outlives its run's
 * dismissal; the closed checks no run lists any more are dropped after 30 days; each check the board watches is looked at (passed on the event it names, failed on the first breach of its window, passed when the window closes
 * clean, or handed to an agent when it cannot say); each Needs-you check is shown to the person; the checks that need a verifier run or the one-time migration are given to one; the follow-up of a failed check of the org's
 * is filed; a postponed check whose event has happened is made due (HEY-469); the ticket for the work a check needs first is filed and queued, and its completion sends the check back to a verifier run; and each close not posted yet is posted on its ticket. A file that cannot be read changes nothing, and is logged.
 *
 * @param context the pool's context: its runs, settings and clock
 */
export async function syncAfterMergeChecks(context: PoolContext): Promise<void> {
  const { settings } = context;
  const path = afterMergeChecksPath(settings.stateDir);
  await refreshJournalHosts(context);
  const swept = await attemptAsync(() => sweepChecksFile(context, path));
  if (!swept.ok) log(`the After-merge checks in ${path} could not be swept: ${messageOf(swept.error)}`);
}

async function sweepChecksFile(context: PoolContext, path: string): Promise<void> {
  const { now } = context;
  const { isChangeInstalled, events } = await sweepReadings(context, await seedListedChecks(context));
  await closeObservedChecks(context, path, isChangeInstalled);
  changeChecks(path, (before) => markOverdue(markShownToPerson(before, now()), now()));
  changeChecks(path, (before) => dueByEvent(before, events, now()));
  queueCheckRuns(context, isChangeInstalled);
  fileFollowUps(context, followUpsSaid);
  await syncCheckWork(context);
  fileCapabilityRequests(context, capabilitiesSaid);
  await postCloses(context, path, unpostedChecks(loadChecks(path)).map(({ id }) => id));
}

/**
 * Copy every After-merge line a run of `context` listed that has no check yet into one, with what its ticket's plan says of it, and drop the closed checks no run lists any more. Returns the file as it now is, and THROWS when it
 * cannot be read. The comment that lists a merged run's checks calls it first, so it can say who runs each. The runs are those there were when it was called: one listed while their plans are read is seeded by the next call, never without its
 * plan's words.
 *
 * @param context the pool's context: its runs, settings and clock
 */
export async function seedListedChecks(context: PoolContext): Promise<ChecksFile> {
  const { settings, store, now } = context;
  const path = afterMergeChecksPath(settings.stateDir);
  const runs = store.get().entries;
  const planned = await plansOf(context, ticketsToSeed(loadChecks(path), runs));
  return changeChecks(path, (before) => {
    const seeded = seedChecks(before, runs, { now: now(), planned });
    return pruneChecks(seeded, now(), listedIds(seeded, runs));
  });
}

/** The checks whose follow-up could not be filed, said once. */
const followUpsSaid = new Set<string>();

/** The capabilities whose ticket could not be filed, said once. */
const capabilitiesSaid = new Set<string>();

/**
 * What the plan of each ticket in `keys` names in its `## After-merge checks` section, by ticket. A bullet the board would refuse today (a plan attached earlier may name the session) is left out and its line runs as an
 * agent's; a plan that cannot be read names nothing, and is logged. A check is never held back unlisted.
 *
 * @param context the pool's context
 * @param keys the tickets whose plans are read
 */
async function plansOf(context: PoolContext, keys: ReadonlySet<string>): Promise<Map<string, readonly PlannedCheck[]>> {
  const planned = new Map<string, readonly PlannedCheck[]>();
  for (const key of keys) {
    const read = await attemptAsync(async () => plannedChecksLeniently([await readCurrentPlanText(context, key)].filter((text) => text !== null)));
    if (read.ok) planned.set(key, read.value);
    else log(`${key}: ${messageOf(read.error)}, so its After-merge checks run as agent checks`);
  }
  return planned;
}
