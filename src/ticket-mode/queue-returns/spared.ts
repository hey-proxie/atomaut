// @ts-check
/**
 * Whether the removal kept of a pull request is one its change cannot have caused (HEY-679), by the checks of the default branch as they are now and as they were seen. `causes.ts` decides; this makes the reads.
 */
import { attemptAsync } from "../../lib/attempt.ts";
import { repositorySlugOf } from "../board-view/pull-url.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { readMain } from "../pool-checks/pool-foreign-checks.ts";
import { RETRY_WAIT_MS } from "../pr-state-machine/merge-queue-types.ts";
import { causeWords, mainVerdict, mainWords, mendVerdict } from "./causes.ts";
import { mainRedsOf } from "./main-reds.ts";
import type { Decision, Failed, FailedJobs, Judging, MainVerdict, QueueReturn, SparedLook, SparedRemoval } from "./queue-returns.types.ts";
import { keep } from "./returns.ts";

/**
 * Why the removal `entry` keeps of the pull request at `url` is put back with no round, or null when it is the change's to answer. A failure once answered as the change's own stays so.
 * @param context the board
 * @param looked the pull request and what is kept of its newest removal
 * @param looked.url the pull request's address
 * @param looked.entry what is kept of its newest removal, if anything
 */
export async function sparedOf(context: PoolContext, { url, entry }: SparedLook): Promise<SparedRemoval | null> {
  if (entry === undefined) return null;
  if (entry.unstarted !== undefined || entry.timedOut === true) return { entry, spared: { words: causeWords(entry) ?? "" } };
  const { failed, own } = entry;
  return failed === undefined || own === true ? null : sparedByMain(context, url, { entry, failed });
}

/** What the default branch of `url`'s repository says on the board `context` of the `failed` jobs of `entry`: whose the failure is is decided once and kept, and one it had too is then only waited on to be mended. */
async function sparedByMain(context: PoolContext, url: string, { entry, failed }: Failed) {
  const repository = repositorySlugOf(url);
  if (repository === null) return null;
  const main = await readMain(context, repository);
  if (entry.onMain === true) return mainAnswer(entry, failed, mendVerdict(failed.names, main));
  const verdict = await firstVerdict(context, repository, { entry, failed, main });
  if (verdict.kind === "unsure" && context.now() - entry.at < RETRY_WAIT_MS) return untold(entry, failed);
  const isOwn = verdict.kind === "own" || verdict.kind === "unsure";
  const judged = await decided(context, url, { entry, whose: isOwn ? { own: true } : { onMain: true } });
  return isOwn ? null : mainAnswer(judged, failed, verdict);
}

/** The first judgement, on `context`, of the `failed` jobs of `entry` by `main` of `repository`: a job that is not red there now counts when it was seen red while the head was queued. */
async function firstVerdict(context: PoolContext, repository: string, { entry, failed, main }: Judging): Promise<MainVerdict> {
  const reds = await mainRedsOf(context.settings.stateDir, repository);
  const isWindowNeeded = failed.names.some((job) => !main.failing.has(job) && reds[job] !== undefined);
  const from = (isWindowNeeded ? await startedAt(context, repository, failed.runId) : undefined) ?? entry.at;
  return mainVerdict(failed.names, { main, reds, queued: { from, to: entry.at } });
}

/** Keep on `context` whose (`whose`) the failure of the removal `entry` of `url` is of has been judged to be, and answer the entry as judged. */
async function decided(context: PoolContext, url: string, { entry, whose }: Decision): Promise<QueueReturn> {
  const excused = "onMain" in whose ? { excused: [...(entry.excused ?? []), entry.at] } : {};
  const judged: QueueReturn = { ...entry, ...whose, ...excused };
  await keep(context, url, (current = entry) => (current.at === entry.at ? { ...current, ...whose, ...excused } : undefined));
  return judged;
}

/** The removal of `entry`, whose jobs (`names`) failed in the run at `runUrl`, held back while the default branch cannot say whether it had the failure too. */
const untold = (entry: QueueReturn, { names, runUrl }: FailedJobs) =>
  ({ entry, spared: { words: `the merge queue's run failed in ${names.join(", ")} (${runUrl})`, wait: "whether the default branch has it too cannot be told yet" } });

/** The answer for `entry`, whose `failed` jobs the default branch had red too, which is put back once `verdict` says it is mended. */
function mainAnswer(entry: QueueReturn, failed: FailedJobs, verdict: MainVerdict) {
  const wait = verdict.kind === "waiting" ? `it waits for the default branch to mend ${verdict.jobs.join(", ")}` : undefined;
  return { entry, spared: { words: mainWords(failed), ...(wait !== undefined && { wait }) } };
}

/** When, by `context`'s code host, the run `runId` of `repository` started, which is when its head was queued, or undefined when the host cannot say. */
async function startedAt(context: PoolContext, repository: string, runId: number): Promise<number | undefined> {
  const read = await attemptAsync(async () => await context.codeHost.readCiRun?.(repository, runId));
  const startedAt = read.ok ? read.value?.startedAt : undefined;
  return startedAt === undefined || startedAt === null ? undefined : Date.parse(startedAt);
}
