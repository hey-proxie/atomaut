// @ts-check
/**
 * A check outlives its run: a listed line is copied once into a record of its own, which stays open until its runner closes it with one line of evidence. Which record stands for which line a run lists, what its ticket's plan says of it, and when a closed one is dropped.
 */
import { ownerOf } from "../../brief-text/ticket-lines/done-when.ts";
import { lineKey } from "../../brief-text/ticket-lines/line-key.ts";
import { isBoardMoved, isMovedLine } from "../../pool-ticket-text/after-merge-move/moved-line.ts";
import type { CheckRecord, ChecksFile } from "../check-record.types.ts";
import type { ListedRun, PlannedCheck, PlannedSeeding, Seeding } from "../checks.types.ts";
import { UNPLANNED_RUNNER } from "./runners.ts";

/** How long a closed check is kept once its run no longer lists it, so a repeated close is answered from it. */
export const CLOSED_KEPT_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * A check's id: its ticket and its 1-based place in the run's After-merge list, or a place past every one taken when an earlier run's check holds that one. PURE.
 * @param key the ticket key
 * @param place the 1-based place of the line in the run's list
 */
export const checkIdOf = (key: string, place: number): string => `${key}#${place}`;

/**
 * Each line a run listed, with the id of the check it is.
 * @param run the run that listed the lines
 */
const listedLines = (run: ListedRun) => (run.afterMerge ?? []).map(({ line }, index) => ({ id: checkIdOf(run.ticket.key, index + 1), line }));

/**
 * Whether the After-merge `line` is the Before-merge `quoted` line as the board moved it, compared by {@link lineKey} so a copy with other quotes still names it. PURE.
 * @param line the After-merge line
 * @param quoted the Before-merge line the plan quotes
 */
const isMovedLoosely = (line: string, quoted: string): boolean => isBoardMoved(line) && lineKey(line).startsWith(`${lineKey(quoted).replace(/\.$/, "")}. `);

/**
 * Whether a plan's `quoted` line names the After-merge `line`: it is the line, in the spelling {@link lineKey} compares, or the Before-merge line the board moved to it. PURE.
 * @param quoted the line the plan quotes
 * @param line the After-merge line
 */
export const doesNameLine = (quoted: string, line: string): boolean => lineKey(quoted) === lineKey(line) || isMovedLine(line, quoted) || isMovedLoosely(line, quoted);

/**
 * The plan's word on a listed line: the last bullet that names it. Undefined for a line the plan does not name. PURE.
 * @param line the listed line
 * @param planned the planned checks of the ticket
 */
const plannedFor = (line: string, planned: readonly PlannedCheck[]): PlannedCheck | undefined => planned.findLast((check) => doesNameLine(check.line, line));

/**
 * What a planned line gives its record: the plan's runner, its escalation item, what the board watches for from `now`, and what would close it. PURE.
 * @param planned the plan's word on the line
 * @param planned.runner the runner the plan names
 * @param planned.escalation the escalation item of a person's check, when the plan names one
 * @param planned.observe what the board watches for, when the plan names it
 * @param planned.evidence what would close the check
 * @param planned.window how long after release the check may first run, in milliseconds
 * @param planned.ticket the title of the work a `ticket` check needs
 * @param now the time the board starts to watch
 */
const plannedFields = ({ runner, escalation, observe, evidence, window, ticket }: PlannedCheck, now: number): Pick<CheckRecord, "runner" | "escalation" | "observe" | "evidence" | "windowMs" | "work"> =>
  ({ runner, ...(ticket !== undefined && { work: { title: ticket, from: "plan" as const } }), ...(escalation !== undefined && { escalation }), ...(observe !== undefined && { observe: { spec: observe, from: now } }), evidence, ...(window !== undefined && { windowMs: window }) });

/**
 * Whether the check `existing` was closed before `run` finished, so its record is an earlier run's and not this run's line. PURE.
 * @param existing the check on record
 * @param run the run that lists the line
 */
const isClosedBeforeRun = (existing: CheckRecord, run: ListedRun): boolean => existing.closedAt !== undefined && run.finishedAt !== undefined && run.finishedAt > existing.closedAt;

/**
 * The record in `file` of each line `run` lists, in the run's order, or null while one of them has none of this run's: it is not copied yet. PURE.
 * @param file the checks on record
 * @param run the run whose lines are read
 */
export function recordsOfListed(file: ChecksFile, run: ListedRun): CheckRecord[] | null {
  const records = listedLines(run).map((listed) => file.checks[idOfListed(file.checks, run, listed)]);
  return records.every((record) => record !== undefined && !isClosedBeforeRun(record, run)) ? records : null;
}

/**
 * Whether a run lists its line anew over the check `existing`: the ticket was run again and merged after the check was closed, and that close is posted (or cannot be), so the new run's line is a new check and
 * the old close is not lost. PURE.
 * @param existing the check on record
 * @param run the run that lists the line
 */
const isListedAnew = (existing: CheckRecord, run: ListedRun): boolean => existing.posted !== undefined && isClosedBeforeRun(existing, run);

/** A line as a run listed it, at the id of its place in the run's list. */
type ListedLine = ReturnType<typeof listedLines>[number];

const placeOf = (id: string): number => Number(id.slice(id.lastIndexOf("#") + 1));

