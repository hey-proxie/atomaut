// @ts-check
import { FEEDBACK_MS, TRACKER_MS } from "../server.ts";
import { crewOf } from "./crew.ts";
import { QUEUE_ACTOR, readyPr } from "./fault-pulls.ts";
import { type FixtureInstance, fixtureInstance } from "./fixture-instance.ts";
import { brokenInvariants } from "./invariants.ts";
import { observedOf } from "./observed.ts";
import type { AsyncWork, Crew, JournaledValue, Scenario, WorkerEnd } from "./scenarios.types.ts";
import { verdicts } from "./stuck-runs.ts";
import type { RunVerdict, ScenarioResult } from "./stuck-runs.types.ts";

/** How often the board passes in a scenario: its own pass is a few seconds, and thirty keeps a scenario short without skipping a rule's window. */
export const PASS_MS = 30_000;

/**
 * The longest a scenario waits, on the fixture's clock, for its runs to finish once its faults are over: past every back-off the board has.
 * It is longer than every back-off and stall rule of the board: the longest, the third recovery of a crashed run, is two hours.
 */
export const SETTLE_MS = 4 * 3_600_000;

/** The tickets every scenario queues: two, so a fault that reaches one run and not the other shows. */
export const KEYS = ["FIX-1", "FIX-2"] as const;

/**
 * Whether every run of the fixture has finished and every pull request it opened has merged.
 * @param fixture the fixture instance whose runs and pull requests are read
 */
const isAllSettled = (fixture: FixtureInstance): boolean => fixture.queue().entries.every((entry) => entry.phase === "finished") && fixture.pulls.allMerged();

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

/** How the worker of `key`, on `fixture`, ends each turn: its first opens a pull request whose required check is red, and every one answers with it. */
function redPullOf(fixture: FixtureInstance, key: string): WorkerEnd {
  let url: string | undefined;
  return () => {
    if (url === undefined) {
      url = fixture.pulls.open(key, fixture.now());
      fixture.pulls.failCheck(url, fixture.now());
    }
    return readyPr(url);
  };
}

/** The account a person removes a pull request from the merge queue as, in its scenario. */
const MAINTAINER = "fixture-maintainer";

/** How long the model provider does not answer in its scenario: past the board's first two waits, and into its third. */
const PROVIDER_DOWN_MS = 20 * 60_000;

/** How long after a worker dies the scenario passes before a person presses Retry: the board needs a few passes to find it gone. */
const CRASH_SEEN_MS = 2 * 60_000;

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
  {
    name: "worker-crash",
    faults: "FIX-1's worker dies at work, with a commit made, and a person presses Retry once its card says so",
    inject: async (fixture, crew) => {
      await fixture.pass();
      crew.step();
      crew.wedge(KEYS[0]);
      fixture.killWorker(KEYS[0]);
      await passFor(fixture, CRASH_SEEN_MS, crew);
      await fixture.pool().retry(KEYS[0]);
    },
  },
  {
    name: "provider-outage",
    faults: `the model provider does not answer either run's turns for ${PROVIDER_DOWN_MS / 60_000} minutes`,
    inject: async (fixture, crew) => {
      await fixture.pass();
      crew.step();
      crew.providerGoesDown();
      await passFor(fixture, PROVIDER_DOWN_MS, crew);
      crew.providerComesBack();
    },
  },
  {
    name: "merge-conflict",
    faults: "the base moves under FIX-1's approved pull request before the board reads it, so it conflicts and the board cannot merge the base itself",
    inject: async (fixture, crew) => {
      const [first] = openPulls(fixture, crew);
      fixture.pulls.conflict(first);
    },
  },
  {
    name: "queue-to-closure",
    faults: "none in the machinery: each ticket is planned first, its worker opens a pull request whose required check is red, and the board's round fixes it",
    planFirst: true,
    inject: async (fixture, crew) => {
      for (const key of KEYS) crew.endWith(key, redPullOf(fixture, key));
    },
  },
];

/** Runs `scenario` on a fixture instance of its own, which is removed afterwards whatever happens, and reads every run as its card shows it. */
export async function runScenario(scenario: Scenario): Promise<ScenarioResult> {
  using fixture = fixtureInstance({ keys: KEYS, planFirst: scenario.planFirst });
  const { value: runs, journal } = await journalDuring(() => runAndRead(fixture, scenario));
  return { name: scenario.name, faults: scenario.faults, runs, journal, violations: brokenInvariants(observedOf(fixture, KEYS)) };
}

/**
 * Injects the scenario's faults into `fixture`, lets its runs settle, and reads every run as its card shows it.
 * @param fixture the fixture instance the scenario runs on
 * @param scenario the scenario to run
 */
async function runAndRead(fixture: FixtureInstance, scenario: Scenario): Promise<RunVerdict[]> {
  const crew = crewOf(fixture, KEYS);
  await scenario.inject(fixture, crew);
  await settle(fixture, crew);
  return verdicts(fixture.queue(), fixture.now());
}

/**
 * What the process writes to stderr while `run` runs, kept as lines and not written; stderr is put back however `run` ends.
 * The pool writes its journal to stderr; the lines are kept on the result, so the report can quote what the board said of a stuck run, and the command's own output is the report alone.
 * @param run the work whose stderr is kept
 */
async function journalDuring<T>(run: AsyncWork<T>): Promise<JournaledValue<T>> {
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
 * Then one watch more: a merge is read on the board's next watch of the tracker and the pull requests, not in the pass it happens in.
 * @param fixture the fixture instance to pass
 * @param crew the scripted workers, which step after each pass
 */
async function settle(fixture: FixtureInstance, crew: Crew): Promise<void> {
  const until = fixture.now() + SETTLE_MS;
  while (!isAllSettled(fixture) && fixture.now() < until) {
    await fixture.pass(PASS_MS);
    crew.step();
  }
  await passFor(fixture, Math.max(TRACKER_MS, FEEDBACK_MS) + PASS_MS, crew);
}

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
