/** The readable report of a run's results. PURE. */
import { present } from "../lib/present.ts";
import type { Journey, JourneyResult, JourneyState, Results } from "./journeys.types.ts";

/** The states in the order the report lists them: what is not proven first. */
export const JOURNEY_STATES: readonly JourneyState[] = ["failed", "skipped", "stale", "unverified", "passed"];

const HEADINGS: Readonly<Record<JourneyState, string>> = { failed: "Failed", skipped: "Skipped", stale: "Stale", unverified: "Unverified", passed: "Passed" };

/** How many of `results` are in each state, as one line. */
export const stateCounts = (results: readonly JourneyResult[]): string => JOURNEY_STATES.map((state) => `${results.filter((result) => result.state === state).length} ${state}`).join(", ");

/**
 * The report: the counts, one list per state, then every journey.
 * @param journeys the catalogue's journeys
 * @param results what the run found of them
 */
export function reportOf(journeys: readonly Journey[], results: Results): string {
  const details = journeys.flatMap((journey) => results.journeys.filter(({ id }) => id === journey.id).map((result) => detail(journey, result)));
  return [
    "# User journeys", "",
    `Revision ${results.revision}${results.dirty ? " with uncommitted changes" : ""}, run at ${results.at}.`, `${journeys.length} journeys: ${stateCounts(results.journeys)}. Only passed counts as proven.`, "",
    ...JOURNEY_STATES.map((state) => section(journeys, results, state)),
    "## Journeys", "",
    ...details,
  ].join("\n");
}

function section(journeys: readonly Journey[], results: Results, state: JourneyState): string {
  const inState = results.journeys.filter((result) => result.state === state);
  return [`## ${HEADINGS[state]} (${inState.length})`, "", ...(inState.length === 0 ? ["None."] : inState.map((result) => listed(journeys, result))), ""].join("\n");
}

function listed(journeys: readonly Journey[], result: JourneyResult): string {
  const { title } = present(journeys.find(({ id }) => id === result.id), result.id);
  const why = result.reason === "" ? "" : `: ${result.reason}`;
  const repeat = result.state === "failed" ? `\n  Repeat: \`${repeatCommand(result)}\`` : "";
  return `- ${result.id} ${title}${why}${repeat}`;
}

/** The command that runs the journey of `result` again, with its deliberate fault when it had one. */
export const repeatCommand = (result: Pick<JourneyResult, "id" | "isFaulted">): string => `node scripts/journeys/run.ts --only ${result.id}${result.isFaulted ? ` --fault ${result.id}` : ""}`;

function detail(journey: Journey, result: JourneyResult): string {
  return [
    `### ${journey.id} ${journey.title}: ${result.state}`, "", verifiedLine(result), "",
    ...bullets("Prerequisites", journey.prerequisites), "",
    ...bullets("Actions", journey.actions), "",
    ...bullets("Observable outcomes", journey.outcomes), "",
    ...bullets("Tests", journey.tests.map(({ file, title }) => `${file}: ${title}`)), "",
    ...bullets("Coverage gaps", journey.gaps), "",
  ].join("\n");
}

function verifiedLine({ lastVerified }: JourneyResult): string {
  if (lastVerified === null) return "Last verified: never";
  return `Last verified: ${lastVerified.revision}${lastVerified.dirty ? " with uncommitted changes" : ""} at ${lastVerified.at}`;
}

const bullets = (label: string, items: readonly string[]): string[] => (items.length === 0 ? [`${label}: none`] : [`${label}:`, ...items.map((item) => `- ${item}`)]);
