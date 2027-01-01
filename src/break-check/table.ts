/** What break-check prints: Markdown that can be pasted into a pull request body. PURE. */
import { gigabytes } from "../ticket-mode/jobserver/budget.ts";
import type { RunWait } from "./copies/copy-watch.types.ts";
import type { Choice } from "./faults/chosen-faults.types.ts";
import type { Fault, Outcome, Tried } from "./index.types.ts";
import type { ResultOf, ResultWords, Skipping, StoppedAt } from "./index/table.types.ts";
import type { Broken, TrialResults } from "./trials.types.ts";

/** The runs with the longest waits that the line names. */
const NAMED_WAITS = 3;

/** The most names of skipped tests the line above the table has. */
const NAMED_SKIPPED = 10;

const skippedWords = ({ isSkipped, already }: Skipping): string => `${alreadyWords(already.names.length + already.unnamed)}${isSkipped ? " (a test was skipped with it)" : ""}`;

const alreadyWords = (count: number): string => (count === 0 ? "" : ` (${count === 1 ? "1 test was" : `${count} tests were`} skipped, also with no fault)`);

const SKIPPED_ADVICE = "A fault that only these would catch reads NOT CAUGHT. A run has a `HOME` of its own, and in the sandbox no network: give a path a test needs as `-- env NAME=/absolute/path <command>`, written out in full.";

const UNCOUNTED = "The test command's output is not one break-check can count skipped tests in: a fault may read NOT CAUGHT because its test was skipped. `--report <NAME>` compares test by test.";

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
  const problems = results.problems.map((problem) => `${problem[0].toUpperCase()}${problem.slice(1)}${problem.endsWith("\n```") ? "" : "."}`);
  const unknown = results.tried.some(({ outcome }) => outcome.kind === "caught" && outcome.isUnknownRunner) ? [UNKNOWN_RUNNER] : [];
  return [...notes, ...unknown, ...failing, ...problems, ...waitLineOf(results.waits ?? []), ...choiceLineOf(results.choice), ...skippedLines(results.tried), ...tableOf(results, memoryBytes), countWords(results.tried, results.choice)].join("\n");
}

/** What is said above the table of the tests that the faults `tried` and not caught ran without: which were skipped with no fault, and that some output could not be counted. Only a command given whole has unnamed ones, and its faults share one run without a fault, so the most of any is their number. */
function skippedLines(tried: readonly Tried[]): string[] {
  const uncaught = tried.flatMap(({ outcome }) => (outcome.kind === "not-caught" || outcome.kind === "partial" ? [outcome.already] : []));
  const names = [...new Set(uncaught.flatMap((already) => already.names))];
  const unnamed = Math.max(0, ...uncaught.map((already) => already.unnamed));
  const uncounted = uncaught.some((already) => already.isUncounted) ? [UNCOUNTED] : [];
  return names.length + unnamed === 0 ? uncounted : [`Skipped with no fault: ${listedWords(names, unnamed)}. ${SKIPPED_ADVICE}`, ...uncounted];
}

/** The first of `names`, and how many more there are with the `unnamed` ones. */
function listedWords(names: readonly string[], unnamed: number): string {
  if (names.length === 0) return `${counted(unnamed, "test")}, which the test command's output does not name`;
  const more = Math.max(0, names.length - NAMED_SKIPPED) + unnamed;
  return `${names.slice(0, NAMED_SKIPPED).join("; ")}${more === 0 ? "" : `; and ${more} more`}`;
}

/** One line when the runs of `waits`, those looked at, waited for at least half of their time together (HEY-533): the test files of those that waited longest. */
function waitLineOf(waits: readonly RunWait[]): string[] {
  const waited = waits.reduce((sum, { waitedMs }) => sum + waitedMs, 0);
  const over = waits.reduce((sum, { overMs }) => sum + overMs, 0);
  if (over === 0 || waited < over / 2) return [];
  const longest = waits.toSorted((a, b) => b.waitedMs - a.waitedMs);
  const named = longest.slice(0, NAMED_WAITS).map(waitWords).join("; ");
  const rest = longest.length > NAMED_WAITS ? `; and ${longest.length - NAMED_WAITS} more runs` : "";
  return [`Tests mostly wait (${Math.round((100 * waited) / over)}% of their time), and more cores do not make them faster: ${named}${rest}. Use a fake clock, or wait for the event itself.`];
}

