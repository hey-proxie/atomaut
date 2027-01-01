/**
 * One triage run of the board (HEY-675): recorded as started, run over its groups, and recorded with how it ended. It files, closes and queues nothing.
 */
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { levelLine } from "../../lib/text/level-line.ts";
import { readAll } from "../board-filing/route/held-read.ts";
import { record } from "../queue-store/triage-record.ts";
import type { TriageRun } from "../queue-store/triage-runs.types.ts";
import { heldNotesOf } from "./held-notes.ts";
import { heldBack, holdOf } from "./hold.ts";
import type { Hold } from "./hold.types.ts";
import { runTriage } from "./run.ts";
import { foundIn, keptVerdicts } from "./run-found.ts";
import type { EndedRun, FailedRun, Judged, ResultAsk, Started, TriageSweepDependencies } from "./sweep.types.ts";
import type { TriageResult } from "./triage.types.ts";

const NOTHING: TriageResult = { verdicts: [], unjudged: [], closing: [], failures: [], groups: [], refused: [], usd: 0, readerTokens: 0 };

/**
 * Whether the board starts nothing now: its queue is paused, or an allowance, a login or the host's load holds starts back.
 * @param dependencies what reads the queue and the hold
 */
export const isNothingStarted = (dependencies: TriageSweepDependencies): boolean => dependencies.queue().paused || dependencies.held();

/**
 * Records the run `started` names, runs it, and records how it ended.
 * @param dependencies what the run needs of the board
 * @param started its settings, its start, why it is due and its groups
 */
export async function recordedRun(dependencies: TriageSweepDependencies, started: Started): Promise<void> {
  const { at, due, groups } = started;
  const run: TriageRun = { at, state: "running", due, notes: groups.length };
  await record.recordTriage({ stateDir: dependencies.stateDir }, run);
  dependencies.log(`triage: started over ${groups.length} notes: ${due}`);
  const hold = holdOf(() => isNothingStarted(dependencies));
  const judged = await attemptAsync(() => judge(dependencies, started, hold));
  if (judged.ok) await recordEnd(dependencies, run, { judged: judged.value, wasHit: hold.wasHit() });
  else await recordFailure(dependencies, run, { reason: messageOf(judged.error), wasHit: hold.wasHit() });
}

async function recordFailure({ stateDir, now, log }: TriageSweepDependencies, run: TriageRun, { reason, wasHit }: FailedRun): Promise<void> {
  const state = wasHit ? "stopped" : "failed";
  await record.recordTriage({ stateDir }, { ...run, state, endedAt: now(), reason });
  log(levelLine(`triage: run ${state}: ${reason}`, wasHit ? "info" : "error"));
}

async function recordEnd({ stateDir, now, log }: TriageSweepDependencies, run: TriageRun, { judged: { found, verdicts }, wasHit }: EndedRun): Promise<void> {
  const state = wasHit ? "stopped" : "done";
  await record.recordTriage({ stateDir }, { ...run, state, endedAt: now(), found }, verdicts);
  for (const failure of found.failures) log(levelLine(`triage: failed: ${failure}`, "error"));
  log(`triage: run ended (${state}): would file ${found.groups.length} tickets and close ${found.closing.length} notes, ${found.left} left held, $${found.usd.toFixed(2)}, second reader ${found.readerTokens ?? "unknown"} tokens; nothing was changed`);
}

/** The run over the `groups` of a started run, under its `settings`, started `at`: what it found and the verdicts to keep. It reads the notes through `dependencies` and asks nothing once `hold` is found held. */
async function judge(dependencies: TriageSweepDependencies, { settings, at, groups }: Started, hold: Hold): Promise<Judged> {
  const { stateDir, now, queue } = dependencies;
  const { notes, unreadable } = await heldNotesOf({ stateDir, now, queue }, groups, readAll(stateDir).entries);
  const result = notes.length === 0 ? NOTHING : await resultOf(dependencies, { settings, notes, hold });
  return { found: foundIn(result, groups.length), verdicts: keptVerdicts({ at, groups, notes, unreadable, result }) };
}

async function resultOf(dependencies: TriageSweepDependencies, { settings, notes, hold }: ResultAsk): Promise<TriageResult> {
  const { repositories, merged, failures } = await dependencies.code();
  if (repositories.length === 0) throw new Error(`no clone of the board could be read: ${failures.join("; ") || "it names none"}`);
  const openTickets = await dependencies.openTickets();
  const ask = { notes, goal: settings.goal, repositories, merged, openTickets, maxUsd: settings.maxUsd };
  const result = await runTriage(ask, heldBack(dependencies.seams(), hold));
  return { ...result, failures: [...failures, ...result.failures] };
}
