// @ts-check
/**
 * It generates no summary text, and must not: a sentence of summary written here would be the machine-written summary the board forbade, arriving through the warning instead of the document.
 * The evening run is retired on purpose: do not restore it without taking that back to the board. `board-summary-check-schedule.test.ts` pins the morning hours.
 */

import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { editionDay } from "./board-discussion.ts";
import type { AbsenceFinish } from "./board-summary-check.types.ts";
import { postAbsence } from "./board-summary-check/absence-comment.ts";
import { reportedRecordVerdict } from "./board-summary-check/reported-verdict.ts";
import { summaryVerdictFor } from "./board-summary-check/summary-verdict.ts";
import { EXIT } from "./board-summary-check/verdict.ts";
import type { Verdict } from "./board-summary-check/verdict.types.ts";

const ISSUE = "20";

/**
 * The morning check: is today's summary written, and is the record on `origin/main`? A refusal at 08:00 is a missing edition found by nobody, so this reports the gap to a person earlier, on the tracker the board reads.
 * The record is asked whatever the summary says, since they are independent facts about the same edition. The directory is read once into `files`, since `tsc` cannot narrow a repeated read past its null check. The worse exit code wins, and an inconclusive check outranks a finding, so an unchecked case never reads as clean.
 * `--reminder` (07:15) reports an absence and exits 0, since the summary is not late yet and a red mark every morning would be ignored. Without it (07:45) the absence is a refusal, because the 08:00 edition is fifteen minutes away and will refuse anyway.
 */
export function main() {
  refuseUnknownFlags(["--post", "--issue", "--day", "--reminder"],
    { entry: new URL("../commands/board/board-summary-check-cli.ts", import.meta.url).href, command: "pnpm run board:summary-check" });
  const argv = process.argv.slice(2);
  const day = flagValue(argv, "--day") ?? nextEditionDay();
  const verdict = summaryVerdictFor(day);
  const reported = reportedRecordVerdict();
  if (verdict.message) exitWithVerdicts(verdict, reported);
  printVerdict(reported);
  printMissingSummary(day);
  finishAbsence({ argv, day });
}

function flagValue(argv: string[], name: string): string | undefined {
  return argv.find((a) => a.startsWith(`${name}=`))?.split("=").slice(1).join("=");
}

function printVerdict(result: Verdict) {
  (result.code === EXIT.WILL_RENDER ? console.log : console.error)(result.message);
}

function exitWithVerdicts(verdict: Verdict, reported: Verdict) {
  printVerdict(verdict);
  printVerdict(reported);
  process.exit(Math.max(verdict.code, reported.code));
}

function printMissingSummary(day: string) {
  console.error(`NO SUMMARY FOR ${day}. The 08:00 edition will REFUSE and there will be no edition.\n`
    + `Write at most 120 words in docs/board/summaries/${day}.md, answering three things: are we on the `
    + "date, what changed since yesterday, what must the board decide today.\n"
    + "Do not restate a count the document computes -- it goes stale between writing this and rendering.");
}

function finishAbsence({ argv, day }: AbsenceFinish) {
  const reminder = argv.includes("--reminder");
  const exitCode = reminder ? 0 : 1;
  if (!argv.includes("--post")) process.exit(exitCode);
  postAbsence({ day, issue: flagValue(argv, "--issue") ?? ISSUE, reminder });
  process.exit(exitCode);
}

/**
 * The edition checked is today's, because the check runs on the morning of the edition. A summary written the evening before is a forecast about a night that has not happened, and every overnight merge makes it staler.
 * @param now the instant to read the London date from
 */
function nextEditionDay(now = new Date()) {
  return editionDay(now);
}
