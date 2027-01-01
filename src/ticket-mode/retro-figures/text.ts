/** The words of `retro`'s answer, for the MCP's tool and the command. PURE. */
import { scorecardLines } from "../scorecard/text.ts";
import type { Duration, RetroAnswer, Shown, Tally, TallySection } from "./figures.types.ts";

/** The most runs a line names without `detail`. */
const RUNS_SHOWN = 5;

const BRIEF: Shown = { runs: RUNS_SHOWN };

const HEADS: Readonly<Record<TallySection, string>> = {
  "sent-back": "Sent back, by kind", reason: "Sent back, by reason", held: "Held before a review", queue: "Left the merge queue", test: "Tests that left it", warning: "The board warned of", file: "Files that made runs wait (the hours of several files can be the same hours)",
};

const round = (value: number): number => Math.round(value * 10) / 10;

const dayWords = (at: number): string => new Date(at).toISOString().slice(0, 16);

/** The `answer` in words, each line naming as many runs as `shown` says. */
export function retroText(answer: RetroAnswer, shown: Shown = BRIEF): string {
  const timeLines = answer.time.flatMap(({ repository, figures }) => [`Where the time went, ${repository}:`, ...figures.map((figure) => durationLine(figure, shown))]);
  const counted = (Object.keys(HEADS) as TallySection[]).flatMap((section) => {
    const own = answer.tallies.filter((tally) => tally.section === section);
    return own.length === 0 ? [] : [`${HEADS[section]}:`, ...own.map((tally) => tallyLine(tally, shown))];
  });
  const both = answer.inTwoRepositories === 0 ? [] : [`${answer.inTwoRepositories} runs have work in two repositories and count in each.`];
  const head = `Retro of ${dayWords(answer.since)}Z to ${dayWords(answer.until)}Z`;
  return [head, ...timeLines, ...both, ...counted, ...answer.notes.map((note) => `Note: ${note}`), ...scorecardLines(answer.scorecard)].join("\n");
}

/** The line of `figure`, naming as many runs as `shown` says. PURE. */
function durationLine(figure: Duration, shown: Shown): string {
  const { name, median, p9, count, leftOut, runs, before } = figure;
  const was = before === null || before.count === 0 ? "" : ` (was ${lengthWords(before.median)}, ${lengthWords(before.p9)}, n=${before.count})`;
  const left = leftOut === 0 ? "" : `, ${leftOut} left out`;
  return `  ${name}: median ${lengthWords(median)}, 9 in 10 ${lengthWords(p9)}, n=${count}${left}${was}${runsWords(runs, shown)}`;
}

/** The length of time `ms` in the unit it reads best in. PURE. */
export function lengthWords(ms: number | null): string {
  if (ms === null) return "none";
  if (ms < 3_600_000) return `${round(ms / 60_000)} min`;
  return ms < 48 * 3_600_000 ? `${round(ms / 3_600_000)} h` : `${round(ms / 86_400_000)} d`;
}

function runsWords(runs: readonly string[], shown: Shown): string {
  if (runs.length === 0) return "";
  const named = runs.slice(0, shown.runs);
  return ` [${named.join(", ")}${runs.length > named.length ? `, +${runs.length - named.length}` : ""}]`;
}

/** The line of `tally`, naming as many runs as `shown` says. PURE. */
function tallyLine(tally: Tally, shown: Shown): string {
  const { section, name, count, hours = 0, runs, before } = tally;
  const isFile = section === "file";
  const value = isFile ? `${round(hours)} h in ${count} waits` : String(count);
  const was = before === null ? "" : ` (was ${isFile ? `${round(before)} h` : before})`;
  return `  ${name}: ${value}${was}${runsWords(runs, shown)}`;
}
