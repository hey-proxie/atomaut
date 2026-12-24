import { TICK_INTERVAL_MS, instant, observe, requireReader, span, withMeaning } from "./stall.ts";
import type { FixRowReader, Observation } from "./stall.ts";

const MINUTE_MS = 60_000;
const SHA_LENGTH = 7;
const MAX_NAMED = 5;
/** The annotation GitHub writes when a workflow's token lacks a permission. */
export const PERMISSION_ANNOTATION = /Resource not accessible/i;

export const DEFAULT_INCIDENT_CONFIG = Object.freeze({
  /** A tick record older than this many ticks means the gate is not running. */
  gateStaleTicks: 3,
  tickIntervalMs: TICK_INTERVAL_MS,
  /** Non-ready this long is fleet-watch's own definition of overdue (`DEFAULT_THRESHOLD_MS` there), so this is not a second opinion. */
  fleetThresholdMs: 10 * MINUTE_MS,
  /** A fleet-watch file older than this is not a reading of the fleet. */
  fleetStateMaxAgeMs: 30 * MINUTE_MS,
  /** The hourly drift check runs every hour: a record (or a mirror of it) older than two of them is not a reading of the fleet. */
  fleetDriftMaxAgeMs: 2 * 60 * MINUTE_MS,
});

/**
 * `failed` is the unit's own failed state and `failedAt` when it entered it; `lastRecordAt` is when a tick last COMPLETED (the record the tick writes at the
 *   end of `main()`), and `lastRunAt` when the unit last RAN, which a tick that died moves as well as one that finished
 */
export type GateUnitReading = { failed: boolean; failedAt?: number | string; lastRecordAt: number | string; lastRunAt: number | string };

/** One difference as control's `fleet:drift` records it, cut to what an announcement names: the box, the field, never an address. `carried` is a box that did not answer this hour. */
export type FleetDriftDifference = { box: string; field: string; has: string | null; wants: string; carried: boolean };
/**
 * `fleet-watch`'s mirror of control's hourly record (`runs/fleet-drift-mirror.json`), read: when the mirror was last written, and the record's own time, its
 * run of differences' start (`null` when there is none) and the facts an announcement needs. `unreadable` is true when the manifest could not be read, which
 * fails the check as a difference does. `reachable` of `total` boxes answered. `carryLost` names the boxes that did not answer and whose last known state the check
 * lost (its previous record existed and could not be read): they cannot be vouched for, so they fail the check too.
 */
export type FleetDriftReading = {
  readAt: number | string; checkedAt: number | string; firstSeenAt: number | string | null; unreadable: boolean; reachable: number; total: number;
  differences: FleetDriftDifference[]; carryLost: string[];
};

/** A mirror or record this far ahead of the clock is a clock fault or a wrong file, not a fresh reading. */
const CLOCK_SKEW_MS = 10 * MINUTE_MS;

const MANIFEST_UNREADABLE = "the pins manifest could not be read, so no box was compared";

const lostSentence = (boxes: string[]): string =>
  `the previous drift record could not be read, so what ${boxes.join(", ")} last read as is lost and ${boxes.length === 1 ? "it is" : "they are"} not known to be on the manifest`;

const hasPermissionAnnotation = (run: Record<string, any>): boolean =>
  Array.isArray(run.annotations) && run.annotations.some((note) => PERMISSION_ANNOTATION.test(String(note?.message ?? "")));

type IncidentOptions = {
        now: () => number; config?: Partial<typeof DEFAULT_INCIDENT_CONFIG>; log?: (line: string) => void;
        readers: {
            readTrunkRuns?: Function; readGateUnit?: Function; readFleetState?: Function; readCiRuns?: Function; readFleetDrift?: Function;
            readFixRow?: FixRowReader;
            readEpisodeStart?: (key: string) => Promise<number | null> | number | null;
        };
    };

type IncidentContext = Readonly<{ readers: IncidentOptions["readers"]; now: () => number; log: (line: string) => void; config: typeof DEFAULT_INCIDENT_CONFIG }>;

