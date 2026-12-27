import { openIncidentsOf } from "../ticket-port/open-incidents.ts";
import { repositoryVerdict } from "../trunk/release-behind-main.ts";
import { FIRST_READERS, FLEET_BUILD_INCIDENT_LINE, FLEET_BUILD_MIXED_HOURS, MAX_NAMED, MILESTONE_CLOCK_MINUTES, MS_PER_HOUR, MS_PER_MINUTE, OFFERED_TO, SIGNALS, ageText, clear, isoOf, unknown } from "./thresholds.ts";
import type { Reading } from "./index.types.ts";
import type { DatedIncident, FleetBuildIncident, FleetBuildMixedInput, IdleClockInput, MilestoneClockInput, OpenRowsClockInput, OrgHealthOrder, OverdueIncidentsInput, ReleaseBehindInput, FleetIncidentRunner } from "./fleet-build-readings.types.ts";
import { MACHINERY_SIGNALS } from "./hold-and-rerun-readings.ts";
export type { CanarySample, CanaryState, FlagRecord, SignalReading } from "../ticket-mode/seat-prompt/canary-state.types.ts";
export { emptyCanaryState, machineryFlagOn, parseCanaryState } from "../ticket-mode/seat-prompt/canary-state.ts";
import { REMEDY } from "./org-health-remedies.ts";

/**
 * The open issues labelled `incident` in `repo`, from one REST call on the core pool, kept when their body carries
 * {@link FLEET_BUILD_INCIDENT_LINE} on a line of its own. A pull request is not an incident and is dropped.
 * `null` is a refused or unparseable list, a stated unknown and never "no incident".
 * @param run the runner that makes the `gh` call from its arguments
 * @param repository the repository whose incidents are read
 */
export function readFleetBuildIncidents(run: FleetIncidentRunner, repository: string): FleetBuildIncident[] | null {
  const issues = openIncidentsOf(repository, run);
  if (issues === null) return null;
  return issues.filter((issue) => typeof issue.body === "string" && issue.body.split(/\r?\n/).some((line) => line.trim() === FLEET_BUILD_INCIDENT_LINE))
    .map(({ number, title, createdAt }) => ({ number, title, createdAt }));
}

/**
 * The box count the incident's title names (`Mixed Windows build across the fleet: <n> boxes behind <target>`), as the reading says it.
 * @param title the incident's title
 */
const boxesBehindOf = (title: string): string => {
  const count = /(\d+) boxes? behind/.exec(title);
  return count ? `${count[1]} boxes behind` : "box count not in its title";
};

/**
 * @param signal the signal that tripped
 * @returns who is ordered: the signal's first reader if it has one, then `ceo`, who takes every signal
 */
const readersOf = (signal: string): string[] => {
  const first = FIRST_READERS[signal];
  return [...(first ? [first] : []), OFFERED_TO];
};

/**
 * The offers the board truth signal made this tick, for the canary: its tripped readings, one per offer (or one for the set-keyed order).
 * `null` when the signal was not read at all or any of its readings is unknown: an unread board is never zero offers.
 * @param readings this tick's readings
 */
export function boardTruthOfferCount(readings: Reading[]): number | null {
  const truth = readings.filter((r) => r.signal === SIGNALS.BOARD_TRUTH);
  if (truth.length === 0 || truth.some((r) => r.status === "unknown")) return null;
  return truth.filter((r) => r.status === "tripped").length;
}

/**
 * ONE ORDER PER TRIPPED SIGNAL, to `ceo` (and to the signal's first reader where `FIRST_READERS` names one), the numbers in the prompt. THE PROMPT CARRIES THE OTHER TRIPPED SIGNALS, because a
 * session is delivered one order per tick (`repeating-lines.ts`' reason). An unknown or clear reading emits nothing here, and an incident-only reading is raised as an incident and orders no one.
 * @param readings every reading the tick made
 */
export function orgHealthOrders(readings: Reading[]): OrgHealthOrder[] {
  const tripped = readings.filter((r) => r.status === "tripped" && r.incidentOnly !== true);
  return tripped.flatMap((reading) => readersOf(reading.signal).map((session) => orgHealthOrder(session, reading, tripped)));
}

function orgHealthOrder(session: string, reading: Reading, tripped: Reading[]): OrgHealthOrder {
  return {
    session,
    cause: "org-health",
    subject: reading.signal,
    discriminator: (reading.discriminator as string),
    prompt: orgHealthPrompt(reading, tripped),
    causeKey: `${session}/org-health/${reading.discriminator}`,
  };
}

function orgHealthPrompt(reading: Reading, tripped: Reading[]): string {
  const others = tripped.filter((o) => o !== reading).map((o) => o.signal);
  const when = reading.firstTrippedAt ? ` It first tripped at ${isoOf(reading.firstTrippedAt)}.` : "";
  return `ORG HEALTH: \`${reading.signal}\` HAS TRIPPED. ${reading.detail}.${when}\n${REMEDY[reading.signal]}\n`
    + "This is asked because the org fixes what it is told about and does not look (the chairman, 2026-10-01): leave the place "
    + "better than you found it, and say on #928 what you found and did. It holds for two hours unchanged and stops when the "
    + `condition clears.${others.length > 0 ? `\nALSO TRIPPED (${others.length}): ${others.join(", ")}.` : ""}`;
}

