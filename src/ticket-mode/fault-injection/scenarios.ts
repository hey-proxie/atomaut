// @ts-check
// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- each scenario runs on a fixture instance of in-memory fakes (`fixture-instance.ts`); nothing is spawned and no account is reached
import { verdicts, type RunVerdict, type ScenarioResult } from "./stuck-runs.ts";
import { fixtureInstance, type FixtureInstance } from "./fixture-instance.ts";
import { QUEUE_ACTOR, readyPr } from "./fault-pulls.ts";

/** How often the board passes in a scenario: its own pass is a few seconds, and thirty keeps a scenario short without skipping a rule's window. */
export const PASS_MS = 30_000;

/**
 * The longest a scenario waits, on the fixture's clock, for its runs to finish once its faults are over: past every back-off the board has.
 * It is longer than every back-off and stall rule of the board: the longest, the third recovery of a crashed run, is two hours.
 */
export const SETTLE_MS = 4 * 3_600_000;

/** The tickets every scenario queues: two, so a fault that reaches one run and not the other shows. */
export const KEYS = ["FIX-1", "FIX-2"] as const;

/** Where a run's scripted worker is: not started yet, at work, interrupted by herdr's restart, done with its turn, or wedged (it never moves again). */
type WorkerState = "fresh" | "working" | "interrupted" | "done" | "wedged";

/** The `checked` outcome a scripted worker ends with unless the scenario gives it another: nothing to change, so its run is settled once the board reads it. */
const CHECKED = { kind: "checked", reason: "fault-injection fixture: the scripted worker looked and found nothing to change" } as const;

/** The scripted workers of one fixture, by pane, so a run started again in a new pane gets a fresh worker. */
export type Crew = Readonly<{
  /** Every run's worker takes one step for what the board did in the last pass. */
  step: () => void;
  /** herdr restored every pane: each worker that was at work is interrupted, and carries on only once the board prompts it. */
  interrupt: () => void;
  /** The worker of `key`'s current pane never moves again: its agent stays as herdr last listed it, and it writes nothing. */
  wedge: (key: string) => void;
  /** `key`'s worker ends its turn with `outcome` in place of `checked`. */
  endWith: (key: string, outcome: Readonly<Record<string, unknown>>) => void;
}>;

/**
 * Whether every run of the fixture has finished and every pull request it opened has merged.
 * @param fixture the fixture instance whose runs and pull requests are read
 */
const allSettled = (fixture: FixtureInstance): boolean => fixture.queue().entries.every((entry) => entry.phase === "finished") && fixture.pulls.allMerged();

/**
 * Passes for `ms` of the fixture's clock, as the board runs while a fault is on; the workers step after each when `crew` is given, and are gone (herdr's server with them) when it is not.
 * @param fixture the fixture instance to pass
 * @param ms how much of the fixture's clock to pass
 * @param crew the scripted workers, or none once herdr's server is gone
 */
async function passFor(fixture: FixtureInstance, ms: number, crew?: Crew): Promise<void> {
  const until = fixture.now() + ms;
  while (fixture.now() < until) {
    await fixture.pass(PASS_MS);
    crew?.step();
  }
}

/** One fault-injection scenario: its name, the faults it injects in words, and what it does to a fixture instance once its runs are queued. */
export type Scenario = Readonly<{ name: string; faults: string; inject: (fixture: FixtureInstance, crew: Crew) => Promise<void> }>;

/** How long Linear answers 5xx in its scenario: through the start of both runs and both of the board's quick retries (30 s, then 2 min). */
const LINEAR_DOWN_MS = 5 * 60_000;

/** How long herdr's server is gone in its scenario before its service brings it back. */
const HERDR_DOWN_MS = 2 * 60_000;

/**
 * Opens a pull request for each run, which its worker ends with as `ready-pr`; answers their addresses in the order of `KEYS`.
 * @param fixture the fixture instance the pull requests are opened on
 * @param crew the scripted workers, told what each run ends with
 */
function openPulls(fixture: FixtureInstance, crew: Crew): string[] {
  return KEYS.map((key) => {
    const url = fixture.pulls.open(key, fixture.now());
    crew.endWith(key, readyPr(url));
    return url;
  });
}

/** The account a person removes a pull request from the merge queue as, in its scenario. */
const MAINTAINER = "fixture-maintainer";

/** The scenarios, in the order the command runs them. */
export const SCENARIOS: readonly Scenario[] = [
  {
    name: "linear-5xx",
    faults: `Linear answers 503 to every call for the first ${LINEAR_DOWN_MS / 60_000} minutes, while both runs start`,
    inject: async (fixture, crew) => {
      fixture.linearGoesDown();
      await fixture.pass();
      crew.step();
      await passFor(fixture, LINEAR_DOWN_MS, crew);
      fixture.linearComesBack();
    },
  },
  {
    name: "herdr-killed",
    faults: `herdr's server is killed while both runs work, and its service brings it back ${HERDR_DOWN_MS / 60_000} minutes later with every pane interrupted`,
    inject: async (fixture, crew) => {
      await fixture.pass();
      crew.step();
      await fixture.pass(PASS_MS);
      fixture.killHerdr();
      await passFor(fixture, HERDR_DOWN_MS);
      fixture.restartHerdr();
      crew.interrupt();
    },
  },
  {
    name: "check-cancelled",
    faults: "each run's approved, armed pull request is held BLOCKED by a cancelled run of its required check: FIX-1's rerun goes green, every run of FIX-2's is cancelled",
    inject: async (fixture, crew) => {
      const [once, always] = openPulls(fixture, crew);
      fixture.pulls.cancelCheck(once, "once");
      fixture.pulls.cancelCheck(always, "always");
    },
  },
  {
    name: "merge-queue-ejection",
    faults: "each run's approved pull request is removed from the merge queue: FIX-1's for a registry error in the merge_group run's install, FIX-2's by a person",
    inject: async (fixture, crew) => {
      const [registry, person] = openPulls(fixture, crew);
      fixture.pulls.eject(registry, { reason: "failed_checks", actor: QUEUE_ACTOR }, fixture.now());
      fixture.pulls.eject(person, { reason: "manual", actor: MAINTAINER }, fixture.now());
    },
  },
  {
    name: "update-during-run",
    faults: "an update restarts the instance while it opens FIX-2's workspace, with FIX-1's worker at work",
    inject: async (fixture, crew) => {
      fixture.restartOnStart(KEYS[1]);
      await fixture.pass();
      crew.step();
      await fixture.restart();
    },
  },
];

