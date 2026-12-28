/** What break-check prints: Markdown that can be pasted into a pull request body. PURE. */
import { gigabytes } from "../ticket-mode/jobserver/budget.ts";
import type { Broken, Outcome, ResultOf, ResultWords, Skipping, StoppedAt, Tried, TrialResults } from "./index.types.ts";

const skippedWords = ({ isSkipped }: Skipping): string => (isSkipped ? " (a test was skipped with it)" : "");

const unverdictedWords = (count: number): string => (count === 0 ? "" : ` (${count} of the test files this change adds or changes gave no verdict)`);

const UNKNOWN_RUNNER = "The test command's output is not one break-check knows, so its exit code decides: a fault whose tests did not run may count as caught. `--report <NAME>` compares test by test.";

const WORDS: ResultWords = {
  caught: () => null,
  limit: ({ limit, limitMs }, memoryBytes) => `caught (${limit === "memory" ? `memory limit, ${gigabytes(memoryBytes)}` : `time limit, ${Math.round(limitMs / 100) / 10} s`})`,
  "not-caught": (outcome) => `NOT CAUGHT${skippedWords(outcome)}`,
  partial: (outcome) => `NOT CAUGHT by ${outcome.ran} of ${outcome.of} test files${skippedWords(outcome)}${unverdictedWords(outcome.unverdicted)}`,
  "no-test": () => "NO TEST",
  "not-run": ({ why }) => `NOT RUN: ${why}`,
};

/**
 * The whole answer: what was left out, a row for each fault no failing test caught, and the counts. For a command that cannot run, its reason comes first and there are no rows or counts.
 * @param results what the trials found
 * @param memoryBytes the memory limit of one run
 * @param notes what a reader has to know of this run, such as that it ran one fault at a time
 */
export function reportOf(results: TrialResults, memoryBytes: number, notes: readonly string[]): string {
  if (results.broken !== undefined) return [...brokenWords(results.broken), ...notes].join("\n");
  const failing = results.alreadyFailing.length === 0 ? [] : [`Left out, failing with no fault: ${results.alreadyFailing.join("; ")}`];
  const problems = results.problems.map((problem) => `${problem[0]!.toUpperCase()}${problem.slice(1)}${problem.endsWith("\n```") ? "" : "."}`);
  const unknown = results.tried.some(({ outcome }) => outcome.kind === "caught" && outcome.isUnknownRunner) ? [UNKNOWN_RUNNER] : [];
  return [...notes, ...unknown, ...failing, ...problems, ...tableOf(results, memoryBytes), countWords(results.tried)].join("\n");
}

const brokenWords = ({ why, tail }: Broken): string[] => [
  `break-check: no fault was tried: ${why}.`,
  ...(tail === "" ? ["It printed nothing."] : ["The last lines it printed:", "", "```", tail, "```"]),
];

function tableOf({ tried, isEveryRow }: TrialResults, memoryBytes: number): string[] {
  const words: ResultOf = isEveryRow ? (outcome, bytes) => resultWords(outcome, bytes) ?? caughtWords(outcome) : resultWords;
  const rows = tried.map((each) => rowOf(each, words(each.outcome, memoryBytes))).filter((row) => row !== null);
  return rows.length === 0 ? [] : ["| Where | Fault | Result |", "|---|---|---|", ...rows, ""];
}

const caughtWords = (outcome: Outcome): string | null => {
  if (outcome.kind !== "caught") return null;
  return outcome.exit === undefined ? "caught" : `caught (exit ${outcome.exit})`;
};

function rowOf({ fault }: Tried, result: string | null): string | null {
  return result === null ? null : `| ${fault.file}:${fault.line} | ${cell(fault.words)} | ${cell(result)} |`;
}

const cell = (text: string): string => text.replaceAll(/\s*\n\s*/g, " ").replaceAll("|", String.raw`\|`);

/** The line that says, as each fault settles, how far a run of `total` faults is, `done` of them settled, with `jobs` of them tried at a time. */
export function progressWords(done: number, total: number, jobs: number): string {
  const underWay = Math.min(jobs, total - done);
  return `break-check: ${done} of ${total} done, ${underWay} under way, ${total - done - underWay} left`;
}

/** What a run stopped with `done` of `total` faults settled says above its table. `isFresh` says the command has `--fresh`, which would start over. */
export const stoppedWords = ({ done, total, isFresh }: StoppedAt): string =>
  `Stopped: ${done} of ${total} done, ${total - done} left. Run the same command again${isFresh ? ", without `--fresh`," : ""} to go on.`;

/** The result column of `outcome`, or null for a catch by a failing test, which is only counted. `memoryBytes` is the limit of one run. */
export function resultWords(outcome: Outcome, memoryBytes: number): string | null {
  const words = WORDS[outcome.kind] as ResultOf;
  return words(outcome, memoryBytes);
}

function countWords(tried: readonly Tried[]): string {
  const of = (...kinds: Outcome["kind"][]): number => tried.filter(({ outcome }) => kinds.includes(outcome.kind)).length;
  const unreached = of("not-run");
  return `break-check: ${tried.length} faults, ${tried.length - unreached} tried, ${of("caught", "limit")} caught, ${of("not-caught", "partial", "no-test")} not caught, ${unreached} not reached.`;
}
