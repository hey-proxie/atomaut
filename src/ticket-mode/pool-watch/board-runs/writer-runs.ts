/** The new-ticket runs' watch: a run ends on its outcome, waits for the person, or is overdue, and a finished one is handed on. */
// @ts-check

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { isCheckRun, MIGRATION_LIMIT_MS, VERIFIER_LIMIT_MS } from "../../after-merge/verify/check-runs.ts";
import { finishHereRun, HERE_DEFAULT_MINUTES } from "../../check-here/settle.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import type { RunPlace } from "../../pool/pool-paths.types.ts";
import { missedAgain, missedByLook, update, writerPlace } from "../../pool/pool-state.ts";
import { QUESTION_CHARS } from "../../pool-settle/pool-outcome.ts";
import { writerLaunch } from "../../pool-start/writer-and-publish-starts.ts";
import { endWriter, finishWriter } from "../../pool-tracker/pool-board-runs.ts";
import { finishCheckRun } from "../../pool-tracker/pool-check-runs/check-verdicts.ts";
import type { WriterRun } from "../../queue/queue-entries-and-outcomes.ts";
import { markWriterRunning, observeWriter, writerResumed, writerWaiting } from "../../queue-store/queue.ts";
import { OUTCOME_FILE, WAITING_FILE } from "../../worker-files/worker-files.ts";
import { isStoppedWorking } from "../run-state.ts";
import type { Listed } from "../run-state.types.ts";
import { wasDialogAnswered } from "../run-stops/run-dialogs.ts";
import { holdOnResumeMenu } from "./board-run-menu.ts";
import { holdOnBarePane, isLeftToItsStart, isSettling } from "./board-run-reseat.ts";
import type { BareRun } from "./board-run-reseat.types.ts";
import type { DialogLook, WaitingFile, WriterEndRead, WriterMissedRead } from "./writer-runs.types.ts";

const HOUR_MS = 60 * 60_000;

/** The longest a quick new-ticket run may take, from its start. */
const WRITER_LIMIT_MS = 30 * 60_000;

/**
 * The longest a grill new-ticket run may work, from its start or from the person's last answer: it waits on the person between its questions, so it
 * has longer. The person can stop it.
 */
const WRITER_GRILL_LIMIT_MS = 4 * 60 * 60_000;

/**
 * The longest a grill new-ticket run waits for the person to answer its question, from when its agent ended its turn with it. A run nobody answers
 * is failed, saying so (A11-129).
 */
const WRITER_ANSWER_WAIT_MS = 4 * 60 * 60_000;

/** What a grill run's card says its agent waits on, when no question can be read from the stop hook's file. */
const WAITING_LINE = "Its agent is waiting for you in its terminal.";

/**
 * Each new-ticket run's status, from the same listing as the ticket runs'. A running one ends once its outcome file is there and its agent is idle or
 * done, when its outcome is read and the tickets it filed are checked (`finishWriter`). A quick run ends failed when its agent stops without one. A grill run is
 * different: when its agent ends its turn with no outcome, the run is Waiting for the person, who answers in its terminal. It keeps its workspace, its
 * pane and its slot, and resumes when its agent works again. It fails only when its agent exits, or when nobody answers for too long (A11-129).
 * @param context the pool
 * @param listing the status listing of this pass or look
 */
export async function watchWriters(context: PoolContext, listing: Listed): Promise<void> {
  const writers = context.store.get().writers ?? [];
  for (const listed of writers) await watchOneWriter(context, listed, listing);
}

/**
 * One new-ticket run's watch, taken as the queue holds it now: a start dialog is answered without holding the loop (A11-282), an overdue or missed run
 * ends, and a working run is observed as resumed while the others end on their outcome, wait for the person, or end with no outcome. A run whose outcome is being acted on is left alone: the board is filing its tickets (HEY-285).
 * @param context the pool
 * @param listed the run as the listing held it
 * @param read the pass's or the quick look's reading
 * @param read.status the listing's status by label
 * @param read.quick whether this is a quick look, which leaves a run not seen up alone and ends none for something missing (HEY-281)
 */
