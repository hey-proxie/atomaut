/** The readable report of a run's results. PURE. */
import type { Journey, JourneyResult, JourneyState, Results } from "./journeys.types.ts";

/** The states in the order the report lists them: what is not proven first. */
const STATES: readonly JourneyState[] = ["failed", "skipped", "stale", "unverified", "passed"];

const HEADINGS: Readonly<Record<JourneyState, string>> = { failed: "Failed", skipped: "Skipped", stale: "Stale", unverified: "Unverified", passed: "Passed" };

/** The command that runs `result`'s journey again, with its deliberate fault when it had one. */
export const repeatCommand = ({ id, isFaulted }: Pick<JourneyResult, "id" | "isFaulted">): string => `node scripts/journeys/run.ts --only ${id}${isFaulted ? ` --fault ${id}` : ""}`;

const titleOf = (journeys: readonly Journey[], id: string): string => journeys.find((journey) => journey.id === id)?.title ?? id;

function listed(journeys: readonly Journey[], result: JourneyResult): string {
  const why = result.reason === "" ? "" : `: ${result.reason}`;
  const repeat = result.state === "failed" ? `\n  Repeat: \`${repeatCommand(result)}\`` : "";
  return `- ${result.id} ${titleOf(journeys, result.id)}${why}${repeat}`;
}

function section(journeys: readonly Journey[], results: Results, state: JourneyState): string {
  const inState = results.journeys.filter((result) => result.state === state);
  return [`## ${HEADINGS[state]} (${inState.length})`, "", ...(inState.length === 0 ? ["None."] : inState.map((result) => listed(journeys, result))), ""].join("\n");
}

const bullets = (label: string, items: readonly string[]): string[] => (items.length === 0 ? [`${label}: none`] : [`${label}:`, ...items.map((item) => `- ${item}`)]);

function verifiedLine({ lastVerified }: JourneyResult): string {
  if (lastVerified === null) return "Last verified: never";
  return `Last verified: ${lastVerified.revision}${lastVerified.dirty ? " with uncommitted changes" : ""} at ${lastVerified.at}`;
}

function detail(journey: Journey, result: JourneyResult): string {
  const tests = journey.tests.map(({ file, title }) => `${file}: ${title}`);
  return [
    `### ${journey.id} ${journey.title}: ${result.state}`, "", verifiedLine(result), "",
    ...bullets("Prerequisites", journey.prerequisites), "",
    ...bullets("Actions", journey.actions), "",
    ...bullets("Observable outcomes", journey.outcomes), "",
    ...bullets("Tests", tests), "",
    ...bullets("Coverage gaps", journey.gaps), "",
  ].join("\n");
}

/**
 * The report: the counts, one list per state, then every journey.
 * @param journeys the catalogue's journeys
 * @param results what the run found of them
 */
export function reportOf(journeys: readonly Journey[], results: Results): string {
  const counts = STATES.map((state) => `${results.journeys.filter((result) => result.state === state).length} ${state}`).join(", ");
  const details = journeys.flatMap((journey) => results.journeys.filter((result) => result.id === journey.id).map((result) => detail(journey, result)));
  return [
    "# User journeys", "",
    `Revision ${results.revision}${results.dirty ? " with uncommitted changes" : ""}, run at ${results.at}.`, `${journeys.length} journeys: ${counts}. Only passed counts as proven.`, "",
    ...STATES.map((state) => section(journeys, results, state)),
    "## Journeys", "",
    ...details,
  ].join("\n");
}
