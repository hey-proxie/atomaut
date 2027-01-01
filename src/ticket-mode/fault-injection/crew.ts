// @ts-check
/** The scripted workers of a scenario: when each starts a turn, how it ends it, and what a fault does to them. */
import type { FixtureInstance } from "./fixture-instance.ts";
import type { Crew, CrewWorkers, WorkerEnd, WorkerState } from "./scenarios.types.ts";

/** The `checked` outcome a scripted worker ends with unless the scenario gives it another: nothing to change, so its run is settled once the board reads it. */
const CHECKED = { kind: "checked", reason: "fault-injection fixture: the scripted worker looked and found nothing to change" } as const;

/**
 * The crew of the runs of `fixture`.
 * @param fixture the fixture instance the workers work on
 * @param keys the tickets they serve
 */
export function crewOf(fixture: FixtureInstance, keys: readonly string[]): Crew {
  const workers: CrewWorkers = { fixture, keys, states: new Map<string, WorkerState>(), outcomes: new Map<string, WorkerEnd>(), provider: { isDown: false }, unanswered: new Map<string, number>() };
  return {
    step: () => stepRuns(workers),
    interrupt: () => interruptWorkers(workers),
    wedge: (key) => wedgeWorker(workers, key),
    endWith: (key, outcome) => endWorkerWith(workers, key, outcome),
    providerGoesDown: () => { workers.provider.isDown = true; },
    providerComesBack: () => { workers.provider.isDown = false; },
  };
}

function stepRuns(workers: CrewWorkers): void {
  const prompted = new Set(workers.fixture.prompted());
  for (const key of workers.keys) stepOne(workers, key, prompted);
}

function stepOne(workers: CrewWorkers, key: string, prompted: ReadonlySet<string>): void {
  const entry = workers.fixture.entry(key);
  if (entry?.pane === undefined || entry.phase === "finished") return;
  const state = workers.states.get(entry.pane) ?? "fresh";
  if (isWorkNeeded(key, state, prompted) || isToldAgain(workers, key, state)) startTurnOf(workers, key, entry.pane);
  else if (state === "working") endTurnOf(workers, key, entry.pane);
}

function startTurnOf(workers: CrewWorkers, key: string, pane: string): void {
  workers.fixture.working(key);
  if (!isPlanning(workers, key)) workers.fixture.commit(key);
  workers.states.set(pane, "working");
}

/** Whether the run of `key` in the fixture of `workers` is a planner's: it has its plan to write, and commits nothing. */
const isPlanning = (workers: CrewWorkers, key: string): boolean => workers.fixture.entry(key)?.plan !== undefined;

/**
 * Whether an unanswered worker has been prompted since its turn failed.
 * @param workers the crew, and the fixture it works on
 * @param key the worker's ticket
 * @param state what the worker is doing
 */
const isToldAgain = (workers: CrewWorkers, key: string, state: WorkerState): boolean => state === "unanswered" && workers.fixture.promptCount(key) > (workers.unanswered.get(key) ?? 0);

/**
 * The working worker's turn ends: unanswered while the provider is down, else answered.
 * @param workers the crew
 * @param key the worker's ticket
 * @param pane the worker's pane
 */
function endTurnOf(workers: CrewWorkers, key: string, pane: string): void {
  if (workers.provider.isDown) failTurnOf(workers, key, pane);
  else answerTurnOf(workers, key, pane);
}

function failTurnOf(workers: CrewWorkers, key: string, pane: string): void {
  workers.unanswered.set(key, workers.fixture.promptCount(key));
  workers.fixture.modelFails(key);
  workers.states.set(pane, "unanswered");
}

/**
 * The turn ends: a planner's with its plan written, a worker's on its outcome, with what is wrong with its pull request fixed first when this is a round.
 * @param workers the crew
 * @param key the worker's ticket
 * @param pane the worker's pane
 */
function answerTurnOf(workers: CrewWorkers, key: string, pane: string): void {
  workers.fixture.modelAnswers(key);
  if (isPlanning(workers, key)) workers.fixture.plan(key);
  else workOn(workers, key);
  workers.states.set(pane, "done");
}

function workOn(workers: CrewWorkers, key: string): void {
  if (workers.fixture.entry(key)?.rounds !== undefined) workers.fixture.pulls.pushFix(key);
  const end = workers.outcomes.get(key) ?? CHECKED;
  workers.fixture.finish(key, typeof end === "function" ? end() : end);
}

function isWorkNeeded(key: string, state: WorkerState, prompted: ReadonlySet<string>): boolean {
  return state === "fresh" || (state === "interrupted" && prompted.has(key));
}

function interruptWorkers(workers: CrewWorkers): void {
  for (const [pane, state] of workers.states) if (state === "working") workers.states.set(pane, "interrupted");
}

function wedgeWorker(workers: CrewWorkers, key: string): void {
  const pane = workers.fixture.entry(key)?.pane;
  if (pane !== undefined) workers.states.set(pane, "wedged");
}

function endWorkerWith(workers: CrewWorkers, key: string, outcome: WorkerEnd): void {
  workers.outcomes.set(key, outcome);
}
