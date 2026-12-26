import type { Agent, IdlePr } from "./idle-claimant.types.ts";

/**
 * One claimed row. `idleSince` is the first tick of its holder's unbroken idle run, which the gate keeps (`claim-stalls.json`; `herdr` reports a status and never since
 * when): `null` is a holder whose idle start nobody recorded, and that is CANNOT TELL, never "idle for 0". `waitKinds` are the ROW's declared waits as the gate decides them.
 */
export type IdleClaim = { row: number, session: string, idleSince: number | null, waitKinds?: string[], prs?: IdlePr[] };

/** `no-pr`: idle, nothing open. `pr-idle`: a pull request is open and nothing is pending on it. */
export type IdleClaimIncident = { kind: "no-pr" | "pr-idle", row: number, session: string, pr: number | null, idleMinutes: number, ref: string };

/** One claimed row of one declared tracker, as the daily retro reads it (#4957): who holds it, since when, and what the holder has declared. `claimedAt` is the newest claim
 * record's own time; `null` is a record nobody could date, which is CANNOT TELL and not a claim that began today.
 */
export type ClaimedRow = { repo: string, row: number, session: string, claimedAt: number | null };

/** A holder's last `worker:state` declaration (`at` in ms) and when the holder's last turn began, if the wake ledger says (`turnStartedAt`, `lastDeliveredTo`'s). */
export type HolderState = { declaredAt: number | null, turnStartedAt: number | null };

/** The claims and the herdr listing one set of incidents is read from, at the clock `now`. */
export type IdleClaimsReading = { claims: IdleClaim[], agents: Agent[] | null, now: number };
/** One claim and the herdr listing its incidents are read from, at the clock `now`. */
export type IdleClaimReading = { claim: IdleClaim, agents: Agent[] | null, now: number };
/** One claim, with the start of its idle run, read at the clock `now`. */
export type IdleClaimSince = IdleClaimReading & { idleSince: number };
/** One claim's pull request, judged with the start of the claim's idle run, at the clock `now`. */
export type PrIdleInput = IdleClaimSince & { pr: IdlePr };
/** The inputs of the idle minutes a claim has been idle past M, judged against the pull requests given. */
export type IdleMinutesInput = { claim: IdleClaim, prs: IdlePr[], agents: Agent[] | null, now: number };
/** What names the episode of an incident: its pull request's number (or null for a row with none), its row, and when its idle run began. */
export type EpisodeRef = { pr: number | null, row: number, idleSince: number };
/** The count of incidents, and the first refs of them, as the daily pass prints them. */
export type IncidentSummary = { count: number, first: string[] };
/** A span of time, from one moment to another, as the Claude allowance's pauses are. */
export type PauseSpan = { from: number, to: number };
/** The inputs of the worker-hours idle figure: the claimed rows, the sessions with a pull request, each holder's state, the window, and the pauses. */
export type IdleClaimedHoursInput = { claims: ClaimedRow[], sessionsWithPr: ReadonlySet<string>, holders: ReadonlyMap<string, HolderState>, since: number, now: number, paused?: readonly PauseSpan[] };
/** The worker-hours idle figure: the hours, the claims read, the claims idle, and the rows that could not be dated. */
export type IdleClaimedHours = { hours: number, claims: number, idleClaims: number, undated: string[] };
/** The running totals of idle time over the claimed rows. */
export type IdleTotals = { ms: number, idleClaims: number, undated: string[] };
/** A listed agent, by its label and its status, as the incident reads the agents. */
export type AgentListing = { label: string, status: string };
/** The body a test runs inside a state directory it has written. */
export type WithStateBody = (stateDirectory: string) => void;