/**
 * The five incident kinds, each independently able to fail to ask. The 30-minute hold-down is the core's, so this file supplies only `firstSeenAt`: the
 * moment the condition began, taken from what the read holds and never "now", because a source that stamped the time it looked would restart the hold-down on every tick.
 * Going green returns the same key with `resolved: true`, which is how the core sends its one "cleared". A reader that fails yields cannot-ask and no event, never a false clear.
 * @param options the clock, the config overrides, the log and the readers
 * @param options.now the current time in ms
 * @param options.config overrides for `DEFAULT_INCIDENT_CONFIG`
 * @param options.log receives the lines of a failed read
 * @param options.readers one reader per kind, each returning what it reads from GitHub, the fleet files or control's record
 * @param options.readers.readTrunkRuns returns the runs of `trunk.yml` on `main`
 * @param options.readers.readGateUnit returns the work-tick unit's reading
 * @param options.readers.readFleetState returns the fleet-watch state
 * @param options.readers.readCiRuns returns the completed runs of every workflow
 * @param options.readers.readFleetDrift returns the mirror of control's drift record
 * @param options.readers.readFixRow optional; returns the fix row for an event key, which the message's meaning is read from
 * @param options.readers.readEpisodeStart optional; returns when the chairman was first told about the open episode for a key, or null
 */
export async function observeIncidents(options: IncidentOptions): Promise<Observation> {
  const { now, config: overrides = {}, log = console.error, readers } = options;
  const context = { readers, now, log, config: { ...DEFAULT_INCIDENT_CONFIG, ...overrides } };
  const parts = await Promise.all([
    observeTrunkRed(context),
    observeGateCrash(context),
    observeFleetDown(context),
    observeCiPermission(context),
    observeFleetDrift(context),
  ]);
  return { events: parts.flatMap((part) => part.events), cannotAsk: parts.flatMap((part) => part.cannotAsk), notApplicable: parts.flatMap((part) => part.notApplicable ?? []) };
}

function observeTrunkRed({ readers, now, log }: IncidentContext): Promise<Observation> {
  return observe("incident:trunk-red", async () => withMeaning(trunkRedEvents(await requireReader(readers, "readTrunkRuns")(), now()), readers, { log, now: now() }), log);
}

function observeGateCrash({ readers, now, log, config }: IncidentContext): Promise<Observation> {
  return observe("incident:gate-crash", async () => withMeaning(gateCrashEvents(await requireReader(readers, "readGateUnit")(), now(), config), readers, { log, now: now() }), log);
}

function observeFleetDown({ readers, now, log, config }: IncidentContext): Promise<Observation> {
  return observe("incident:fleet-down", async () => withMeaning(fleetDownEvents(await requireReader(readers, "readFleetState")(), now(), config), readers, { log, now: now() }), log);
}

function observeCiPermission({ readers, now, log }: IncidentContext): Promise<Observation> {
  return observe("incident:ci-permission", async () => withMeaning(ciPermissionEvents(await requireReader(readers, "readCiRuns")(), now()), readers, { log, now: now() }), log);
}

function observeFleetDrift({ readers, now, log, config }: IncidentContext): Promise<Observation> {
  return observe("incident:fleet-drift", async () => withMeaning(fleetDriftEvents(await requireReader(readers, "readFleetDrift")(), now(), config), readers, { log, now: now() }), log);
}

/**
 * CI that cannot do what it is for: a workflow whose NEWEST completed run carries a `Resource not accessible` annotation. Per
 * workflow, so a fixed workflow stops counting while a still-broken one keeps the incident open.
 * @param runs the completed runs of any workflow, in any order, each with its `annotations`
 * @param now the current time in ms
 */
export function ciPermissionEvents(runs: Record<string, any>[], now: number): Record<string, unknown>[] {
  const completed = newestFirst(runs).filter((run) => run.status === "completed");
  const broken = brokenWorkflowsOf(completed);
  const base = { key: "incident:ci-permission", kind: "incident", severity: "warning" };
  if (broken.length === 0) {
    return completed.length === 0 ? [] : [{ ...base, firstSeenAt: now, text: "CI permission failures have stopped.", links: [], resolved: true }];
  }
  const since = Math.min(...broken.map(({ streak }) => concludedAt(streak[streak.length - 1])));
  return [{ ...base, firstSeenAt: since, resolved: false, links: broken.map(({ streak }) => streak[0].html_url).filter(Boolean).slice(0, MAX_NAMED),
    text: `CI is refused a permission (\`Resource not accessible\`) in ${broken.map(({ name }) => name).join(", ")}, since ${span(now - since)} ago.` }];
}