/**
 * The id of the check in `checks` that stands for the `line` `run` lists at the place `id` names: `id`, unless a check of another line holds that place and is not replaced by this run. An earlier run's check is never written over while it
 * is open, so the line is then the ticket's check that holds it, or a new one past every place taken. PURE.
 * @param checks the checks on record, by id
 * @param run the run that lists the line
 * @param given the listed line
 * @param given.id the id of the place the run lists the line at
 * @param given.line the line as the run lists it
 */
function idOfListed(checks: ChecksFile["checks"], run: ListedRun, { id, line }: ListedLine): string {
  const there = checks[id];
  if (there === undefined || lineKey(there.line) === lineKey(line)) return id;
  const own = Object.values(checks).filter((check) => check.key === run.ticket.key);
  const held = own.find((check) => lineKey(check.line) === lineKey(line) && !isClosedBeforeRun(check, run));
  if (held !== undefined) return held.id;
  if (isListedAnew(there, run)) return id;
  return checkIdOf(run.ticket.key, Math.max((run.afterMerge ?? []).length, ...own.map((check) => placeOf(check.id))) + 1);
}

/**
 * The ids of every check in `file` that the `runs` list, and of every place they list one at, so an earlier run's check there is not copied over once pruned. PURE.
 * @param file the checks on record
 * @param runs the runs whose lines are read
 */
export const listedIds = (file: ChecksFile, runs: readonly ListedRun[]): Set<string> =>
  new Set(runs.flatMap((run) => listedLines(run).flatMap((listed) => [listed.id, idOfListed(file.checks, run, listed)])));

/**
 * The tickets whose runs list a line {@link seedChecks} would copy: the ones whose plans it needs. PURE.
 * @param file the checks on record
 * @param runs the runs whose lines are read
 */
export const ticketsToSeed = (file: ChecksFile, runs: readonly ListedRun[]): Set<string> =>
  new Set(runs.filter((run) => listedLines(run).some((listed) => isUnseeded(file.checks, run, listed))).map((run) => run.ticket.key));

/**
 * Whether a seeding copies the line `run` lists at `listed`: `checks` holds no check for it, or only one closed and posted before this run finished. PURE.
 * @param checks the checks on record, by id
 * @param run the run that lists the line
 * @param listed the listed line
 */
function isUnseeded(checks: ChecksFile["checks"], run: ListedRun, listed: ListedLine): boolean {
  const held = checks[idOfListed(checks, run, listed)];
  return held === undefined || isListedAnew(held, run);
}

/**
 * Copy every listed After-merge line that has no record yet into one, open, and every line of a run that merged again after its check was closed. Its owner is read again from the line, since an older run record
 * holds the owner its old reader gave. A line its ticket's plan names (`planned`, by ticket) takes the plan's runner, escalation item, watch and evidence; any other line runs as its owner says. Returns
 * `file` itself when nothing is new. PURE.
 * A check outlives its run: a listed line is copied once into a record of its own, which stays open until its runner closes it with one line of evidence.
 * @param file the checks on record
 * @param runs the runs whose listed lines are copied
 * @param seeding the time of the seeding, and the planned checks
 * @param seeding.now the time of the seeding
 * @param seeding.planned the planned checks of each ticket, by ticket key
 */
export function seedChecks(file: ChecksFile, runs: readonly ListedRun[], seeding: Seeding): ChecksFile {
  const { now, planned = new Map() } = seeding;
  const checks: Record<string, CheckRecord> = { ...file.checks };
  for (const run of runs) {
    const unseeded = listedLines(run).filter((each) => isUnseeded(checks, run, each));
    for (const listed of unseeded) {
      const id = idOfListed(checks, run, listed);
      checks[id] = recordOf({ id, line: listed.line }, run, { now, planned });
    }
  }
  return ticketsToSeed(file, runs).size === 0 ? file : { checks };
}

/**
 * The open record `id` that a seeding at `now` makes of the `line` `run` lists, with what its ticket's plan in `planned` says of it. PURE.
 * @param given the listed line
 * @param given.id the id of the check
 * @param given.line the line as the run lists it
 * @param run the run that lists the line
 * @param options the seeding's time and plans
 * @param options.now the time of the seeding
 * @param options.planned the planned checks of each ticket, by ticket key
 */
function recordOf({ id, line }: ListedLine, run: ListedRun, { now, planned }: PlannedSeeding): CheckRecord {
  const plan = plannedFor(line, planned.get(run.ticket.key) ?? []);
  return { id, key: run.ticket.key, url: run.ticket.url ?? null, line, owner: ownerOf(line), runner: UNPLANNED_RUNNER, ...(plan !== undefined && plannedFields(plan, now)), listedAt: run.finishedAt ?? now, state: "open" };
}

/**
 * Drop the checks closed more than {@link CLOSED_KEPT_MS} ago that no run lists any more: one a run still lists would be copied again, open. Returns `file` itself when none goes. PURE.
 * @param file the checks on record
 * @param now the time of the pruning
 * @param listed the ids that a run still lists
 */
export function pruneChecks(file: ChecksFile, now: number, listed: ReadonlySet<string>): ChecksFile {
  const kept = Object.values(file.checks).filter((check) => check.closedAt === undefined || now - check.closedAt <= CLOSED_KEPT_MS || listed.has(check.id));
  return kept.length === Object.keys(file.checks).length ? file : { checks: Object.fromEntries(kept.map((check) => [check.id, check])) };
}