/** Runs `scenario` on a fixture instance of its own, which is removed afterwards whatever happens, and reads every run as its card shows it. */
export async function runScenario(scenario: Scenario): Promise<ScenarioResult> {
  const fixture = fixtureInstance({ keys: KEYS });
  try {
    const { value: runs, journal } = await journalDuring(() => runAndRead(fixture, scenario));
    return { name: scenario.name, faults: scenario.faults, runs, journal };
  } finally {
    fixture.dispose();
  }
}

/**
 * Injects the scenario's faults into `fixture`, lets its runs settle, and reads every run as its card shows it.
 * @param fixture the fixture instance the scenario runs on
 * @param scenario the scenario to run
 */
async function runAndRead(fixture: FixtureInstance, scenario: Scenario): Promise<RunVerdict[]> {
  const crew = crewOf(fixture);
  await scenario.inject(fixture, crew);
  await settle(fixture, crew);
  return verdicts(fixture.queue(), fixture.now());
}

/**
 * What the process writes to stderr while `run` runs, kept as lines and not written; stderr is put back however `run` ends.
 * The pool writes its journal to stderr; the lines are kept on the result, so the report can quote what the board said of a stuck run, and the command's own output is the report alone.
 * @param run the work whose stderr is kept
 */
async function journalDuring<T>(run: () => Promise<T>): Promise<Readonly<{ value: T; journal: string[] }>> {
  const journal: string[] = [];
  const write = keepStderrLines(journal);
  try {
    return { value: await run(), journal };
  } finally {
    process.stderr.write = write;
  }
}

/**
 * Replaces the write of stderr with one that adds its lines to `journal`, and returns the write it replaced.
 * @param journal the lines kept so far, which the written lines are added to
 */
function keepStderrLines(journal: string[]): typeof process.stderr.write {
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array) => {
    journal.push(...String(chunk).split("\n").filter((line) => line !== ""));
    return true;
  }) as typeof process.stderr.write;
  return write;
}

/**
 * Passes, each followed by the workers' step, until every run has finished and every pull request has merged, or `SETTLE_MS` has gone by.
 * @param fixture the fixture instance to pass
 * @param crew the scripted workers, which step after each pass
 */
async function settle(fixture: FixtureInstance, crew: Crew): Promise<void> {
  const until = fixture.now() + SETTLE_MS;
  while (!allSettled(fixture) && fixture.now() < until) {
    await fixture.pass(PASS_MS);
    crew.step();
  }
}

/** The crew of `fixture`'s runs. */
function crewOf(fixture: FixtureInstance): Crew {
  const workers: CrewWorkers = { fixture, states: new Map<string, WorkerState>(), outcomes: new Map<string, Readonly<Record<string, unknown>>>() };
  return {
    step: () => stepRuns(workers),
    interrupt: () => interruptWorkers(workers),
    wedge: (key) => wedgeWorker(workers, key),
    endWith: (key, outcome) => endWorkerWith(workers, key, outcome),
  };
}

/** The crew's state: the fixture it works on, each pane's worker state, and the outcome each run's worker ends with. */
type CrewWorkers = Readonly<{ fixture: FixtureInstance; states: Map<string, WorkerState>; outcomes: Map<string, Readonly<Record<string, unknown>>> }>;

function stepRuns(workers: CrewWorkers): void {
  const prompted = new Set(workers.fixture.prompted());
  for (const key of KEYS) stepOne(workers, key, prompted);
}

function stepOne(workers: CrewWorkers, key: string, prompted: ReadonlySet<string>): void {
  const entry = workers.fixture.entry(key);
  if (entry?.pane === undefined || entry.phase === "finished") return;
  const state = workers.states.get(entry.pane) ?? "fresh";
  if (needsWorking(key, state, prompted)) {
    workers.fixture.working(key);
    workers.states.set(entry.pane, "working");
  } else if (state === "working") {
    workers.fixture.finish(key, workers.outcomes.get(key) ?? CHECKED);
    workers.states.set(entry.pane, "done");
  }
}

function needsWorking(key: string, state: WorkerState, prompted: ReadonlySet<string>): boolean {
  return state === "fresh" || (state === "interrupted" && prompted.has(key));
}

function interruptWorkers(workers: CrewWorkers): void {
  for (const [pane, state] of workers.states) if (state === "working") workers.states.set(pane, "interrupted");
}

function wedgeWorker(workers: CrewWorkers, key: string): void {
  const pane = workers.fixture.entry(key)?.pane;
  if (pane !== undefined) workers.states.set(pane, "wedged");
}

function endWorkerWith(workers: CrewWorkers, key: string, outcome: Readonly<Record<string, unknown>>): void {
  workers.outcomes.set(key, outcome);
}