function brokenWorkflowsOf(completed: Record<string, any>[]) {
  const byWorkflow: Map<string, Record<string, any>[]> = new Map();
  for (const run of completed) byWorkflow.set(String(run.name), [...(byWorkflow.get(String(run.name)) ?? []), run]);
  return [...byWorkflow.entries()]
    .map(([name, workflowRuns]) => ({ name, streak: currentStreak(workflowRuns, hasPermissionAnnotation) }))
    .filter(({ streak }) => streak.length > 0);
}

/**
 * The runs from the newest back, while each one is bad.
 * @param runs the runs, newest first
 * @param isBad says whether a run is bad
 */
function currentStreak(runs: Record<string, any>[], isBad: (run: Record<string, any>) => boolean) {
  const streak = [];
  for (const run of runs) {
    if (!isBad(run)) break;
    streak.push(run);
  }
  return streak;
}

/**
 * The run's time as the condition's start: when it CONCLUDED if it says so (a red run is red from the moment it fails, not from the
 * moment the push started it).
 * @param run a run as GitHub returns it
 */
function concludedAt(run: Record<string, any>): number {
  return instant(run.updated_at ?? run.created_at, "run.updated_at");
}

/**
 * Newest first, whatever order the reader returned.
 * @param runs the runs in any order
 */
function newestFirst(runs: Record<string, any>[]): Record<string, any>[] {
  if (!Array.isArray(runs)) throw new TypeError("runs: an array is required");
  return [...runs].sort((a, b) => concludedAt(b) - concludedAt(a));
}

/**
 * A box off the pins manifest, as control's hourly drift check recorded it (A11-205). Open while the record lists a difference, says the manifest could not be
 * read, or lost the state of a box that did not answer; resolved when it lists none. **`firstSeenAt` is the record's own start of the run** (it carries across hours while the run lasts), never the time of this
 * look. A mirror, or a record, older than two hours throws: a check that stopped leaves a clean-looking file, which is the false all-clear this module refuses.
 * Nothing answered and nothing differed is no event at all: it neither opens nor clears, because nothing was compared.
 * @param reading the mirror of control's drift record, as read
 * @param now the current time in ms
 * @param config the incident config, for the age limits
 */
export function fleetDriftEvents(reading: FleetDriftReading, now: number, config: typeof DEFAULT_INCIDENT_CONFIG): Record<string, unknown>[] {
  if (reading === null || typeof reading !== "object" || !Array.isArray(reading.differences)) throw new TypeError("the fleet drift reading needs a list of differences");
  assertFresh({ label: "mirror", at: reading.readAt, now, config });
  assertFresh({ label: "record", at: reading.checkedAt, now, config });
  const base = { key: "incident:fleet-drift", kind: "incident", severity: "warning", links: [] };
  const byBox = fieldsByBox(reading.differences);
  if (byBox.size === 0 && !reading.unreadable && reading.carryLost.length === 0) {
    return reading.reachable === 0 ? [] : [{ ...base, firstSeenAt: now, text: clearSentence(reading), resolved: true }];
  }
  if (reading.firstSeenAt === null) throw new TypeError("the fleet drift record lists a failure and no time it began");
  return [{ ...base, firstSeenAt: instant(reading.firstSeenAt, "firstSeenAt"), resolved: false, text: driftSentence(byBox, [reading.unreadable ? MANIFEST_UNREADABLE : "", reading.carryLost.length > 0 ? lostSentence(reading.carryLost) : ""]) }];
}

/**
 * Box to the fields it differs on, in the order the record lists them; a field of a box that did not answer says it is the last read.
 * @param differences the differences the record lists
 */
function fieldsByBox(differences: FleetDriftDifference[]): Map<string, string[]> {
  const byBox = new Map<string, string[]>();
  for (const { box, field, carried } of differences) byBox.set(box, [...(byBox.get(box) ?? []), carried ? `${field}, last read` : field]);
  return byBox;
}

