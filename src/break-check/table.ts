/** What break-check prints: Markdown that can be pasted into a pull request body. PURE. */
import { gigabytes } from "../ticket-mode/jobserver/budget.ts";
import type { Outcome, ResultOf, ResultWords, Skipping, Tried, TrialResults } from "./index.types.ts";

const skippedWords = ({ isSkipped }: Skipping): string => (isSkipped ? " (a test was skipped with it)" : "");

const WORDS: ResultWords = {
  caught: () => null,
  limit: ({ limit, limitMs }, memoryBytes) => `caught (${limit === "memory" ? `memory limit, ${gigabytes(memoryBytes)}` : `time limit, ${Math.round(limitMs / 100) / 10} s`})`,
  "not-caught": (outcome) => `NOT CAUGHT${skippedWords(outcome)}`,
  partial: (outcome) => `NOT CAUGHT by ${outcome.ran} of ${outcome.of} test files${skippedWords(outcome)}`,
  "no-test": () => "NO TEST",
  "not-run": ({ why }) => `NOT RUN: ${why}`,
};

/**
 * The whole answer: what was left out, a row for each fault no failing test caught, and the counts.
 * @param results what the trials found
 * @param memoryBytes the memory limit of one run
 * @param notes what a reader has to know of this run, such as that it ran one fault at a time
 */
export function reportOf(results: TrialResults, memoryBytes: number, notes: readonly string[]): string {
  const failing = results.alreadyFailing.length === 0 ? [] : [`Left out, failing with no fault: ${results.alreadyFailing.join("; ")}`];
  const problems = results.problems.map((problem) => `${problem[0]!.toUpperCase()}${problem.slice(1)}.`);
  return [...notes, ...failing, ...problems, ...tableOf(results.tried, memoryBytes), countWords(results.tried)].join("\n");
}

function tableOf(tried: readonly Tried[], memoryBytes: number): string[] {
  const rows = tried.map((each) => rowOf(each, memoryBytes)).filter((row) => row !== null);
  return rows.length === 0 ? [] : ["| Where | Fault | Result |", "|---|---|---|", ...rows, ""];
}

function rowOf({ fault, outcome }: Tried, memoryBytes: number): string | null {
  const result = resultWords(outcome, memoryBytes);
  return result === null ? null : `| ${fault.file}:${fault.line} | ${cell(fault.words)} | ${cell(result)} |`;
}

const cell = (text: string): string => text.replaceAll("|", String.raw`\|`);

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