/** The `files` of a run, which a command given whole names `the test command`, with how long of `overMs` it waited, `waitedMs`. */
const waitWords = ({ files, waitedMs, overMs }: RunWait): string => `${files.join(", ")} (${Math.round(waitedMs / 1000)} s of ${Math.round(overMs / 1000)} s)`;

/** Where not all faults are tried (HEY-575), which `choice` says: how many there were, how many were chosen and how, and that the choice is the whole of what is asked. */
function choiceLineOf(choice: Choice | undefined): string[] {
  if (choice === undefined) return [];
  const { total, files, isByLines } = choice;
  const there = isByLines ? `can be made in ${counted(files, "changed file")}` : `are in the faults file, in ${counted(files, "file")}`;
  const chosen = chosenCount(choice);
  return [`${total} faults ${there}. ${chosen} ${chosen === 1 ? "was" : "were"} chosen, the most a run tries here: ${howChosen(choice, chosen)}. ${completeWords(choice)}`, ""];
}

const chosenCount = ({ total, notChosen }: Choice): number => total - notChosen.length;

/** That the chosen set is all that is asked, and what becomes of those `notChosen`; `isByLines` says they are of the change and not of a faults file. */
function completeWords({ isByLines, notChosen }: Choice): string {
  const isOne = notChosen.length === 1;
  const others = `it is complete: the other ${notChosen.length}`;
  if (isByLines) return `The choice is the same for the same change, and ${others} ${isOne ? "needs" : "need"} no run.`;
  return `The choice is the same for the same faults file, and ${others} ${isOne ? "is" : "are"} in the table as \`not chosen\`, and a second file can try ${isOne ? "it" : "them"}.`;
}

/** How the `chosen` faults are shared among the files: `filesLeft` got none, and `isByLines` says their parts follow their changed lines. */
function howChosen({ filesLeft, isByLines }: Choice, chosen: number): string {
  if (filesLeft === 0) return `one for each file, the rest by how many ${isByLines ? "lines of it changed" : "faults it has"}`;
  const most = isByLines ? "changed lines" : "faults";
  const which = chosen === 1 ? `the file with the most ${most}` : `each of the ${chosen} files with the most ${most}`;
  return `one for ${which}, so ${counted(filesLeft, "file")} got none`;
}

const counted = (count: number, what: string): string => `${count} ${what}${count === 1 ? "" : "s"}`;

const brokenWords = ({ why, tail }: Broken): string[] => [
  `break-check: no fault was tried: ${why}.`,
  ...(tail === "" ? ["It printed nothing."] : ["The last lines it printed:", "", "```", tail, "```"]),
];

function tableOf({ tried, isEveryRow, choice }: TrialResults, memoryBytes: number): string[] {
  const words: ResultOf = isEveryRow ? (outcome, bytes) => resultWords(outcome, bytes) ?? caughtWords(outcome) : resultWords;
  const left = isEveryRow ? (choice?.notChosen ?? []) : [];
  const rows = [...tried.map((each) => rowOf(each.fault, words(each.outcome, memoryBytes))), ...left.map((fault) => rowOf(fault, "not chosen"))].filter((row) => row !== null);
  return rows.length === 0 ? [] : ["| Where | Fault | Result |", "|---|---|---|", ...rows, ""];
}

const caughtWords = (outcome: Outcome): string | null => {
  if (outcome.kind !== "caught") return null;
  return outcome.exit === undefined ? "caught" : `caught (exit ${outcome.exit})`;
};

function rowOf(fault: Fault, result: string | null): string | null {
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

function countWords(tried: readonly Tried[], choice: Choice | undefined): string {
  const of = (...kinds: Outcome["kind"][]): number => tried.filter(({ outcome }) => kinds.includes(outcome.kind)).length;
  const unreached = of("not-run");
  const faults = choice === undefined ? `${tried.length} faults` : `${choice.total} faults, ${chosenCount(choice)} chosen`;
  return `break-check: ${faults}, ${tried.length - unreached} tried, ${of("caught", "limit")} caught, ${of("not-caught", "partial", "no-test")} not caught, ${unreached} not reached.`;
}
