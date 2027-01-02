/**
 * The competition on the board: a selected run is built twice before its ordinary worker starts. The run stays queued, marked, and holds one slot while the
 * stage's process runs. Here a run is taken for one, and a removed run's is stopped; `watching.ts` reads the ones under way.
 */
import { access, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { attemptAsync, messageOf } from "../../../lib/attempt.ts";
import { latestOutcomes, outcomesPath, readOutcomes } from "../../outcomes/outcome-record.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log, phaseOf, update } from "../../pool/pool-state.ts";
import { readCurrentPlanText } from "../../pool-ticket-text/pool-ticket-text.ts";
import { markCompeting } from "../../queue/queue-competing.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";
import type { Candidate, Competing, Taking, Watched } from "./board.types.ts";
import { REQUEST_FILE } from "./folder-files.ts";
import { ineligibility, isFirstWorkRound, isSelected } from "./selection.ts";
import { startStage, stopStage } from "./stage-calls.ts";
import { requestOf, stepOf } from "./stage-request.ts";

/**
 * Whether the run `entry`, about to start, is built twice first: it is then queued again, marked, and its stage is started. False for every run while the
 * setting is off, and for one that cannot compete, which starts as it always did.
 * @param context the pool
 * @param entry the run about to start
 */
export async function isTakenByCompetition(context: PoolContext, entry: Entry): Promise<boolean> {
  const seams = context.deps.competition;
  if (seams === undefined || !isFirstWorkRound(entry)) return false;
  const taken = await attemptAsync(() => isTaken({ context, entry, seams }));
  if (!taken.ok) log(`${entry.ticket.key}: no competition, as it could not be started (${messageOf(taken.error)})`);
  return taken.ok && taken.value;
}

async function isTaken(candidate: Candidate): Promise<boolean> {
  const settings = await candidate.seams.setting();
  if (settings?.enabled !== true || !(await isAskedFor(candidate))) return false;
  const folder = folderOf(candidate);
  if (!(await isAbleToCompete(candidate, folder))) return false;
  await launched({ ...candidate, settings }, folder);
  return true;
}

async function isAskedFor({ context, entry }: Candidate): Promise<boolean> {
  const { key } = entry.ticket;
  const finals = latestOutcomes(readOutcomes(outcomesPath(context.settings.stateDir))).filter(({ ticket }) => ticket === key).map(({ final }) => final);
  return isSelected({ plan: await readCurrentPlanText(context, key), finals });
}

const folderOf = ({ context, entry }: Candidate): string => join(ticketDirectory(context.settings, entry.ticket.key), "competition", String(stepOf(entry)));

async function isAbleToCompete({ context, entry }: Candidate, folder: string): Promise<boolean> {
  const { ok: hasCompeted } = await attemptAsync(() => access(join(folder, REQUEST_FILE)));
  const why = hasCompeted ? "this step already had one" : ineligibility(entry, context.store.get().entries);
  if (why !== null) log(`${entry.ticket.key}: no second build, as ${why}`);
  return why === null;
}

async function launched(taking: Taking, folder: string): Promise<void> {
  const { context, entry } = taking;
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const request = join(folder, REQUEST_FILE);
  await writeFile(request, `${JSON.stringify(await requestOf(context, entry, folder), null, 2)}\n`);
  if (phaseOf(context, entry.ticket.key) !== "starting") return rm(request);
  await markAndStart(taking, folder);
}

async function markAndStart({ context, entry, seams, settings }: Taking, folder: string): Promise<void> {
  const { key } = entry.ticket;
  const competing: Competing = { step: stepOf(entry), folder, since: context.now(), starts: 1, doing: "checking" };
  update(context, (queue) => markCompeting(queue, key, competing));
  log(`${key}: two builds compete before its worker starts`);
  await startStage({ context, entry, seams, competing }, settings.maxMinutes);
}

/**
 * Stops the competition of a run that is taken off the board, with everything it started.
 * @param context the pool
 * @param entry the run
 */
export async function cancelCompetition(context: PoolContext, entry: Entry): Promise<void> {
  const { competition: seams } = context.deps;
  const { competing, ticket } = entry;
  if (competing === undefined || seams === undefined) return;
  await stopRemoved({ context, entry, seams, competing }, ticket.key);
}

async function stopRemoved(watched: Watched, key: string): Promise<void> {
  try {
    watched.context.removing.add(key);
    await stopStage(watched);
  } finally {
    watched.context.removing.delete(key);
  }
}