/**
 * The fleet has stayed on mixed Windows builds for `FLEET_BUILD_MIXED_HOURS`. An open incident issue is the stopped line: `fleet-watch` files it on the
 * first mismatch, and it is closed only when the fleet reads one build, so an open one over the bound is a fleet that did not move forward. `incident` is {@link readFleetBuildIncidents}' answer,
 * `null` for a refused read, which is unknown and NEVER clear. An incident with no creation time makes the answer unknown unless another trips, as the sibling readings do.
 * @param input the tick's instant and the open incident issues
 * @param input.now the tick's instant, in epoch milliseconds
 * @param input.incident the open incident issues, `null` for a refused read
 */
export function fleetBuildMixedReading({ now, incident }: FleetBuildMixedInput): Reading {
  const signal = SIGNALS.FLEET_BUILD_MIXED;
  if (incident === null) return unknown(signal, "the open incident issues could not be read, so whether the fleet is on one Windows build is not known");
  if (incident.length === 0) return clear(signal);
  const dated = incident.map((issue) => ({ issue, openedAt: Date.parse(issue.createdAt) }));
  const over = dated.filter(({ openedAt }) => Number.isFinite(openedAt) && now - openedAt >= FLEET_BUILD_MIXED_HOURS * MS_PER_HOUR).toSorted((a, b) => a.openedAt - b.openedAt);
  if (over.length === 0) return undatedIncidentsReading(signal, dated);
  return overdueIncidentsReading({ signal, now, over });
}

function undatedIncidentsReading(signal: string, dated: DatedIncident[]): Reading {
  const undated = dated.filter(({ openedAt }) => !Number.isFinite(openedAt));
  return undated.length === 0 ? clear(signal)
    : unknown(signal, `${undated.length} open incident(s) carry no creation time, so how long the fleet has been mixed is not known`);
}

function overdueIncidentsReading({ signal, now, over }: OverdueIncidentsInput): Reading {
  const oldest = over[0];
  const named = over.slice(0, MAX_NAMED).map(({ issue, openedAt }) => `#${issue.number} (${boxesBehindOf(issue.title)}, open ${ageText(openedAt, now)})`);
  const more = over.length > MAX_NAMED ? `, and ${over.length - MAX_NAMED} more` : "";
  return { signal, status: "tripped", firstTrippedAt: oldest.openedAt + FLEET_BUILD_MIXED_HOURS * MS_PER_HOUR,
    discriminator: `${signal}@${oldest.issue.number}`,
    detail: `${over.length} build incident(s) have stood open over ${FLEET_BUILD_MIXED_HOURS} h with the fleet still on mixed Windows builds: ${named.join("; ")}${more}` };
}

/**
 * A DORA repository's `main` holds a shipped-path commit that no release carries, and the oldest is over 24 hours old. Beside
 * `release-run-failed`, which sees a release that ran and failed, this sees one that never started. ONE READING PER TRIPPED REPOSITORY, each with its own discriminator
 * (`release-behind-main@<repo>@<oldest sha>`), so a later commit does not re-raise it and one repository's order does not re-key another's. The verdicts are `release-behind-main.ts`'s.
 * A repository whose read was refused is UNKNOWN, never clear, and its being unknown does not hide another's trip: a trip and the unknowns are both returned.
 * @param input the tick's instant and each repository's release-behind fact
 * @param input.now the tick's instant, in epoch milliseconds
 * @param input.behind each repository's release-behind fact, `null` when the repositories could not be listed
 */
export function releaseBehindReadings({ now, behind }: ReleaseBehindInput): Reading[] {
  const signal = SIGNALS.RELEASE_BEHIND_MAIN;
  if (behind === null) return [unknown(signal, "the dora repositories could not be listed, so no repository is known to be level with its releases")];
  const verdicts = behind.map((fact) => repositoryVerdict(fact, now));
  const tripped = verdicts.filter((v) => v.verdict === "tripped")
    .map((v) => ({ signal, status: ("tripped" as const), firstTrippedAt: v.firstTrippedAt, discriminator: `${signal}@${v.discriminator}`, detail: v.detail }));
  const unread = verdicts.filter((v) => v.verdict === "unknown");
  const unreadReading = unread.length === 0 ? [] : [unknown(signal, `${unread.map((v) => v.detail).join("; ")}, so those repositories are not known to be level with their releases`)];
  return tripped.length === 0 && unread.length === 0 ? [{ ...clear(signal), detail: verdicts.map((v) => v.detail).join("; ") }] : [...tripped, ...unreadReading];
}

