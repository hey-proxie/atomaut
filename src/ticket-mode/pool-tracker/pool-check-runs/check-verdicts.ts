// @ts-check
/**
 * The end of a check run: its outcome read, and the check closed, parked, delayed, sent to a follow-up or rewritten by it (A11-302).
 */

import type { ChecksFile } from "../../after-merge/checks.ts";
import { readAgain } from "../../after-merge/due/read-again.ts";
import { afterMergeRoute } from "../../after-merge/route.ts";
import { afterMergeChecksPath, changeChecks } from "../../after-merge/store.ts";
import type { MigrationEntry, VerifyOutcome } from "../../after-merge/verify.types.ts";
import { parkCheck } from "../../after-merge/verify/capability.ts";
import { verdictRunnersOf } from "../../after-merge/verify/journal-runners.ts";
import { applyMigration } from "../../after-merge/verify/migration-apply.ts";
import { sendToWork } from "../../after-merge/work.ts";
import { closeWorkspaceLater } from "../../pool/pool-close.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { forgetRun, isWriterAgentRunning, log, messageOf, update, writerPlace } from "../../pool/pool-state.ts";
import { underWayStillReported } from "../../pool/work-under-way.ts";
import type { WriterRun } from "../../queue/queue-entries-and-outcomes.ts";
import { writerEnded } from "../../queue-store/queue.ts";
import { parseWriterOutcome } from "../../run-filing/writer.ts";
import { endWriter } from "../pool-board-runs.ts";
import type { OpenVerdict } from "./check-verdicts.types.ts";

/**
 * A check run's outcome, read once its agent is idle (A11-302). A verifier run's `passed`, `failed` or `superseded` closes its check, and its `cannot-run-here` parks it (A11-361), its `read-again` sets a new `dueAt` (HEY-220), and its `needs-work` sends it to a follow-up ticket (HEY-470); a migration pass's answers rewrite the checks it was given (`applyMigration`). An outcome the contract
 * refuses, or a run that could not decide (`needs-human`), ends the run failed with that reason: the sweep then tries the check again, or settles it without the run.
 * Its caller does not wait, so it ends with what the register holds: a failure of it is still reported as unhandled.
 * @param context the pool's context
 * @param run the check run that ended
 * @param text the final output of its agent, the outcome it wrote
 */
export function finishCheckRun(context: PoolContext, run: WriterRun, text: string): Promise<void> {
  return underWayStillReported(context, `the end of the check run ${run.id}`, finishCheck(context, run, text));
}

async function finishCheck(context: PoolContext, run: WriterRun, text: string): Promise<void> {
  const finishing = markFinishing(context, run);
  try {
    recordCheckOutcome(context, run, text);
  } catch (error) {
    endWriter(context, run, messageOf(error).split("\n", 1)[0]);
  } finally {
    finishing.delete(run.id);
  }
}

function markFinishing(context: PoolContext, run: WriterRun): Set<string> {
  context.finishing.add(run.id);
  return context.finishing;
}

function recordCheckOutcome(context: PoolContext, run: WriterRun, text: string): void {
  const { now, settings } = context;
  const outcome = parseWriterOutcome(text, run.mode);
  if (typeof outcome === "string") return endWriter(context, run, outcome);
  if (outcome.kind === "needs-human") return endWriter(context, run, `it could not decide: ${outcome.reason}`);
  if (!isWriterAgentRunning(context, run.id)) return;
  if (outcome.kind === "verified") closeVerifiedCheck(context, run, outcome.verdict);
  else if (outcome.kind === "migrated") changeChecks(afterMergeChecksPath(settings.stateDir), (file) => applyMigration(file, answered(run, outcome.entries), now()));
  else return endWriter(context, run, `it wrote ${outcome.kind}, which a check run cannot end on`);
  closeCheckRun(context, run);
  update(context, (queue) => writerEnded(queue, run.id, { ended: { tickets: [] }, now: now() }));
}

function closeVerifiedCheck(context: PoolContext, run: WriterRun, verdict: VerifyOutcome): void {
  const [id] = run.checks ?? [];
  if (id !== undefined) closeVerified(context, id, verdict);
}

/**
 * Close a check run's workspace, and forget its run.
 * @param context the pool's context
 * @param run the check run to close
 */
function closeCheckRun(context: PoolContext, run: WriterRun): void {
  const { name } = writerPlace(context, run);
  if (run.workspace) closeWorkspaceLater(context, run.workspace);
  forgetRun(context, name);
}

/** Close a check a verifier run decided, through the route a person's close uses, so one set of rules governs every close. A refusal (the check was closed meanwhile) is logged and changes nothing. A `cannot-run-here` closes nothing: the check is parked on what it needs. A `read-again` closes nothing either: the check is due again later. A `needs-work` sends the check to a follow-up ticket, and closes it failed only when that work was done once already.
 * @param context the pool's context
 * @param id the check's id in the checks file
 * @param verdict the outcome the verifier run gave
 */
function closeVerified(context: PoolContext, id: string, verdict: VerifyOutcome): void {
  if (isLeftOpen(verdict)) {
    changeChecks(afterMergeChecksPath(context.settings.stateDir), (file) => leftOpen(file, { id, verdict, now: context.now(), runnersFor: (capability) => verdictRunnersOf(context, capability) }));
    return;
  }
  const [status, body] = afterMergeRoute({ stateDir: context.settings.stateDir, now: context.now }, { method: "POST", path: `/api/after-merge/${id.replace("#", "/")}`, body: { result: verdict.kind, evidence: verdict.evidence, by: "agent" } }) ?? [500, "no route"];
  if (status !== 200) log(`the verifier run for ${id} could not close it: ${JSON.stringify(body)}`);
}

/** The verdicts that close no check. */
const OPEN_KINDS: ReadonlySet<string> = new Set(["cannot-run-here", "read-again", "needs-work"]);

const isLeftOpen = (verdict: VerifyOutcome): verdict is OpenVerdict["verdict"] => OPEN_KINDS.has(verdict.kind);

/**
 * The file after a verdict that closes nothing: the check parked on what it needs, due again later, or sent to a follow-up ticket.
 * @param file the checks file
 * @param given the check, the verdict and the time
 * @param given.id the check's id
 * @param given.verdict the outcome the run gave
 * @param given.now the time
 * @param given.runnersFor the runners a check parked on a capability is judged by
 */
function leftOpen(file: ChecksFile, { id, verdict, now, runnersFor }: OpenVerdict): ChecksFile {
  if (verdict.kind === "cannot-run-here") return parkCheck(file, id, { capability: verdict.needs, why: verdict.evidence, now, runners: runnersFor(verdict.needs) });
  if (verdict.kind === "read-again") return readAgain(file, { id, ...verdict }, now);
  return sendToWork(file, id, { title: verdict.ticket, why: verdict.evidence, now });
}

/**
 * The entries of a migration pass that answer a check the pass was given: an entry for any other check is ignored, so a pass cannot rewrite what it was not asked. PURE.
 * @param run the migration pass
 * @param entries the answers the pass wrote
 */
const answered = (run: WriterRun, entries: readonly MigrationEntry[]): MigrationEntry[] => entries.filter(({ id }) => run.checks?.includes(id) === true);
