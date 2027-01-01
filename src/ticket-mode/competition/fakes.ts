/**
 * A competition with made-up builders and reviewers: no model runs, no program starts and no money is spent. The rules, the record and the limits are the real ones.
 */
import { join } from "node:path";

import { runCompetition } from "./competition.ts";
import type { Built, CandidateName, Limits, Result, Reviewed, Stage, Used } from "./competition.types.ts";
import type { Made, Played, Scenario } from "./fakes.types.ts";
import { costOf, readRecord } from "./record.ts";

export const LIMITS: Limits = { reviewers: 2, maxReviewRounds: 2, maxUsd: 4, maxMinutes: 120 };
const BUILD = { usd: 1, minutes: 10, tokens: 200_000 };
const REVIEW = { usd: 0.1, minutes: 2, tokens: 20_000 };
const MINUTE_MS = 60_000;
const LOST = "the stage was lost";

/** What a simulated competition keeps between the stage's starts: the clock, the switch, the removal and each program started. */
export class World {
  readonly removal = new AbortController();
  readonly programs: string[] = [];
  #now = 0;
  #isOn = true;

  /** The clock, which moves as each program ends. */
  now(): number {
    return this.#now;
  }

  /** Whether the strategy is still on. */
  isOn(): boolean {
    return this.#isOn;
  }

  /**
   * One made-up program: it is counted, the scenario's removal (`removedAt`), switch (`offAt`) or loss (`lostAt`) happens at its start,
   * and under its `name` it answers what it `used` after its `minutes`.
   */
  run<Answer>({ lostAt = [], removedAt, offAt }: Scenario, { name, minutes, used }: Made<Answer>): Promise<Used<Answer>> {
    this.programs.push(name);
    const count = this.programs.length;
    if (count === removedAt) this.removal.abort();
    if (count === offAt) this.turnOff();
    if (lostAt.includes(count)) return Promise.reject(new Error(LOST));
    this.#now += minutes * MINUTE_MS;
    return Promise.resolve(used);
  }

  turnOff(): void {
    this.#isOn = false;
  }
}

/** A finished build of `candidate` that changed `changedLines` lines and passed the check. */
export const built = (candidate: CandidateName, changedLines: number): Built => ({ kind: "built", changedLines, isCheckPassed: true, patch: `${candidate}.patch` });

/** A finished build of `candidate`, of `changedLines` lines, that fails the check. */
export const failing = (candidate: CandidateName, changedLines: number): Built => ({ kind: "built", changedLines, isCheckPassed: false, patch: `${candidate}.patch` });

/** A reviewer's answer: what it `picked`, and the candidates it proved a blocking finding on (`blocks`). */
export const picks = (picked: Reviewed["picked"], ...blocks: CandidateName[]): Reviewed => ({ picked, blocks });

/**
 * Plays a scenario to its result, starting the stage again each time a program takes it down.
 * @param scenario what the builders and reviewers do
 * @param folder an empty folder for the record
 */
export async function play(scenario: Scenario, folder: string): Promise<Played> {
  const world = new World();
  const stage = stageOf(scenario, world, join(folder, "record.json"));
  const result = await finished(stage);
  const record = readRecord(stage.recordPath, world.now());
  return { result, record, cost: costOf(record), programs: world.programs, elapsedMs: world.now() };
}

/** The result of `stage`, started again for as long as it is lost. */
async function finished(stage: Stage): Promise<Result> {
  try {
    return await runCompetition(stage);
  } catch (error) {
    if ((error as Error).message !== LOST) throw error;
    return finished(stage);
  }
}

/** The stage whose programs answer as the `scenario` says, in its `world`, keeping its record at `recordPath`. */
export function stageOf(scenario: Scenario, world: World, recordPath: string): Stage {
  return {
    recordPath,
    limits: { ...LIMITS, ...scenario.limits },
    isOn: () => world.isOn(),
    now: () => world.now(),
    cancelled: world.removal.signal,
    checkStart: () => Promise.resolve(scenario.isStartBroken !== true),
    build: buildOf(scenario, world),
    review: reviewOf(scenario, world),
  };
}

/** The made-up builders of a `scenario` in its `world`: what each answers, how long it takes and what it costs whatever its share. */
function buildOf(scenario: Scenario, world: World): Stage["build"] {
  const { builds, buildUsd, buildMinutes = BUILD.minutes } = scenario;
  return ({ candidate, shareUsd }) => {
    const used = { answer: builds[candidate === "a" ? 0 : 1], usd: buildUsd ?? Math.min(BUILD.usd, shareUsd), tokens: BUILD.tokens };
    return world.run(scenario, { name: `build-${candidate}`, minutes: buildMinutes, used });
  };
}

/** The made-up reviewers of a `scenario` in its `world`, who all prefer candidate a unless its `reviews` say otherwise. */
function reviewOf(scenario: Scenario, world: World): Stage["review"] {
  const { reviews = () => picks("a") } = scenario;
  return ({ round, reviewer, shareUsd }) => {
    const used = { answer: reviews(round, reviewer), usd: Math.min(REVIEW.usd, shareUsd), tokens: REVIEW.tokens };
    return world.run(scenario, { name: `review-${round}-${reviewer}`, minutes: REVIEW.minutes, used });
  };
}