function assertFresh({ label, at, now, config }: Readonly<{ label: string; at: number | string; now: number; config: typeof DEFAULT_INCIDENT_CONFIG }>): void {
  const age = now - instant(at, label);
  if (age > config.fleetDriftMaxAgeMs) throw new RangeError(`the fleet drift ${label} is ${span(age)} old`);
  if (-age > CLOCK_SKEW_MS) throw new RangeError(`the fleet drift ${label} is dated ${span(-age)} in the future`);
}

/**
 * What is wrong, in a sentence: the boxes off the manifest (the first five), then any other faults of the check itself.
 * @param byBox each box off the manifest, to the fields it differs on
 * @param otherFaults the faults of the check itself, empty strings for none
 */
function driftSentence(byBox: Map<string, string[]>, otherFaults: string[]): string {
  const boxes = [...byBox.entries()].slice(0, MAX_NAMED).map(([box, fields]) => `${box} (${fields.join(", ")})`).join(", ");
  const more = byBox.size > MAX_NAMED ? ` and ${byBox.size - MAX_NAMED} more` : "";
  const named = byBox.size === 0 ? "" : `${byBox.size} box${byBox.size === 1 ? "" : "es"} off the pins manifest: ${boxes}${more}`;
  return `The fleet is not on its pins manifest: ${[named, ...otherFaults].filter(Boolean).join("; ")}.`;
}

/**
 * What a clear claims is what was read: the boxes that answered, and how many did not.
 * @param reading the drift reading being cleared
 * @param reading.reachable how many boxes answered
 * @param reading.total how many boxes the check covers
 */
function clearSentence({ reachable, total }: FleetDriftReading): string {
  const notRead = total - reachable;
  return `Every fleet box that answered (${reachable} of ${total}) reads as the pins manifest again${notRead > 0 ? `; ${notRead} not read (no answer)` : ""}.`;
}

/**
 * Host or fleet down, as `fleet-watch` already decided it: workers non-ready since a time, the file it writes.
 * @param reading the fleet-watch state, as read
 * @param reading.state each worker's name to the time it went non-ready
 * @param reading.writtenAt when the file was written, when the reader knows it
 * @param now the current time in ms
 * @param config the incident config, for the threshold
 */
export function fleetDownEvents(reading: { state: Record<string, number | string>; writtenAt?: number | string; }, now: number, config: typeof DEFAULT_INCIDENT_CONFIG): Record<string, unknown>[] {
  const since = readFleetSince(reading, now, config);
  const overdue = Object.entries(since).filter(([, at]) => now - at >= config.fleetThresholdMs).sort(([, a], [, b]) => a - b);
  const base = { key: "incident:fleet-down", kind: "incident", severity: "critical", links: [] };
  if (overdue.length === 0) return [{ ...base, firstSeenAt: now, text: "Every worker is ready again.", resolved: true }];
  const names = overdue.slice(0, MAX_NAMED).map(([name]) => name).join(", ");
  const more = overdue.length > MAX_NAMED ? ` and ${overdue.length - MAX_NAMED} more` : "";
  return [{ ...base, firstSeenAt: overdue[0][1] + config.fleetThresholdMs, resolved: false,
    text: `The fleet is down: ${overdue.length} worker${overdue.length === 1 ? "" : "s"} not ready for over ${span(config.fleetThresholdMs)} (${names}${more}).` }];
}

/**
 * Worker name to the time it went non-ready, validated. The age is checked only when the reader knows when the file was written: a watcher that
 * stopped leaves a clean-looking file, which is the false all-clear this module exists to refuse.
 * @param reading the fleet-watch state, as read
 * @param now the current time in ms
 * @param config the incident config, for the maximum age of the file
 */
function readFleetSince(reading: unknown, now: number, config: typeof DEFAULT_INCIDENT_CONFIG): Record<string, number> {
  const { state, writtenAt } = (reading ?? {}) as { state?: unknown; writtenAt?: unknown };
  if (state === null || typeof state !== "object" || Array.isArray(state)) throw new TypeError("the fleet-watch state must be an object of name to time");
  if (writtenAt !== undefined && now - instant(writtenAt, "writtenAt") > config.fleetStateMaxAgeMs) {
    throw new RangeError(`the fleet-watch state was written ${span(now - instant(writtenAt, "writtenAt"))} ago`);
  }
  return Object.fromEntries(Object.entries(state).map(([name, since]) => [name, instant(since, `state.${name}`)]));
}