/**
 * THE PRIMARY MILESTONE HAS OPEN ROWS AND NOTHING CLAIMED OR IN A PULL REQUEST FOR `MILESTONE_CLOCK_MINUTES`. The outcome clock runs on open PRs and CLAIMED
 * rows, so a milestone whose rows are all unclaimed, parked or date-held had no clock at all. THIS ONE
 * CLOCKS THE MILESTONE AND NOT AN ITEM, and names the oldest open row with its state and whose move it is: the oldest that is not an `epic`, and the oldest epic only when every open row is one.
 * An epic is a container, not the next move, so it is named only when every open row is one.
 *
 * THE CLOCK STARTS AT THE LATER OF the last claim or pull request ending (`endedAt`) and the milestone's newest row opening: a row filed ten minutes ago has not been idle.
 * EACH REFUSED READ IS TESTED ONLY WHEN IT COULD MATTER, as `noMergeReading` tests its gap first: a start that has not reached the bound is clear whatever the pull-request
 * read says, so a refusal cannot turn a healthy tick into an unknown. Past it, an unread `endedAt` or an unread pull-request list is UNKNOWN: either could be what restarts it.
 *
 * NO PRIMARY MILESTONE IS CLEAR AND SAYS SO, and so is a primary milestone with no open row (nothing to alarm about). TWO marked primary is UNKNOWN: the rule is one at a time,
 * and a clock that picked one would be answering for `ceo`. THE KEY IS THE MILESTONE AND THE NAMED ROW, so a changed named row re-asks and a later tick naming the same one does not.
 *
 * @param input `fact` is `null` for an open-row list that was not read
 * @param input.now the tick's instant, in epoch milliseconds
 * @param input.fact the primary milestone's rows and the pull requests that close them, with when the last claim or PR ended; `null` for an open-row list that was not read
 */
export function milestoneClockReading({ now, fact }: MilestoneClockInput): Reading {
  const signal = SIGNALS.MILESTONE_CLOCK;
  if (fact === null) return unknown(signal, "the open rows could not be read, so the primary milestone's rows are not known");
  if (fact.primaries.length > 1) {
    return unknown(signal, `milestones ${fact.primaries.map((m) => m.number).join(" and ")} are all marked \`Primary: yes\`: the rule is one at a time, so the clock does not choose`);
  }
  const [primary] = fact.primaries;
  if (primary === undefined) {
    return { signal, status: "clear", detail: "no open row belongs to a milestone marked `Primary: yes` (none is marked, or the marked one has no open row)" };
  }
  return openRowsClockReading({ signal, now, primary, fact });
}

function openRowsClockReading({ signal, now, primary, fact }: OpenRowsClockInput): Reading {
  if (fact.rows.length === 0) return { signal, status: "clear", detail: `milestone ${primary.number} has no open row` };
  if (fact.rows.some((r) => r.claimed)) return clear(signal);
  if (fact.rows.some((r) => r.createdAt === null)) return unknown(signal, `a row of milestone ${primary.number} carries no creation time, so when it opened is not known`);
  const rowsOpened = Math.max(...fact.rows.map((r) => (r.createdAt as number)));
  const bound = MILESTONE_CLOCK_MINUTES * MS_PER_MINUTE;
  if (now - rowsOpened < bound) return clear(signal);
  if (fact.endedAt === null) return unknown(signal, `milestone ${primary.number} has been unclaimed since its newest row opened, but when the last claim or pull request ended was not read`);
  const since = Math.max(rowsOpened, fact.endedAt);
  if (now - since < bound) return clear(signal);
  return idleClockReading({ signal, now, primary, fact, since, bound });
}

function idleClockReading({ signal, now, primary, fact, since, bound }: IdleClockInput): Reading {
  if (fact.prsClose === null) return unknown(signal, `milestone ${primary.number} looks idle, but the open pull requests could not be read`);
  const owned = new Set(fact.rows.map((r) => r.number));
  if (fact.prsClose.some((n) => owned.has(n))) return clear(signal);
  const byAge = [...fact.rows].toSorted((a, b) => (a.createdAt as number) - (b.createdAt as number) || a.number - b.number);
  const oldest = byAge.find((row) => row.epic !== true) ?? byAge[0];
  const tripAt = since + bound;
  return { signal, status: "tripped", firstTrippedAt: tripAt, discriminator: `${signal}/${primary.number}@${oldest.number}`,
    detail: `milestone ${primary.number} (${primary.title}) has ${fact.rows.length} open row(s) and none is claimed or in a pull request for ${ageText(since, now)} (since ${isoOf(since)}, bound `
      + `${MILESTONE_CLOCK_MINUTES} min). The oldest open row is #${oldest.number}, ${oldest.state}; the next move is owed by ${oldest.owes}` };
}
export const STANDARD_MACHINERY_SIGNALS: readonly string[] = Object.freeze(Object.values(MACHINERY_SIGNALS));
/** The signals no source in this tool reads yet: recorded as `null` every tick, so a change that names one is told it is UNKNOWN and not that it passed. */
export const UNSOURCED_MACHINERY_SIGNALS: readonly string[] = Object.freeze([MACHINERY_SIGNALS.INCIDENTS_NOT_REAL, MACHINERY_SIGNALS.RATE_LIMIT_REFUSALS]);
