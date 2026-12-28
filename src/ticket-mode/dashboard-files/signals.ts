/** The signals of the dashboards that could not be installed (HEY-534): one for each. PURE. */
import type { Problem } from "../../monitoring/project-dashboards/project-dashboards.types.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";

const ACT = "mend the file in its repository, or its entry in tickets.monitoring.dashboardFiles (or dashboards); the next atomaut update, within about 10 minutes, takes it. A fetch that failed once needs nothing";

/**
 * One signal for each of `problems`.
 * @param problems what the record holds
 */
export function signalsOf(problems: readonly Problem[]): BoardSignal[] {
  return problems.map((problem) => ({ kind: "dashboard-not-installed", key: null, target: `${problem.repository} ${problem.file}`, since: problem.since, reason: sentenceOf(problem), act: ACT }));
}

function sentenceOf({ repository, file, reason, installed }: Problem): string {
  const stands = installed ? "the last good copy stays" : "none is installed";
  const what = file.endsWith("/") ? `the dashboards in ${file} of ${repository} are not updated` : `the dashboard ${file} of ${repository} is not installed`;
  return `${what}: ${reason}; ${stands}`;
}