async function watchOneWriter(context: PoolContext, listed: WriterRun, { status, quick }: Listed): Promise<void> {
  const run = context.store.get().writers?.find((w) => w.id === listed.id);
  if (run?.phase !== "running" || context.finishing.has(run.id)) return;
  const place = writerPlace(context, run);
  if (isLeftToItsStart(context, { name: place.name, quick })) return;
  const overdue = quick ? null : writerOverdue(run, context.now());
  if (overdue !== null) return endWriter(context, run, overdue);
  const seen = status.get(place.name);
  if (seen === undefined || seen === "unknown") return endIfWriterMissed(context, run, { seen, quick });
  if (await dealWithDialogs(context, run, { place, seen, quick })) return;
  await settleWriterEnd(context, run, { seen, quick });
}

/**
 * Answer the start dialog on the pane of a new-ticket run, start it again when its pane was restored bare, or answer its resume menu, and say whether this look ends there: one was done, or the run was stopped meanwhile.
 * @param context the pool
 * @param run the run as the queue holds it
 * @param look where the run is, its status, and whether the look is quick
 */
async function dealWithDialogs(context: PoolContext, run: WriterRun, look: DialogLook): Promise<boolean> {
  if (await wasDialogAnswered(context, look.place, look.seen) || await holdOnBarePane(context, bareRunOf(context, run, look))) return true;
  const held = await holdOnResumeMenu(context, { ...look, waiting: run.waiting !== undefined, isUnderWay: () => isUnderWay(context, run.id) });
  return held || !isUnderWay(context, run.id);
}

/** A new-ticket run records nothing before its workspace goes. */
const nothingToTakeBack = (): void => {};

/** The new-ticket run `run` of the pool `context` as `look` read it, with what starting it again needs. */
const bareRunOf = (context: PoolContext, run: WriterRun, look: DialogLook): BareRun => ({
  ...look,
  workspace: run.workspace,
  waiting: run.waiting !== undefined,
  stopsToAsk: run.mode === "grill",
  ownsFolder: true,
  isUnderWay: () => isUnderWay(context, run.id),
  launch: () => writerLaunch(context, run).launch,
  beforeClose: () => nothingToTakeBack,
  record: (opened) => update(context, (queue) => markWriterRunning(queue, run.id, opened)),
  fail: (reason) => endWriter(context, run, reason),
});

/** Whether the new-ticket run `id` of the pool `context` is still running: it may have been stopped while its pane was read. */
const isUnderWay = (context: PoolContext, id: string): boolean => context.store.get().writers?.find((w) => w.id === id)?.phase === "running";

/**
 * A new-ticket run whose status the listing lacks: its agent exited, and a run missed again is ended.
 * @param context the pool
 * @param run the run as the queue holds it
 * @param read the listing's reading of the run
 * @param read.seen its status, or undefined when the listing lacks it
 * @param read.quick whether a quick look read it
 */
function endIfWriterMissed(context: PoolContext, run: WriterRun, { seen, quick }: WriterMissedRead): void {
  const { name } = writerPlace(context, run);
  if ((quick ? missedByLook : missedAgain)(context, name)) endWriter(context, run, `its agent exited: ${seen === undefined ? "its herdr workspace is gone" : "herdr finds no agent in its workspace"}`);
}

/**
 * How a new-ticket run's watch ends once its start dialog is answered: a working run is observed as resumed, an idle or done run ends on its outcome file,
 * a grill run waits for the person, and a run that stopped with no outcome ends. Only a pass marks a grill run as waiting, since only a pass reads its pane for the resume menu first (HEY-481).
 * @param context the pool
 * @param run the run as the queue holds it
 * @param read the reading of the run's pane
 * @param read.seen its status
 * @param read.quick whether a quick look read it, which ends no run for a missing outcome and marks none as waiting
 */
async function settleWriterEnd(context: PoolContext, run: WriterRun, { seen, quick }: WriterEndRead): Promise<void> {
  const place = writerPlace(context, run);
  const isNewStart = isSettling(context, place.name, seen);
  if (seen === "working") {
    update(context, (queue) => writerResumed(observeWriter(queue, run.id), run.id, context.now()));
    return;
  }
  if (isStoppedWorking(seen) && existsSync(join(place.dir, OUTCOME_FILE))) return finishWriterOutcome(context, run, place);
  if (quick || isNewStart) return;
  if (run.mode === "grill" && isStoppedWorking(seen)) update(context, (queue) => writerWaiting(queue, run.id, { question: questionOnFile(place.dir), now: context.now() }));
  if (hasStoppedWithoutOutcome(run, seen)) endWriter(context, run, "it stopped without writing an outcome");
}

