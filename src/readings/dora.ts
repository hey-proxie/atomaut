// @ts-check
/**
 * The reading imports nothing from the tool but the modules in `src/dora/`, `./dora/` and `release-behind-main.ts`, so the test can run it with injected readers and no network.
 */
import { githubReaders } from "../dora/github-readers.ts";
import { utcDate } from "../dora/metric-measures.ts";
import { CommandStopError } from "../lib/processes/command-end.ts";
import type { DoraInput, DoraReportInput, ReadDoraInput } from "./dora.types.ts";
import { renderDora } from "./dora/report-text.ts";
import { readRepository } from "./dora/repository-reading.ts";

export type { Context } from "../dora/ancestry-history.types.ts";
export { githubReaders } from "../dora/github-readers.ts";
export type { CommitReaders } from "../dora/github-readers.types.ts";
export { isNameReservation, npmReleasesFrom } from "../dora/github-readers/npm-registry.ts";
export { commitFromAttestations } from "../dora/github-readers/provenance.ts";
export { promotionRecordsFrom, tagReleasesFrom } from "../dora/github-readers/release-listings.ts";
export type { DeclaredClones, MergedPr, PromotionRecords, Range, Readers, Regression, Release, ReleaseWindow, Repository } from "../dora/index.types.ts";
export { promotionTimeFrom, waitOf } from "../dora/promotion-waits.ts";
export type { Wait } from "../dora/promotion-waits.types.ts";
export { READ_TIMEOUT_MS, REPOSITORY_BUDGET_MS } from "../dora/read-budget.ts";
export { FAILURE_FOLLOW_HOURS, LOOKBACK_DAYS, MIN_RELEASES_FOR_A_RATE, NEVER_PUBLISHED, UNKNOWN } from "../dora/reading-rules.ts";

/**
 * The command's entry. The repositories come from the home project's declaration, because `agent-org` names no project: which repositories are read, and where each is read, come from `.agent-org/project.json` (field `dora`).
 */
export async function main() {
  const { refuseUnknownFlags, flagValue } = await import("../lib/cli-flags.ts");
  refuseUnknownFlags(["--now"], { entry: new URL("../commands/readings/dora-cli.ts", import.meta.url).href, command: "atomaut dora" });
  const nowFlag = flagValue(process.argv, "now");
  const now = nowFlag === undefined ? Date.now() : Date.parse(nowFlag);
  if (!Number.isFinite(now)) throw new CommandStopError(`dora: --now=${nowFlag} is not a date this can read.`, 2);
  const { homeProjectDeclaration } = await import("../project/project-config.ts");
  const lines = renderDora(readDora({ repositories: homeProjectDeclaration().dora, now }));
  process.stdout.write(`${lines.join("\n")}\n`);
}

/**
 * THE READING FOR TODAY: every declared repository, through the real readers.
 * @param options the repositories, the time and the readers
 * @param options.repositories the declared repositories to read
 * @param options.now the time the window ends, in ms
 * @param options.readers the readers that fetch each source
 */
export function readDora({ repositories, now, readers = githubReaders }: ReadDoraInput) {
  return dora({ repositories, readers, now });
}

/**
 * THE FUNCTION: the four metrics for every declared repository, so all of them are on the page every day and an empty one is visible as empty.
 * Every number is read from where the world keeps it, never from the org's own ledger, which can report a good day while nothing shipped.
 * @param options the repositories, the readers and the time
 * @param options.repositories the declared repositories to read
 * @param options.readers the readers that fetch each source
 * @param options.now the time the window ends, in ms
 */
export function dora({ repositories, readers, now }: DoraInput) {
  return doraReport({ readings: repositories.map((repository) => readRepository({ repository, readers, now })), now });
}

/**
 * The report of readings already taken, in the order the repositories are declared. THE ONE PLACE a report is assembled, so a resumed read and a whole one agree.
 * @param options the readings and the time
 * @param options.readings the readings already taken
 * @param options.now the time the window ends, in ms
 */
export function doraReport({ readings, now }: DoraReportInput) {
  return { date: utcDate(now), now, repositories: readings };
}
