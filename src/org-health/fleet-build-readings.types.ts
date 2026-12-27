import type { RepositoryFact } from "../trunk/release-behind-main.types.ts";

/** An open build incident, as `readFleetBuildIncidents` keeps it: its body was read for the line and is not kept. `createdAt` is ISO, as the API gives it. */
export type FleetBuildIncident = { number: number; title: string; createdAt: string; };

/** One OPEN row of the primary milestone. `state` is why nobody is building it (`parked`, `date-held`, `blocked by #7`, `ready, unclaimed` ...) and `owes` who owes its next move. */
export type ClockRow = { number: number, createdAt: number | null, claimed: boolean, state: string, owes: string, epic?: boolean };

/**
 * `primaries` are the milestones marked `Primary: yes` that the open rows name, `rows` the open rows of the one primary (empty unless there is exactly one), `prsClose` the row numbers open pull requests declare they close (`null`: the pull requests were not read), and `endedAt` when the last claim or pull request ended (`null`: not read).
 */
export type MilestoneClockFact = { primaries: { number: number, title: string }[], rows: ClockRow[], prsClose: number[] | null, endedAt: number | null };

/** The command runner `readFleetBuildIncidents` makes its `gh` call through: arguments in, the output out. */
export type FleetIncidentRunner = (commandArguments: string[]) => string;

/** An open incident, dated: its creation time in epoch ms, `NaN` when it does not parse. */
export type DatedIncident = { issue: FleetBuildIncident; openedAt: number; };

/** The inputs of the overdue incidents reading: the signal they trip, the instant, and the incidents that have stood open over the bound, oldest first. */
export type OverdueIncidentsInput = { signal: string; now: number; over: DatedIncident[]; };

/** The input of the fleet build mixed reading: the tick's instant and the open incident issues, `null` for a refused read. */
export type FleetBuildMixedInput = { now: number; incident: FleetBuildIncident[] | null; };

/** The input of the release-behind-main reading: the tick's instant and each repository's fact, `null` when the repositories could not be listed. */
export type ReleaseBehindInput = { now: number; behind: RepositoryFact[] | null; };

/** The input of the milestone clock reading: the tick's instant and the primary milestone's rows, `null` for an open-row list that was not read. */
export type MilestoneClockInput = { now: number; fact: MilestoneClockFact | null; };

/** A primary milestone, by its number and title. */
export type PrimaryMilestone = { number: number, title: string };

/** The inputs of the open-rows clock: the signal, the instant, the primary milestone and its fact. */
export type OpenRowsClockInput = { signal: string; now: number; primary: PrimaryMilestone; fact: MilestoneClockFact; };

/** The inputs of the idle clock: the open-rows inputs, the moment the idle started, and the bound in ms. */
export type IdleClockInput = OpenRowsClockInput & { since: number; bound: number; };

/** An order for the fleet's sessions, as {@link orgHealthOrders} gives it. */
export type OrgHealthOrder = { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string; };
