/**
 * The shadow report's replay (HEY-643): the recorded arrivals of one repository, through the simulator, one change at a time and in groups of up to three. What history cannot show, whether two changes would have failed together, is given as a range. PURE.
 */
import { compareCodeUnits } from "../lib/code-unit-order.ts";
import type { MergedPull } from "../plugins/contracts/code-host-merged-pulls.types.ts";
import type { DayCache } from "../ticket-mode/retro-figures/day-cache.types.ts";
import { GROUP_SIZE } from "./groups.ts";
import { spreadOf } from "./measure.ts";
import type { Arrival, Comparison, History, Numbered, Outcomes, Replayed, Shadow } from "./shadow.types.ts";
import { simulate } from "./simulator.ts";
import type { Scenario, Simulation } from "./simulator.types.ts";

const MINUTE_MS = 60_000;
const HOUR_MINUTES = 60;
const FAILED = "failed_checks";

/** The merged pull requests of `repository` that `days` hold, in the order of their days. PURE. */
export const pullsOf = (days: DayCache, repository: string): MergedPull[] =>
  Object.keys(days).toSorted(compareCodeUnits).flatMap((day) => days[day][repository] ?? []);

const minuteOf = (time: string): number => Date.parse(time) / MINUTE_MS;

/**
 * The history of `pulls`, with the files of each by number in `files`. A merged change arrives at its last approval. Each time the queue removed one for failed checks is a failed attempt of its own, which arrived one run before. Null when no run can be timed. PURE.
 */
export function historyOf(pulls: readonly MergedPull[], files: ReadonlyMap<number, readonly string[]>): History | null {
  const approved = pulls.filter(({ approvedAt }) => approvedAt !== null);
  const runMinutes = runMinutesOf(approved);
  if (runMinutes === null) return null;
  const filesOf = (pull: MergedPull): Arrival["files"] => files.get(pull.number) ?? null;
  const merged = approved.map((pull): Arrival => ({ at: minuteOf(String(pull.approvedAt)), files: filesOf(pull), failing: "never" }));
  const failed = approved.flatMap((pull) => pull.removals.filter(({ reason }) => reason === FAILED)
    .map(({ at }): Arrival => ({ at: minuteOf(at) - runMinutes, files: filesOf(pull), failing: "alone" })));
  return { merged, failed, unapproved: pulls.length - approved.length, runMinutes, measured: spreadOf(approved.map(mergeMinutesOf)) };
}

/** How long `pull` took from its last approval to its merge, in minutes. PURE. */
const mergeMinutesOf = (pull: MergedPull): number => minuteOf(pull.mergedAt) - minuteOf(String(pull.approvedAt));

/** What one run takes: the median from approval to merge of the `pulls` the queue never let go of, or null with none. PURE. */
function runMinutesOf(pulls: readonly MergedPull[]): number | null {
  const untroubled = pulls.filter(({ removals }) => removals.length === 0);
  return spreadOf(untroubled.map(mergeMinutesOf)).median;
}

/** The replay of `history`. PURE. */
export function shadowOf(history: History): Shadow {
  const { merged, failed, runMinutes } = history;
  const rate = failed.length / merged.length;
  const recorded = [...merged, ...failed];
  return {
    history, rate,
    noInteraction: comparisonOf(recorded, runMinutes),
    interaction: comparisonOf([...recorded, ...interactingOf(merged, failed.length)], runMinutes),
  };
}

/** Both rules on `arrivals`, whose runs each take `runMinutes`. PURE. */
function comparisonOf(arrivals: readonly Arrival[], runMinutes: number): Comparison {
  const replayed = replayedOf(arrivals, runMinutes);
  const under = (groupSize: number): Outcomes => {
    const scenario: Scenario = { ...replayed, bases: { main: "m0" }, groupSize };
    return outcomesOf(simulate(scenario), replayed, runMinutes);
  };
  return { oneAtATime: under(1), grouped: under(GROUP_SIZE) };
}

/** The scenario of `arrivals`, numbered in that order: each is approved when it arrives, the clock starts at the first, and a run takes `runMinutes`. PURE. */
function replayedOf(arrivals: readonly Arrival[], runMinutes: number): Replayed {
  const ordered = arrivals.map((arrival, place) => ({ arrival, number: place + 1 })).toSorted((one, two) => one.arrival.at - two.arrival.at || queuedBehind(one) - queuedBehind(two));
  const start = ordered[0]?.arrival.at ?? 0;
  return {
    required: [{ check: "merge_group", platform: "recorded", minutes: runMinutes, command: "the merge_group run" }],
    pulls: ordered.map(({ arrival, number }) => ({ number, target: "main", head: headOf(number), files: arrival.files, after: [], approvedHead: "" })),
    happenings: ordered.map(({ arrival, number }) => ({ at: arrival.at - start, kind: "approve", number })),
    failing: ordered.flatMap(({ arrival, number }) => failingOf(arrival, number)),
  };
}

/** Of two changes that arrive in the same minute, the one with the lower figure goes first: an interacting `arrival` takes its partner's, and so follows it directly; any other takes its own `number`. PURE. */
const queuedBehind = ({ arrival, number }: Numbered): number => (typeof arrival.failing === "string" ? number : arrival.failing.with + 1);

const headOf = (number: number): string => `h${number}`;

/** What makes the change `number`, which arrived as `arrival`, fail, if anything does. PURE. */
function failingOf(arrival: Arrival, number: number): Replayed["failing"] {
  const { failing } = arrival;
  if (failing === "never") return [];
  const others = failing === "alone" ? [] : [headOf(failing.with + 1)];
  return [{ commits: [...others, headOf(number)], test: "a recorded failure" }];
}

/** What `simulation` did with `scenario`, whose runs each take `runMinutes`. PURE. */
function outcomesOf(simulation: Simulation, scenario: Replayed, runMinutes: number): Outcomes {
  const { log, landed } = simulation;
  const arrived = new Map(scenario.happenings.flatMap((happening) => (happening.kind === "approve" ? [[happening.number, happening.at]] : [])));
  const delays = landed.flatMap(({ at, members }) => members.map(({ number }) => at - (arrived.get(number) as number)));
  const runs = log.filter(({ kind }) => kind === "run").length;
  const runHours = (runs * runMinutes) / HOUR_MINUTES;
  const { median, p90 } = spreadOf(delays);
  return {
    landed: delays.length, returned: log.filter(({ kind }) => kind === "returned").length, runs, runHours,
    landedPerRunHour: delays.length / runHours, delay: { median, p90 },
  };
}

/**
 * `count` more failed attempts, evenly spread over the `merged` changes that can be grouped (those whose files are known, or all when none are): each arrives with its partner and fails only together with it. `with` is the partner's place in `merged`. An attempt touches no file, so nothing it holds keeps it out of its partner's group. The shares are counted in whole numbers before the division, since 49 shares of a rounded 1/49 add up to less than one. PURE.
 */
function interactingOf(merged: readonly Arrival[], count: number): Arrival[] {
  const all = merged.map(({ at, files }, place) => ({ at, files, place }));
  const known = all.filter(({ files }) => files !== null);
  const partners = known.length > 0 ? known : all;
  const upTo = (index: number): number => Math.floor((index * count) / partners.length);
  return partners.flatMap(({ at, place }, index) => Array.from({ length: upTo(index + 1) - upTo(index) }, (): Arrival => ({ at, files: [], failing: { with: place } })));
}
