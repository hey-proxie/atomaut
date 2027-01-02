/**
 * The board starts a triage run by itself (HEY-675), and only records it: it files, closes and queues nothing.
 *
 * EVERY SWEEP TURN it starts a run when ALL hold: `tickets.triage.enabled` is true, a goal is stated, the queue is not paused, starts are not held back, and held notes nobody has judged are due (`due.ts`). At most one at a time. A run still
 * recorded as under way at the first turn is one the board ended under, and is recorded as interrupted.
 *
 * NEVER WHILE STARTS ARE HELD BACK: the hold is read again before every session and second read (`hold.ts`). Once it holds, none starts, the run is recorded as stopped, and the verdicts already checked are kept.
 */
import { groupHeld } from "../../board-filing/held/held.ts";
import { readAll } from "../../board-filing/route/held-read.ts";
import { idleSlots } from "../../idle-fill/detect.ts";
import { SweepGate } from "../../operator/sweep-gate.ts";
import { record } from "../../queue-store/triage-record.ts";
import type { TriageSettings } from "../../settings/index.types.ts";
import { dueReason, waitingIn } from "./due.ts";
import { isNothingStarted } from "./hold.ts";
import { recordedRun } from "./recorded-run.ts";
import type { Said, TriageSweep, TriageSweepDependencies } from "./sweep.types.ts";

/**
 * The sweep over `dependencies`.
 * @param dependencies what the sweep needs of the board
 */
export function triageSweep(dependencies: TriageSweepDependencies): TriageSweep {
  const gate = new SweepGate();
  const said = new Set<Said>();
  return () => gate.runAlone(undefined, () => turn(dependencies, said));
}

async function turn(dependencies: TriageSweepDependencies, said: Set<Said>): Promise<void> {
  if (!said.has("interrupted")) await closeInterrupted(dependencies);
  said.add("interrupted");
  const settings = dependencies.settings();
  if (settings === undefined || !settings.enabled) return;
  if (settings.goal === "") sayNoGoal(dependencies, said);
  else {
    said.delete("no-goal");
    if (!isNothingStarted(dependencies)) await runWhenDue(dependencies, settings);
  }
}

function sayNoGoal({ log }: TriageSweepDependencies, said: Set<Said>): void {
  if (!said.has("no-goal")) log("triage: on, but no goal is stated (tickets.triage.goal), so no run starts");
  said.add("no-goal");
}

async function closeInterrupted({ stateDir, now, log }: TriageSweepDependencies): Promise<void> {
  const interrupted = await record.interruptRuns({ stateDir }, now());
  if (interrupted > 0) log(`triage: ${interrupted} run the board ended under is recorded as interrupted; it changed nothing`);
}

/** Starts a run over the waiting notes when one is due by `settings`, reading the board through `dependencies`. */
async function runWhenDue(dependencies: TriageSweepDependencies, settings: TriageSettings): Promise<void> {
  const { stateDir, now } = dependencies;
  const kept = await record.triageRecord({ stateDir });
  if (kept === null) return;
  const { entries, held } = readAll(stateDir);
  const { fresh, unsettled, stale } = waitingIn(groupHeld(held), kept.verdicts);
  await record.dropVerdicts({ stateDir }, stale);
  const at = now();
  const due = dueReason({ fresh, entries, settings, now: at, lastRun: kept.lastRun, idle: idleNow(dependencies, at) });
  if (due !== null) await recordedRun(dependencies, { settings, at, due, groups: [...fresh, ...unsettled] });
}

function idleNow({ queue, load }: TriageSweepDependencies, now: number): number {
  return idleSlots({ queue: queue(), ...load(), now });
}
