/**
 * The briefs of the planner's rounds a run starts as (a stand-off's, a run at the round cap's and a wait cycle's), written beside the run's plan folder.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { doesWaitEndIn } from "../board-view/waits-on.ts";
import { feedbackAfterReplaced } from "../outside-calls/fallback-once.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { doesAttachPlans } from "../pool/standoff/pool-cap.ts";
import { inPlanFolder } from "../pool-ticket-text/plan-folder.ts";
import { planFiles, readCurrentPlan } from "../pool-ticket-text/pool-ticket-text.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { logOf } from "../queue/run-log.ts";
import type { CycleRound } from "../queue/waits/queue-cycle.types.ts";
import { capPlanBriefText } from "../round-limits/cap-brief.ts";
import { cycleBriefText } from "../round-limits/cycle-brief.ts";
import { standoffPlanBriefText } from "../round-limits/standoff-brief.ts";
import { BRIEF_FILE, PLAN_DIR } from "../worker-files/worker-files.ts";
import type { CycleBriefFiles, PlanBriefFiles } from "./planner-round-briefs.types.ts";

/**
 * The brief of the planner's round for a stand-off (A11-290): the plan's files are downloaded again first, so the planner reads the plan as the tracker holds it, and its own plan folder is made empty for the amended files it may write. A download the tracker refuses is
 * said and the brief goes on with the files it already had.
 * @param context The pool context.
 * @param entry The run's queue entry.
 * @param files The ticket and its files, notes and connectors, as the round's brief reads them.
 */
export async function writeStandoffPlanBrief(context: PoolContext, entry: Entry, files: PlanBriefFiles): Promise<void> {
  const { ticket, folder, dir: directory, read, notes, connectors } = files;
  await planDownloadedAgain(context, ticket, "stand-off");
  const pathsDirectory = join(directory, "paths");
  writeFileSync(join(directory, BRIEF_FILE), standoffPlanBriefText({ ticket, folder, ticketDir: directory, planDir: emptyPlanDirectory(directory), pathsDirectory, planNames: await planNamesIn(context, pathsDirectory), prs: entry.review ?? [], feedback: feedbackAfterReplaced(entry, entry.feedback ?? ""), notes, connectors, read, takesPlans: doesAttachPlans(context) }));
}

/**
 * The current plan the board last downloaded, by name, as the list the brief takes. None when this machine names no plan or none is there.
 * @param context The pool context.
 * @param pathsDirectory The folder of the plan's paths.
 */
async function planNamesIn(context: PoolContext, pathsDirectory: string): Promise<string[]> {
  const { plan } = context.settings;
  if (plan === null) return [];
  const current = await inPlanFolder(dirname(pathsDirectory), async () => {
    const names = await namesIn(pathsDirectory);
    return readCurrentPlan(names.map((name) => join(pathsDirectory, name)), plan);
  });
  return current === null ? [] : [basename(current.path)];
}

/** The names in `directory`, none when it is not there. */
async function namesIn(directory: string): Promise<string[]> {
  try {
    const names = await readdir(directory);
    return names;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

/**
 * The plan's files, downloaded again so a planner's round reads the plan as the tracker holds it. A download the tracker refuses is said and the round goes on with the files it already had.
 * @param context The pool context.
 * @param ticket The ticket the run is for.
 * @param round The name of the round, for the log.
 */
async function planDownloadedAgain(context: PoolContext, ticket: Ticket, round: string): Promise<void> {
  try {
    await planFiles(context, ticket);
  } catch (error) {
    process.stderr.write(`ticket:serve: ${ticket.key}: the plan could not be downloaded again for its ${round} round (${String((error as Error)?.message ?? error).split("\n", 1)[0]}); the planner reads the files it had\n`);
  }
}

/**
 * The brief of the planner's round for a run at the board's round cap (A11-343): the plan is downloaded again first, its own plan folder is made empty for the amended files it may write, and the brief names the run's earlier rounds and its open blockers as the board holds them.
 * @param context The pool context.
 * @param entry The run's queue entry.
 * @param files The ticket and its files, notes and connectors, as the round's brief reads them.
 */
export async function writeCapPlanBrief(context: PoolContext, entry: Entry, files: PlanBriefFiles): Promise<void> {
  const { ticket, folder, dir: directory, read, notes, connectors } = files;
  await planDownloadedAgain(context, ticket, "round-cap");
  const pathsDirectory = join(directory, "paths");
  const rounds = logOf(context.store.get(), ticket.key).flatMap((event) => (event.kind === "round" ? `${event.cause}${event.reason === null ? "" : `: ${event.reason}`}` : []));
  const blockers = (entry.blockers ?? []).filter(({ state }) => !doesWaitEndIn(state)).map(({ key, state }) => `${key} (${state})`);
  writeFileSync(join(directory, BRIEF_FILE), capPlanBriefText({ ticket, folder, ticketDir: directory, planDir: emptyPlanDirectory(directory), pathsDirectory, planNames: await planNamesIn(context, pathsDirectory), prs: entry.review ?? [], feedback: feedbackAfterReplaced(entry, entry.capRound?.latest ?? entry.feedback ?? ""), facts: { rounds, blockers, asked: entry.capPlans ?? 1 }, notes, connectors, read, takesPlans: doesAttachPlans(context) }));
}

/**
 * The brief of the planner's round for a wait cycle of blockers alone (A11-497): the cycle's sentence and blocker relations as the board recorded them when it started the round, and each of the cycle's tickets as the queue holds it, the seat's
 * as just read.
 * @param context The pool context.
 * @param round The name of the round, for the log.
 * @param files The ticket and its files, notes and connectors, as the round's brief reads them.
 */
export function writeCycleBrief(context: PoolContext, round: CycleRound, files: CycleBriefFiles): void {
  const { ticket, dir: directory, notes, connectors } = files;
  const keys = [...new Set(round.edges.flatMap(({ from, to }) => [from, to]))].toSorted(compareCodeUnits);
  const tickets = keys.map((key) => (key === ticket.key ? ticket : context.store.get().entries.find((each) => each.ticket.key === key)?.ticket)).filter((each) => each !== undefined);
  writeFileSync(join(directory, BRIEF_FILE), cycleBriefText({ seat: ticket, ticketDir: directory, facts: { sentence: round.sentence, edges: round.edges, tickets }, notes, connectors }));
}

/**
 * The run's plan folder, made empty: an earlier attempt's files would be attached as this one's.
 * @param directory The run's folder.
 */
export function emptyPlanDirectory(directory: string): string {
  const planDirectory = join(directory, PLAN_DIR);
  rmSync(planDirectory, { recursive: true, force: true });
  mkdirSync(planDirectory, { recursive: true });
  return planDirectory;
}