/**
 * A new-ticket run's outcome file, read once: a check run is finished as a check run, and any other as a writer. Only while the run is not already finishing.
 * @param context the pool
 * @param run the run as the queue holds it
 * @param place where the run's files live
 */
function finishWriterOutcome(context: PoolContext, run: WriterRun, place: RunPlace): void {
  if (context.finishing.has(run.id)) return;
  const outcomePath = join(place.dir, OUTCOME_FILE);
  if (run.mode === "here") return void finishHereRun(context, run, outcomePath);
  void (isCheckRun(run.mode) ? finishCheckRun(context, run, readFileSync(outcomePath, "utf8")) : finishWriter(context, run, { place, text: readFileSync(outcomePath, "utf8") }));
}

/**
 * Why a new-ticket run is over its time, or null while it may run on. A quick run has {@link WRITER_LIMIT_MS} from its start. A grill run waiting for
 * the person has {@link WRITER_ANSWER_WAIT_MS} from when it began to wait; a grill run working has {@link WRITER_GRILL_LIMIT_MS} from its start or its
 * last answer. PURE.
 * @param run the new-ticket run as the queue holds it
 * @param now the time now, in milliseconds
 */
function writerOverdue(run: WriterRun, now: number): string | null {
  if (run.mode === "here") return overLimit(run, now, (run.minutes ?? HERE_DEFAULT_MINUTES) * 60_000);
  if (isCheckRun(run.mode)) return checkRunOverdue(run, now);
  if (run.mode === "quick") return now - (run.startedAt ?? now) > WRITER_LIMIT_MS ? `it did not finish within ${WRITER_LIMIT_MS / 60_000} minutes` : null;
  if (run.waiting !== undefined) return now - run.waiting.since > WRITER_ANSWER_WAIT_MS ? `nobody answered its question for ${WRITER_ANSWER_WAIT_MS / HOUR_MS} hours` : null;
  return now - (run.startedAt ?? now) > WRITER_GRILL_LIMIT_MS ? `it did not finish within ${WRITER_GRILL_LIMIT_MS / 60_000} minutes` : null;
}

function checkRunOverdue(run: WriterRun, now: number): string | null {
  return overLimit(run, now, run.mode === "verify" ? VERIFIER_LIMIT_MS : MIGRATION_LIMIT_MS);
}

/** Why `run` is over `limit` ms from its start at `now`, or null. PURE. */
const overLimit = (run: WriterRun, now: number, limit: number): string | null => (now - (run.startedAt ?? now) > limit ? `it did not finish within ${limit / 60_000} minutes` : null);

/**
 * The question a grill run's agent asked, from the file the stop hook writes beside its outcome, or the fixed line when the file says none it can read
 * (A11-129). Cut to the length a needs-human reason is, so the card shows what the agent wrote and no more.
 * @param directory the run's folder, where the stop hook writes its question
 */
function questionOnFile(directory: string): string {
  try {
    const { question } = JSON.parse(readFileSync(join(directory, WAITING_FILE), "utf8")) as WaitingFile;
    return typeof question === "string" && question.trim() !== "" ? question.trim().slice(0, QUESTION_CHARS) : WAITING_LINE;
  } catch {
    return WAITING_LINE;
  }
}

/**
 * Whether a quick run's agent has stopped with no outcome: it is done, or it went idle after it was seen working. A grill run never stops this way:
 * its agent ending its turn with no outcome is a question it waits on (A11-129).
 * @param run the new-ticket run as the queue holds it
 * @param seen the pane's status as it was read
 */
function hasStoppedWithoutOutcome(run: WriterRun, seen: string): boolean {
  if (run.mode === "grill") return false;
  return seen === "done" || (seen === "idle" && run.seenWorking === true);
}