/**
 * The gate crashing: the unit reads failed, or no tick has COMPLETED for N intervals. The second is the dead-man's switch, and it reads the completion
 * record and not the unit's own timestamp, which a crashed tick moves exactly as a good one (#3040). Either alone is enough, and the event's start is the
 * earlier of the two. The text says which kind of silence it is: ticks still starting and not finishing (a crash), or no tick starting at all.
 * @param unit the work-tick unit's reading
 * @param now the current time in ms
 * @param config the incident config, for the tick interval and the stale limit
 */
export function gateCrashEvents(unit: GateUnitReading, now: number, config: typeof DEFAULT_INCIDENT_CONFIG): Record<string, unknown>[] {
  if (unit === null || typeof unit !== "object" || typeof unit.failed !== "boolean") throw new TypeError("the unit reading needs a boolean `failed`");
  const reasons = crashReasonsOf(unit, now, config);
  const base = { key: "incident:gate-crash", kind: "incident", severity: "critical", links: [] };
  if (reasons.length === 0) return [{ ...base, firstSeenAt: now, text: "The gate is ticking again.", resolved: true }];
  return [{ ...base, firstSeenAt: Math.min(...reasons.map((reason) => reason.at)), resolved: false,
    text: `The gate is down: ${reasons.map((reason) => reason.why).join(" and ")}.` }];
}

function crashReasonsOf(unit: GateUnitReading, now: number, config: typeof DEFAULT_INCIDENT_CONFIG): { at: number; why: string; }[] {
  const lastRecordAt = instant(unit.lastRecordAt, "lastRecordAt");
  const lastRunAt = instant(unit.lastRunAt, "lastRunAt");
  const staleAfter = config.gateStaleTicks * config.tickIntervalMs;
  const reasons: { at: number; why: string; }[] = [];
  if (unit.failed) reasons.push({ at: instant(unit.failedAt, "failedAt"), why: "the work-tick unit has failed" });
  if (now - lastRecordAt > staleAfter) reasons.push(silentTicksReason({ lastRecordAt, lastRunAt, now, staleAfter }));
  return reasons;
}

function silentTicksReason({ lastRecordAt, lastRunAt, now, staleAfter }: { lastRecordAt: number; lastRunAt: number; now: number; staleAfter: number; }): { at: number; why: string; } {
  const completed = `the last tick that COMPLETED was at ${new Date(lastRecordAt).toISOString()} (${span(now - lastRecordAt)} ago)`;
  const since = now - lastRunAt <= staleAfter
    ? `ticks are still starting (the unit last ran ${span(now - lastRunAt)} ago) and not finishing, so they are crashing`
    : `the unit has not run since either (it last ran ${span(now - lastRunAt)} ago), so the timer is not firing`;
  return { at: lastRecordAt + staleAfter, why: `${completed}, and ${since}` };
}

/**
 * `main` is red when the newest run that said `success` or `failure` said `failure`. A cancelled, skipped or still-running run says
 * nothing about `main` and is looked through (`trunk-red.ts`'s rule, restated because a leaf cannot import it). No verdict at all is no
 * event: there is nothing to say and nothing to clear.
 * @param runs the runs of `trunk.yml` on `main`, in any order
 * @param now the current time in ms
 */
export function trunkRedEvents(runs: Record<string, any>[], now: number): Record<string, unknown>[] {
  const verdicts = newestFirst(runs).filter((run) => run.status === "completed" && ["success", "failure"].includes(run.conclusion));
  if (verdicts.length === 0) return [];
  const base = { key: "incident:trunk-red", kind: "incident", severity: "critical" };
  if (verdicts[0].conclusion === "success") {
    return [{ ...base, firstSeenAt: now, text: "main is green again.", links: [verdicts[0].html_url].filter(Boolean), resolved: true }];
  }
  const streak = currentStreak(verdicts, (run) => run.conclusion === "failure");
  const since = concludedAt(streak[streak.length - 1]);
  return [{ ...base, firstSeenAt: since, resolved: false, links: [streak[0].html_url].filter(Boolean),
    text: `main is red: trunk.yml failed at ${String(streak[0].head_sha ?? "an unknown commit").slice(0, SHA_LENGTH)}, red for ${span(now - since)}.` }];
}
