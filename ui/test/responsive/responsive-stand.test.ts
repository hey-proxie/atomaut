import type { RunEntry } from "../../src/runs/index.types.ts";
import { timingOf } from "../../src/runs/runs-model.ts";
import type { Stand } from "../fixtures.types.ts";
import { atFrozenTime, atTime, FROZEN_AT } from "./layout.ts";
import { PINNED_CONTRACT, publishingAnswer, responsiveStand } from "./responsive-stand.ts";
import type { Timed } from "./responsive-stand.types.ts";

const MINUTE = 60_000;
/** How many minutes after `FROZEN_AT` the real clock is in the second stand: past the digit. */
const MINUTES_PAST_THE_DIGIT = 10_001;
const LATER = FROZEN_AT + MINUTES_PAST_THE_DIGIT * MINUTE;

/**
 * Every run the stand answers, the queue's and the bell's, with each of its times as how long before `now` it was.
 * @param stand the stand whose queue and bell runs are read
 * @param now the clock the ages count back from
 */
function agesOf(stand: Stand, now: number): readonly Timed[] {
  const here = stand.instances?.here;
  const runs = [...((here?.queue?.entries ?? []) as readonly Timed[]), ...((here?.writer?.runs ?? []) as readonly Timed[])];
  const age = (at: number | undefined): number | undefined => (at === undefined ? undefined : now - at);
  return runs.map(({ queuedAt, startedAt, finishedAt }) => ({ queuedAt: age(queuedAt), startedAt: age(startedAt), finishedAt: age(finishedAt) }));
}

/**
 * The timing lines the Runs board draws for the stand's queue at `now`.
 * @param stand the stand whose queue is drawn
 * @param now the clock the timings are drawn at
 */
const timingsOf = (stand: Stand, now: number): readonly string[] =>
  ((stand.instances?.here?.queue?.entries ?? []) as unknown as readonly RunEntry[]).map((entry) => {
    const { timing, started = "" } = timingOf(entry, now);
    return `${entry.ticket.key}: ${timing}; ${started}`;
  });

describe("the responsive stand's times (A11-458)", () => {
  it("counts every run's times back from the clock the stand is made at, so two clocks make the same ages", () => {
    const frozen = atFrozenTime(() => responsiveStand());
    const later = atTime(LATER, () => responsiveStand());
    expect(agesOf(frozen, FROZEN_AT).length).toBeGreaterThan(0);
    expect(agesOf(later, LATER)).toEqual(agesOf(frozen, FROZEN_AT));
  });

  it("gives the Runs board's timing function, at the frozen clock, the ages the runs were named with: the planning run started 5 min ago, and no queued run's age is negative", () => {
    const timings = timingsOf(atFrozenTime(() => responsiveStand()), FROZEN_AT);
    expect(timings[0]).toBe("A11-184: Running 5m; Started 5 min ago");
    expect(timings.filter((line) => / -\d/.test(line))).toEqual([]);
  });
});

describe("the responsive stand's plugins (HEY-657)", () => {
  it("shows one fixed contract on every plugin, so that a contract raised in a package does not age the baselines", () => {
    const contracts = publishingAnswer().concerns.flatMap((concern) => concern.plugins.map((plugin) => plugin.contract));
    expect(contracts.length).toBeGreaterThan(1);
    expect(new Set(contracts)).toEqual(new Set([PINNED_CONTRACT]));
  });
});
