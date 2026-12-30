/** The two commands over stored runs, `compare` and `bar`: neither starts a worker. */
import type { BarJudgement, BarPlace, BarSetup, ComparePlace, CompareSetup, OutputWriter } from "../readings/run-eval.types.ts";
import { latestOutcomes, readOutcomes } from "../ticket-mode/outcomes/outcome-record.ts";
import { firstLine, refuse, twoRuns } from "./command-line.ts";
import type { TwoRuns } from "./command-line.types.ts";
import { compareTable } from "./compare.ts";
import { barText, feedbackRoundTokens } from "./pre-review-bar.ts";
import { loadRun } from "./store.ts";

/**
 * `compare --set <name> <A> <B>`: the two stored runs side by side. Returns 0, or 2 when a run cannot be read.
 * @param argv the command line's arguments
 * @param setup the results directory and the output streams
 */
export function compareMain(argv: readonly string[], setup: CompareSetup): number {
  const { resultsDir, out = (text: string) => process.stdout.write(text), err: error = (text: string) => process.stderr.write(text) } = setup;
  const runs = twoRuns(argv, "compare");
  if (typeof runs === "string") return refuse(error, runs);
  return compareCode(runs, { resultsDir, out, err: error });
}

function compareCode(runs: TwoRuns, place: ComparePlace): number {
  try {
    place.out(compareTable(loadRun(place.resultsDir, runs.name, runs.refs[0]), loadRun(place.resultsDir, runs.name, runs.refs[1])));
    return 0;
  } catch (error) {
    return refuse(place.err, `REFUSED: ${firstLine(error)}`);
  }
}

/**
 * `bar --set <name> <off> <on>` (A11-440): a run with `tickets.localReview` off and one with it on, at one sha, against the epic's bar, a better first-pass verdict for reviewer tokens no more
 * than the feedback rounds it saves, each round costed at the median of the board's outcome log (`outcomesFile`). Returns 0 when the bar is met, 1 when it is not, 2 when it is refused.
 * @param argv the command line's arguments
 * @param setup the results directory, the outcome log and the output streams
 */
export function barMain(argv: readonly string[], setup: BarSetup): number {
  const { resultsDir, outcomesFile, out = (text: string) => process.stdout.write(text), err: error = (text: string) => process.stderr.write(text) } = setup;
  const runs = twoRuns(argv, "bar");
  if (typeof runs === "string") return refuse(error, runs);
  return barCode(runs, { resultsDir, outcomesFile, out, err: error });
}

/**
 * The bar's verdict, printed and turned into its exit code; a refusal when the results or the outcome log cannot be read.
 * @param runs the set and the two runs the bar compares
 * @param place the results directory, the outcome log, and the output streams
 */
function barCode(runs: TwoRuns, place: BarPlace): number {
  try {
    return finishBar(barJudgement(runs, place.resultsDir, place.outcomesFile), place.out);
  } catch (error) {
    return refuse(place.err, `REFUSED: ${firstLine(error)}`);
  }
}

/**
 * The bar's judgement of the two runs, with the feedback rounds costed at the outcome log's median.
 * @param runs the set and the two runs the bar compares
 * @param resultsDirectory the directory the stored runs are read from
 * @param outcomesFile the outcome log
 */
function barJudgement(runs: TwoRuns, resultsDirectory: string, outcomesFile: string): BarJudgement {
  const roundTokens = feedbackRoundTokens(latestOutcomes(readOutcomes(outcomesFile)));
  return barText(loadRun(resultsDirectory, runs.name, runs.refs[0]), loadRun(resultsDirectory, runs.name, runs.refs[1]), roundTokens);
}

/**
 * Prints the bar's judgement, and returns 0 when the bar is met, 1 when it is not.
 * @param judgement the judgement's text, and whether the bar is met
 * @param out where the text is written
 */
function finishBar(judgement: BarJudgement, out: OutputWriter): number {
  const { text, met } = judgement;
  out(text);
  return met ? 0 : 1;
}
