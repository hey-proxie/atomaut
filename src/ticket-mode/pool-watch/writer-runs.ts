/** The new-ticket runs' watch: a run ends on its outcome, waits for the person, or is overdue, and a finished one is handed on. */
// @ts-check

import { missedAgain, missedByLook, update, writerPlace } from "../pool/pool-state.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";
import { join } from "node:path";
import { OUTCOME_FILE, WAITING_FILE } from "../worker-files/worker-files.ts";
import { existsSync, readFileSync } from "node:fs";
import { QUESTION_CHARS } from "../pool-settle/pool-outcome.ts";
import { type WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import { endWriter, finishWriter } from "../pool-tracker/pool-board-runs.ts";
import { finishCheckRun } from "../pool-tracker/pool-check-runs.ts";
import { isCheckRun, MIGRATION_LIMIT_MS, VERIFIER_LIMIT_MS } from "../after-merge/verify.ts";
import { observeWriter, writerResumed, writerWaiting } from "../queue-store/queue.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { dialogAnswered } from "./run-dialogs.ts";
import { type Listed, stoppedWorking } from "./run-state.ts";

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
 * @param ctx the pool
 * @param listing the status listing of this pass or look
 */
export async function watchWriters(ctx: PoolContext, listing: Listed): Promise<void> {
  for (const listed of ctx.store.get().writers ?? []) await watchOneWriter(ctx, listed, listing);
}

/**
 * One new-ticket run's watch, taken as the queue holds it now: a start dialog is answered without holding the loop (A11-282), an overdue or missed run
 * ends, and a working run is observed as resumed while the others end on their outcome, wait for the person, or end with no outcome. A run whose outcome is being acted on is left alone: the board is filing its tickets (HEY-285).
 * @param ctx the pool
 * @param listed the run as the listing held it
 * @param read the pass's or the quick look's reading
 * @param read.status the listing's status by label
 * @param read.quick whether this is a quick look, which leaves a run not seen up alone and ends none for something missing (HEY-281)
 */
async function watchOneWriter(ctx: PoolContext, listed: WriterRun, { status, quick }: Listed): Promise<void> {
  const run = ctx.store.get().writers?.find((w) => w.id === listed.id);
  if (run?.phase !== "running" || ctx.finishing.has(run.id)) return;
  const place = writerPlace(ctx, run);
  if (quick && ctx.startedHere.has(place.name)) return;
  const overdue = quick ? null : writerOverdue(run, ctx.now());
  if (overdue !== null) return endWriter(ctx, run, overdue);
  const seen = status.get(place.name);
  if (seen === undefined || seen === "unknown") return endIfWriterMissed(ctx, run, { seen, quick });
  if (await dialogAnswered(ctx, place, seen)) return;
  await settleWriterEnd(ctx, run, { seen, quick });
}

/**
 * A new-ticket run whose status the listing lacks: its agent exited, and a run missed again is ended.
 * @param ctx the pool
 * @param run the run as the queue holds it
 * @param read the listing's reading of the run
 * @param read.seen its status, or undefined when the listing lacks it
 * @param read.quick whether a quick look read it
 */
function endIfWriterMissed(ctx: PoolContext, run: WriterRun, { seen, quick }: Readonly<{ seen: string | undefined; quick: boolean }>): void {
  const { name } = writerPlace(ctx, run);
  if ((quick ? missedByLook : missedAgain)(ctx, name)) endWriter(ctx, run, `its agent exited: ${seen === undefined ? "its herdr workspace is gone" : "herdr finds no agent in its workspace"}`);
}

/**
 * How a new-ticket run's watch ends once its start dialog is answered: a working run is observed as resumed, an idle or done run ends on its outcome file,
 * a grill run waits for the person, and a run that stopped with no outcome ends.
 * @param ctx the pool
 * @param run the run as the queue holds it
 * @param read the reading of the run's pane
 * @param read.seen its status
 * @param read.quick whether a quick look read it, which ends no run for a missing outcome
 */
async function settleWriterEnd(ctx: PoolContext, run: WriterRun, { seen, quick }: Readonly<{ seen: string; quick: boolean }>): Promise<void> {
  const place = writerPlace(ctx, run);
  if (seen === "working") {
    update(ctx, (queue) => writerResumed(observeWriter(queue, run.id), run.id, ctx.now()));
    return;
  }
  if (stoppedWorking(seen) && existsSync(join(place.dir, OUTCOME_FILE))) return finishWriterOutcome(ctx, run, place);
  if (run.mode === "grill" && stoppedWorking(seen)) update(ctx, (queue) => writerWaiting(queue, run.id, { question: questionOnFile(place.dir), now: ctx.now() }));
  if (!quick && stoppedWithoutOutcome(run, seen)) endWriter(ctx, run, "it stopped without writing an outcome");
}

/**
 * A new-ticket run's outcome file, read once: a check run is finished as a check run, and any other as a writer. Only while the run is not already finishing.
 * @param ctx the pool
 * @param run the run as the queue holds it
 * @param place where the run's files live
 */
function finishWriterOutcome(ctx: PoolContext, run: WriterRun, place: RunPlace): void {
  if (ctx.finishing.has(run.id)) return;
  const outcomePath = join(place.dir, OUTCOME_FILE);
  void (isCheckRun(run.mode) ? finishCheckRun(ctx, run, readFileSync(outcomePath, "utf8")) : finishWriter(ctx, run, { place, text: readFileSync(outcomePath, "utf8") }));
}

/**
 * Why a new-ticket run is over its time, or null while it may run on. A quick run has {@link WRITER_LIMIT_MS} from its start. A grill run waiting for
 * the person has {@link WRITER_ANSWER_WAIT_MS} from when it began to wait; a grill run working has {@link WRITER_GRILL_LIMIT_MS} from its start or its
 * last answer. PURE.
 * @param run the new-ticket run as the queue holds it
 * @param now the time now, in milliseconds
 */
function writerOverdue(run: WriterRun, now: number): string | null {
  if (isCheckRun(run.mode)) return checkRunOverdue(run, now);
  if (run.mode === "quick") return now - (run.startedAt ?? now) > WRITER_LIMIT_MS ? `it did not finish within ${WRITER_LIMIT_MS / 60_000} minutes` : null;
  if (run.waiting !== undefined) return now - run.waiting.since > WRITER_ANSWER_WAIT_MS ? `nobody answered its question for ${WRITER_ANSWER_WAIT_MS / HOUR_MS} hours` : null;
  return now - (run.startedAt ?? now) > WRITER_GRILL_LIMIT_MS ? `it did not finish within ${WRITER_GRILL_LIMIT_MS / 60_000} minutes` : null;
}

function checkRunOverdue(run: WriterRun, now: number): string | null {
  const limit = run.mode === "verify" ? VERIFIER_LIMIT_MS : MIGRATION_LIMIT_MS;
  return now - (run.startedAt ?? now) > limit ? `it did not finish within ${limit / 60_000} minutes` : null;
}

/**
 * The question a grill run's agent asked, from the file the stop hook writes beside its outcome, or the fixed line when the file says none it can read
 * (A11-129). Cut to the length a needs-human reason is, so the card shows what the agent wrote and no more.
 * @param dir the run's folder, where the stop hook writes its question
 */
function questionOnFile(dir: string): string {
  try {
    const { question } = JSON.parse(readFileSync(join(dir, WAITING_FILE), "utf8")) as { question?: unknown };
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
function stoppedWithoutOutcome(run: WriterRun, seen: string): boolean {
  if (run.mode === "grill") return false;
  return seen === "done" || (seen === "idle" && run.seenWorking === true);
}
