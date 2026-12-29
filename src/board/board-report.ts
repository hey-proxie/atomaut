// @ts-check
/**
 * NOTHING RUNS ON IMPORT: loading this file must run nothing, since `node -e "import(...)"` is the only real check that it still loads, and without the guard at the bottom that check would post a board edition as a side effect.
 * The guard at the bottom uses realpathSync because npm's `.bin` symlink makes a non-realpath'd comparison never match.
 */

import { facts } from "../board-report/edition-facts.ts";
import type { ReportFacts } from "../board-report/edition-facts.types.ts";
import { isReportAlreadyPosted, postEdition } from "../board-report/edition-posting.ts";
import { flow } from "../board-report/queue-flow-section.ts";
import { conflictMetricsSection, fleetHoursSection, lastGate } from "../board-report/recorded-figure-sections.ts";
import { flag } from "../board-report/report-flag.ts";
import { authorship, whatMerged } from "../board-report/sections/merge-sections.ts";
import { queue } from "../board-report/sections/queue-section.ts";
import { blockerTable, issuesClosed, release } from "../board-report/sections/release-sections.ts";
import { otherTrackerSections } from "../board-report/sections/tracker-sections.ts";
import { readToolVersionLine,toolVersionParagraph } from "../board-report/tool-version-line.ts";
import type { ToolVersionReader } from "../board-report/tool-version-line.types.ts";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { HOURS_MS } from "./board-data.ts";
import { editionDay } from "./board-discussion.ts";

/**
 * Generating and posting are separate acts, so a bad report can be read before it is posted. The already-posted check runs before anything is collected, because collecting is the slow part it exists to skip.
 *
 * @param argv the command's words
 */
export function main(argv: string[] = process.argv.slice(2)) {
  refuseUnknownFlags(["--post", "--issue", "--since", "--allow-dirty-read-set"],
    { entry: new URL("../commands/board/board-report-cli.ts", import.meta.url).href, command: "pnpm run board:report" });
  const isPost = argv.includes("--post");
  if (isReportAlreadyPosted(argv)) return;

  const since = flag(argv, "--since") ?? new Date(Date.now() - 24 * HOURS_MS).toISOString();
  const body = render(facts(since, `commits and closures since ${since}`));

  if (isPost) postEdition(argv, body);
  else process.stdout.write(body + "\n");
}

/**
 * Each section is its own function because `local/max-physical-lines-per-function` budgets physical lines, and `max-lines-per-function` counts only code lines, which a prose-heavy report would let grow unchecked.
 * Each section takes the whole fact set and destructures only what it reads, so what a section depends on is visible in its first line.
 * @param editionFacts the facts `facts` gathers for the edition
 * @param now the instant the edition is titled for; its day is London's, from `editionDay`
 * @param readVersion answers the tool version line; injected so a test reads no git
 */
export function render(editionFacts: ReportFacts, now: Date = new Date(), readVersion: ToolVersionReader = () => readToolVersionLine()) {
  const lines = introduction(editionFacts.sinceLabel, now, readVersion);
  earlierSections(editionFacts, lines);
  laterSections(editionFacts, lines);
  return lines.join("\n");
}

function introduction(sinceLabel: string, now: Date, readVersion: ToolVersionReader): string[] {
  return [`# Board report — ${editionDay(now)}`, "", generatedLine(sinceLabel), "", toolVersionParagraph(readVersion), ""];
}

function generatedLine(sinceLabel: string): string {
  return `Generated from GitHub and git by \`pnpm run board:report\`. Nothing here is taken from what an `
    + `agent said: issues and the milestone are read from the API, merges from \`git log main\`, and the `
    + `two figures neither can supply are quoted from \`docs/board/reported/\` with their measurer `
    + `named — or declared unreported. Window: ${sinceLabel}.`;
}

function earlierSections(editionFacts: ReportFacts, lines: string[]): void {
  release(editionFacts, lines);
  blockerTable(editionFacts, lines);
  issuesClosed(editionFacts, lines);
  whatMerged(editionFacts, lines);
  authorship(editionFacts, lines);
}

function laterSections(editionFacts: ReportFacts, lines: string[]): void {
  lastGate(editionFacts, lines);
  fleetHoursSection(editionFacts, lines);
  conflictMetricsSection(editionFacts, lines);
  queue(editionFacts, lines);
  flow(editionFacts, lines);
  otherTrackerSections(editionFacts, lines);
}
