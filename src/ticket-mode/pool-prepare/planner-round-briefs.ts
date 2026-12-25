/**
 * The briefs of the planner's rounds a run starts as (a stand-off's, a run at the round cap's and a wait cycle's), written beside the run's plan folder.
 */
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { capPlanBriefText } from "../round-limits/cap-brief.ts";
import { standoffPlanBriefText } from "../round-limits/standoff-brief.ts";
import { cycleBriefText } from "../round-limits/cycle-brief.ts";
import { attachesPlans } from "../pool/standoff/pool-cap.ts";
import { feedbackAfterReplaced } from "../outside-calls/fallback-once.ts";
import { planFiles } from "../pool-ticket-text/pool-ticket-text.ts";
import { logOf } from "../queue/run-log.ts";
import { type CycleRound } from "../queue/queue-cycle.ts";
import { type Entry } from "../queue/queue-entries-and-outcomes.ts";
import { waitEndsIn } from "../board-view/waits-on.ts";
import type { TicketRead } from "../ticket-source/ticket-read.types.ts";
import { type Ticket } from "../ticket-source/source.ts";
import { type PoolContext } from "../pool/pool-context.ts";
import { BRIEF_FILE, PLAN_DIR } from "../worker-files/worker-files.ts";

/**
 * The brief of the planner's round for a stand-off (A11-290): the plan's files are downloaded again first, so the planner reads the plan as the tracker holds it, and its own plan folder is made empty for the amended files it may write. A download the tracker refuses is
 * said and the brief goes on with the files it already had.
 * @param ctx The pool context.
 * @param entry The run's queue entry.
 * @param files The ticket and its files, notes and connectors, as the round's brief reads them.
 */
export async function writeStandoffPlanBrief(ctx: PoolContext, entry: Entry, files: Readonly<{ ticket: Ticket; folder: string; dir: string; read: TicketRead; notes: string | undefined; connectors: readonly string[] }>): Promise<void> {
  const { ticket, folder, dir, read, notes, connectors } = files;
  await planDownloadedAgain(ctx, ticket, "stand-off");
  const pathsDirectory = join(dir, "paths");
  writeFileSync(join(dir, BRIEF_FILE), standoffPlanBriefText({ ticket, folder, ticketDir: dir, planDir: emptyPlanDir(dir), pathsDirectory, planNames: planNamesIn(ctx, pathsDirectory), prs: entry.review ?? [], feedback: feedbackAfterReplaced(entry, entry.feedback ?? ""), notes, connectors, read, takesPlans: attachesPlans(ctx) }));
}

/**
 * The plan files the board last downloaded, by name: the plain files that match the machine's plan pattern. None when this machine names no plan or none is there.
 * @param ctx The pool context.
 * @param pathsDirectory The folder of the plan's paths.
 */
function planNamesIn(ctx: PoolContext, pathsDirectory: string): string[] {
  const { plan } = ctx.settings;
  if (plan === null || !existsSync(pathsDirectory)) return [];
  return readdirSync(pathsDirectory).filter((name) => new RegExp(plan).test(name)).sort();
}

/**
 * The plan's files, downloaded again so a planner's round reads the plan as the tracker holds it. A download the tracker refuses is said and the round goes on with the files it already had.
 * @param ctx The pool context.
 * @param ticket The ticket the run is for.
 * @param round The name of the round, for the log.
 */
async function planDownloadedAgain(ctx: PoolContext, ticket: Ticket, round: string): Promise<void> {
  try {
    await planFiles(ctx, ticket);
  } catch (err) {
    process.stderr.write(`ticket:serve: ${ticket.key}: the plan could not be downloaded again for its ${round} round (${String((err as Error)?.message ?? err).split("\n")[0]}); the planner reads the files it had\n`);
  }
}

/**
 * The brief of the planner's round for a run at the board's round cap (A11-343): the plan is downloaded again first, its own plan folder is made empty for the amended files it may write, and the brief names the run's earlier rounds and its open blockers as the board holds them.
 * @param ctx The pool context.
 * @param entry The run's queue entry.
 * @param files The ticket and its files, notes and connectors, as the round's brief reads them.
 */
export async function writeCapPlanBrief(ctx: PoolContext, entry: Entry, files: Readonly<{ ticket: Ticket; folder: string; dir: string; read: TicketRead; notes: string | undefined; connectors: readonly string[] }>): Promise<void> {
  const { ticket, folder, dir, read, notes, connectors } = files;
  await planDownloadedAgain(ctx, ticket, "round-cap");
  const pathsDirectory = join(dir, "paths");
  const rounds = logOf(ctx.store.get(), ticket.key).flatMap((event) => (event.kind === "round" ? [`${event.cause}${event.reason === null ? "" : `: ${event.reason}`}`] : []));
  const blockers = (entry.blockers ?? []).filter(({ state }) => !waitEndsIn(state)).map(({ key, state }) => `${key} (${state})`);
  writeFileSync(join(dir, BRIEF_FILE), capPlanBriefText({ ticket, folder, ticketDir: dir, planDir: emptyPlanDir(dir), pathsDirectory, planNames: planNamesIn(ctx, pathsDirectory), prs: entry.review ?? [], feedback: feedbackAfterReplaced(entry, entry.capRound?.latest ?? entry.feedback ?? ""), facts: { rounds, blockers, asked: entry.capPlans ?? 1 }, notes, connectors, read, takesPlans: attachesPlans(ctx) }));
}

/**
 * The brief of the planner's round for a wait cycle of blockers alone (A11-497): the cycle's sentence and blocker relations as the board recorded them when it started the round, and each of the cycle's tickets as the queue holds it, the seat's
 * as just read.
 * @param ctx The pool context.
 * @param round The name of the round, for the log.
 * @param files The ticket and its files, notes and connectors, as the round's brief reads them.
 */
export function writeCycleBrief(ctx: PoolContext, round: CycleRound, files: Readonly<{ ticket: Ticket; dir: string; notes: string | undefined; connectors: readonly string[] }>): void {
  const { ticket, dir, notes, connectors } = files;
  const keys = [...new Set(round.edges.flatMap(({ from, to }) => [from, to]))].sort();
  const tickets = keys.map((key) => (key === ticket.key ? ticket : ctx.store.get().entries.find((each) => each.ticket.key === key)?.ticket)).filter((each) => each !== undefined);
  writeFileSync(join(dir, BRIEF_FILE), cycleBriefText({ seat: ticket, ticketDir: dir, facts: { sentence: round.sentence, edges: round.edges, tickets }, notes, connectors }));
}

/**
 * The run's plan folder, made empty: an earlier attempt's files would be attached as this one's.
 * @param dir The run's folder.
 */
export function emptyPlanDir(dir: string): string {
  const planDir = join(dir, PLAN_DIR);
  rmSync(planDir, { recursive: true, force: true });
  mkdirSync(planDir, { recursive: true });
  return planDir;
}
