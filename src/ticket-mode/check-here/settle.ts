/** How a run of a check for another ticket ends (HEY-580): its result is made from its transcript and kept, whether it ended on an outcome or not. */
// @ts-check
import { readFile } from "node:fs/promises";
import { hostname } from "node:os";

import { attemptAsync } from "../../lib/attempt.ts";
import { closeWorkspaceLater } from "../pool/pool-close.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { forgetRun, isWriterAgentRunning, log, messageOf, update, writerPlace } from "../pool/pool-state.ts";
import { findFolderSession, findTranscript } from "../pool/pool-transcripts.ts";
import { underWayStillReported } from "../pool/work-under-way.ts";
import { endWriter } from "../pool-tracker/pool-board-runs.ts";
import type { WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import { writerEnded, writerOf } from "../queue-store/queue.ts";
import { parseWriterOutcome } from "../run-filing/writer.ts";
import { writerDirectory, writerFolder } from "../ticket-source/ticket-paths.ts";
import type { BashCall, Ending, HereCall, HereFile, HereOutcome, HereResult } from "./check-here.types.ts";
import { judgementOf } from "./judgement.ts";
import { changeHereCalls, checksHerePath, loadHereCalls } from "./store.ts";
import { resultText } from "./text.ts";
import { bashCallsOf, keptOutputsOf } from "./transcript.ts";

/** The minutes a run has when none are given. */
export const HERE_DEFAULT_MINUTES = 10;

const readOnce = new WeakSet<PoolContext>();

/**
 * Finish a run that wrote its outcome at `outcomePath`: one the contract refuses ends it failed, and {@link settleHereRuns} then says it did not run. Its caller does not wait.
 * @param context the pool
 * @param run the run that ended
 * @param outcomePath the outcome file
 */
export function finishHereRun(context: PoolContext, run: WriterRun, outcomePath: string): Promise<void> {
  context.finishing.add(run.id);
  return underWayStillReported(context, `the end of the check run ${run.id}`, finishAndSettle(context, run, outcomePath));
}

/** Finish the `run` of the pool `context` on the outcome at `outcomePath`, then settle: one whose outcome was refused is told `not run` at once. */
async function finishAndSettle(context: PoolContext, run: WriterRun, outcomePath: string): Promise<void> {
  await finish(context, run, outcomePath);
  await settle(context);
}

/** Finish the `run` of the pool `context`, held as finishing until this ends, on the outcome at `outcomePath`. */
async function finish(context: PoolContext, run: WriterRun, outcomePath: string): Promise<void> {
  try {
    await applyOutcome(context, run, await readFile(outcomePath, "utf8"));
  } catch (error) {
    endWriter(context, run, messageOf(error).split("\n", 1)[0]);
  } finally {
    context.finishing.delete(run.id);
  }
}

/** Act on the outcome file's `text` of the `run` of the pool `context`. */
async function applyOutcome(context: PoolContext, run: WriterRun, text: string): Promise<void> {
  const outcome = parseWriterOutcome(text, run.mode);
  if (typeof outcome === "string") return endWriter(context, run, outcome);
  if (outcome.kind !== "here" || !isWriterAgentRunning(context, run.id)) return;
  await keepOutcome(context, run, outcome.outcome);
  if (isWriterAgentRunning(context, run.id)) closeHereRun(context, run);
}

/** Keep the result of the `run` of the pool `context` that ended on `outcome`. */
async function keepOutcome(context: PoolContext, run: WriterRun, outcome: HereOutcome): Promise<void> {
  const { calls } = await loadHereCalls(checksHerePath(context.settings.stateDir));
  const call = calls.find((each) => each.id === run.id);
  if (call !== undefined) await keepResult(context, call, { run, outcome, boardReason: "" });
}

/** Close the workspace of a finished `run` of the pool `context`, and record its end. */
function closeHereRun(context: PoolContext, run: WriterRun): void {
  if (run.workspace) closeWorkspaceLater(context, run.workspace);
  forgetRun(context, writerPlace(context, run).name);
  update(context, (queue) => writerEnded(queue, run.id, { ended: { tickets: [] }, now: context.now() }));
}

/**
 * Settle `not run` every call with no result whose run is finished or gone: it failed to start, was stopped, ran over its time, or was lost in an update or a restart. A calls file that cannot be read is said in the log. Its caller does not wait: a pass of the pool is not held by the read.
 * @param context the pool
 */
export function settleHereRuns(context: PoolContext): void {
  if (hasNothingToSettle(context)) return;
  void underWayStillReported(context, "the settling of the checks run here", settle(context));
}

/** Whether the pool `context` holds no run of `check_here`, and has read once that no kept call lacks a result: a call lost in an update or a restart is found by that first read. */
function hasNothingToSettle(context: PoolContext): boolean {
  return readOnce.has(context) && holdsNoRun(context);
}

/** Whether the board of the pool `context` holds no run of `check_here`. */
function holdsNoRun(context: PoolContext): boolean {
  return (context.store.get().writers ?? []).every((run) => run.mode !== "here");
}

/** Settle the lost calls of the pool `context`, and say in its log that they could not be. */
async function settle(context: PoolContext): Promise<void> {
  const wasIdle = holdsNoRun(context);
  const settled = await attemptAsync(() => settleLost(context));
  if (wasIdle && settled.ok) readOnce.add(context);
  else readOnce.delete(context);
  if (!settled.ok) log(`the checks run here could not be settled: ${messageOf(settled.error).split("\n", 1)[0]}`);
}

/** Settle each call of the pool `context` whose run ended without giving it a result. */
async function settleLost(context: PoolContext): Promise<void> {
  const { calls } = await loadHereCalls(checksHerePath(context.settings.stateDir));
  const open = calls.filter((each) => each.result === undefined);
  for (const call of open) await settleOne(context, call);
}

/** Settle `call` when its run on the pool `context` is over. */
async function settleOne(context: PoolContext, call: HereCall): Promise<void> {
  const run = writerOf(context.store.get(), call.id);
  if (run !== undefined && run.phase !== "finished") return;
  const why = run === undefined ? "it is no longer on the board" : run.failure ?? "it wrote none";
  await keepResult(context, call, { run, outcome: null, boardReason: `the run ended with no outcome: ${why}` });
}

/** Make the result of `call` of the pool `context` from how its run ended (`ending`), and keep it. */
async function keepResult(context: PoolContext, call: HereCall, ending: Ending): Promise<void> {
  const result = await resultOf(context, call, ending);
  const isStoppedSince = (): boolean => ending.outcome !== null && !isWriterAgentRunning(context, call.id);
  await changeHereCalls(checksHerePath(context.settings.stateDir), (file) => (isStoppedSince() ? file : withResult(file, call.id, result)));
}

/** The `file` with `result` on the call `id`, unless it has one: the first result of a call stands. PURE. */
function withResult(file: HereFile, id: string, result: HereResult): HereFile {
  return { calls: file.calls.map((each) => (each.id === id && each.result === undefined ? { ...each, result } : each)) };
}

/** The result of `call` on the pool `context`, whose run ended as `ending` says. */
async function resultOf(context: PoolContext, call: HereCall, ending: Ending): Promise<HereResult> {
  const { run, outcome, boardReason } = ending;
  const endedAt = context.now();
  const calls = await transcriptCalls(context, call.id);
  const judgement = judgementOf({ outcome, calls, boardReason, runDirectory: writerDirectory(context.settings, call.id) });
  const facts = { ...judgement, from: call.from, host: hostname(), release: run?.toolVersion ?? "checkout", runKey: call.id, startedAt: run?.startedAt, endedAt };
  return { verdict: judgement.verdict, text: resultText(facts), endedAt };
}

/** The Bash calls of the run `id` of the pool `context`, from the transcript Claude Code filed for its folder; null when there is none to read. */
async function transcriptCalls(context: PoolContext, id: string): Promise<BashCall[] | null> {
  const session = findFolderSession(context.transcripts, writerFolder(context.settings, id));
  const file = session === null ? null : findTranscript(context.transcripts, session);
  const text = file === null ? null : await textOrNull(file);
  if (text === null) return null;
  const kept = new Map(await Promise.all(keptOutputsOf(text).map(async (path) => [path, await textOrNull(path)] as const)));
  return bashCallsOf(text, (path) => kept.get(path) ?? null);
}

/** What the file at `path` holds, or null when it cannot be read. */
async function textOrNull(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return null;
  }
}
