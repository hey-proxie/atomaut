/**
 * The board starts a triage run by itself (HEY-675). It records what the run found, and acts on it only when `tickets.triage.act` is on.
 *
 * EVERY SWEEP TURN it starts a run when ALL hold: `tickets.triage.enabled` is true, a goal is stated, the queue is not paused, starts are not held back, and held notes nobody has judged, or unsure ones with a second try to come, are due (`due.ts`). With none due and `act` on, a run that judges nothing does what an earlier one left undone. At most one at a time. A run still
 * recorded as under way at the first turn is one the board ended under, and is recorded as interrupted.
 *
 * NEVER WHILE STARTS ARE HELD BACK: the hold is read again before every session and second read (`hold.ts`). Once it holds, none starts, the run is recorded as stopped, and the verdicts already checked are kept.
 */
import { groupHeld } from "../../board-filing/held/held.ts";
import type { HeldGroup } from "../../board-filing/held/held.types.ts";
import { readAll } from "../../board-filing/route/held-read.ts";
import { idleSlots } from "../../idle-fill/detect.ts";
import { SweepGate } from "../../operator/sweep-gate.ts";
import { record } from "../../queue-store/triage-record.ts";
import type { TriageSettings } from "../../settings/index.types.ts";
import type { Now } from "./act.types.ts";
import { dueReason, isRested, waitingIn } from "./due.ts";
import type { Waiting, WaitingAsk } from "./due.types.ts";
import { isNothingStarted } from "./hold.ts";
import { leftUndone } from "./pending.ts";
import { recordedRun } from "./recorded-run.ts";
import { standingOf } from "./standing.ts";
import type { Said, Started,TriageSweep, TriageSweepDependencies } from "./sweep.types.ts";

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

/** Starts a run over the waiting notes when one is due by `settings`, reading the board through `dependencies`; with none due, acts on what an earlier run left. */
async function runWhenDue(dependencies: TriageSweepDependencies, settings: TriageSettings): Promise<void> {
  const { stateDir, now } = dependencies;
  const kept = await record.triageRecord({ stateDir });
  if (kept === null) return;
  const { entries, held } = readAll(stateDir);
  const groups = groupHeld(held);
  const waiting = await waitingNow(stateDir, groups, { verdicts: kept.verdicts, at: now() });
  const at = now();
  const due = dueReason({ waiting: [...waiting.fresh, ...waiting.retrying], entries, settings, now: at, lastRun: kept.lastRun, idle: idleNow(dependencies, at) });
  if (due !== null) await recordedRun(dependencies, startedOver(waiting, { settings, at, due }));
  else if (settings.act && isRested(kept.lastRun, at, settings.minHoursBetween)) await actAlone(dependencies, settings, { standing: standingOf(kept.verdicts, groups), filings: kept.filings });
}

/** What waits of the held `groups` at `at`, with those of `verdicts` that no longer stand dropped from the record in `stateDirectory`. */
async function waitingNow(stateDirectory: string, groups: readonly HeldGroup[], { verdicts, at }: WaitingAsk): Promise<Waiting> {
  const waiting = waitingIn(groups, verdicts, at);
  await record.dropVerdicts({ stateDir: stateDirectory }, waiting.stale);
  return waiting;
}

const startedOver = ({ fresh, unsettled, retrying }: Waiting, start: Pick<Started, "settings" | "at" | "due">): Started =>
  ({ ...start, groups: [...fresh, ...unsettled, ...retrying], retrying: new Set(retrying.map(({ id }) => id)) });

/** A run that judges nothing, when an earlier one `left` something the board reached through `dependencies` can do now under `settings`. */
async function actAlone(dependencies: TriageSweepDependencies, settings: TriageSettings, left: Now): Promise<void> {
  const at = dependencies.now();
  const due = leftUndone({ ...left, settings, now: at, queue: dependencies.queue(), room: dependencies.room() });
  if (due !== null) await recordedRun(dependencies, { settings, at, due, groups: [], retrying: new Set() });
}

function idleNow({ queue, load }: TriageSweepDependencies, now: number): number {
  return idleSlots({ queue: queue(), ...load(), now });
}
