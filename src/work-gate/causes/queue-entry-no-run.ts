/**
 * No `gh` in this file: its two reads and its dequeue are argument builders in `ticket-port/queue-entry-reads.ts`, run through the gate's `run`.
 * Of the repositories the gate reads, only the home one: the other scopes' queues are not asked.
 */
import { existsSync, readFileSync } from "node:fs";
import { armMerge as armPullRequest, armedAlready } from "../../pulls/arm-pr-program.ts";
import { machineryFlagOn, orgHealthOrders } from "../../org-health/fleet-build-readings.ts";
import { queueEntryNoRunReading, queueHeadAgeReading } from "../../org-health/claim-and-tick-readings.ts";
import { writeJsonObject } from "../../claims/claim-stall.ts";
import { TRACKER, githubTicketAdapter } from "../../ticket-port/github-adapter.ts";
import { dequeuePullRequestOf, mergeGroupRunCountOf, queueEntriesOf, type QueueEntry } from "../../ticket-port/queue-entry-reads.ts";
import { type ArmingPort, MS_PER_MINUTE } from "../vocabulary.ts";
import { attempt } from "../../lib/attempt.ts";
import type { GhRun } from "../index.types.ts";
import type {
  ClassifyByRunCountInput, EntriesWithoutRunInput, MemoryAfterTickInput, MemoryRecord, NoRunContext, NoRunFinding, NoRunMemory, NoRunOutcome, NoRunTick, Reads, Requeue,
  ShaCountInput, TickRead, WithoutRunResult,
} from "../queue-entry-no-run.types.ts";

/** The machinery flag that lets the gate name and re-queue an entry whose checks never started. */
export const QUEUE_ENTRY_NO_RUN_FLAG = "queue.queueEntryNoRun";

export const QUEUE_ENTRY_NO_RUN_FILE = "queue-entry-no-run.json";

/** How long an entry may stand `AWAITING_CHECKS` with no run before it is named: the row's figure. It is also the age past which `queue-head-age` trips, so the two agree on "too long". */
export const QUEUE_ENTRY_NO_RUN_MINUTES = 10;

/**
 * How long the same entry must have been seen with no run, across ticks, before it is acted on.
 * A group just built, or a run list that lags its creation by seconds, reads as no run for one tick. Dequeuing it there would rebuild every group behind it.
 */
export const QUEUE_ENTRY_NO_RUN_CONFIRM_MS = 60_000;

/** The kind a pull request's record is posted under; its comment carries the marker `queue-entry-no-run: <sha>`. */
const RECORD_KIND = "queue-entry-no-run-requeued";
const RECORD_MARKER = "queue-entry-no-run:";

const AWAITING_CHECKS = "AWAITING_CHECKS";
const QUEUE_BRANCH = "main";
const DAY_MS = 24 * 60 * MS_PER_MINUTE;
const DAYS_KEPT = 14;

const dayOf = (now: number): string => new Date(now).toISOString().slice(0, 10);
const firstLine = (cause: unknown): string => String((cause as Error)?.message ?? cause).split("\n", 1)[0].slice(0, 160);

/**
 * THE ONE PLACE THE GATE ASKS FOR IT: the org-health orders this tick owes, from `inspectQueue`'s two readings. FLAG OFF is none, and a tick that could not read the queue owes none.
 * The two signals ride `orgHealthOrders`, so a class that is not in `ORG_HEALTH_CLASSES` fails its test and not the gate.
 * The head age uses the same limit as the detector, so a stall of this shape shows at ten minutes and not at fifty.
 * @param context what one tick reads with: the scope, the runner, the flag state, the state directory, the time and the log
 */
export function queueEntryNoRunOrders(context: NoRunContext) {
  const outcome = inspectQueue(context);
  if (outcome === null) return [];
  const day = dayOf(context.now);
  return orgHealthOrders([queueEntryNoRunReading({ day, fact: outcome.fact }), queueHeadAgeReading({ day, head: outcome.head, limit: QUEUE_ENTRY_NO_RUN_MINUTES })]);
}

/**
 * ONE TICK OF THE DETECTOR AND ITS REMEDY. Reads the queue, names the entries with no run, re-queues the ones not re-queued before, and reports the rest as a repeat. NEVER THROWS: a refused queue read, a
 * memory that cannot be read or written, and every failed act leave the queue as it was and say so. FLAG OFF returns `null` and reads and writes nothing.
 * The once is written before the act, so a tick killed between the two never re-queues twice, and an attempt that failed still spends it.
 * An entry with no run again after its one re-queue is not re-queued again: it is an incident, raised as the reading.
 * @param context what one tick reads with: the scope, the runner, the flag state, the state directory, the time and the log
 */
export function inspectQueue(context: NoRunContext): NoRunOutcome | null {
  if (!machineryFlagOn(context.state, QUEUE_ENTRY_NO_RUN_FLAG)) return null;
  const path = `${context.stateDir}/${QUEUE_ENTRY_NO_RUN_FILE}`;
  const read = readTick(path, context);
  if (read === null) return null;
  const tick = tickOf(read, path, context);
  for (const finding of tick.order) {
    actOnFinding(finding, tick);
  }
  isMemoryKept(path, tick.next, context);
  return outcomeOf(tick);
}

function readTick(path: string, context: NoRunContext): TickRead | null {
  try {
    const memory = readNoRunMemory(path);
    return { memory, reads: readQueue(context) };
  } catch (error) {
    context.log(`queue-entry-no-run: nothing is named this tick, the queue or the record could not be read (${firstLine(error)}).\n`);
    return null;
  }
}

function tickOf(read: TickRead, path: string, context: NoRunContext): NoRunTick {
  const { reads, memory } = read;
  const { stalled } = entriesWithoutRun({ entries: reads.entries, runs: reads.runs, now: context.now });
  const next = memoryAfterTick({ memory, stalled, now: context.now });
  const port = (context.portFor ?? ((scope: string) => queueArmingPort(scope, context.run)))(context.scope);
  const order = [...stalled].toSorted((a, b) => a.entry.position - b.entry.position);
  return { context: context, path, reads, day: dayOf(context.now), next, port, order, repeats: [], requeued: [] };
}

function memoryAfterTick({ memory, stalled, now }: MemoryAfterTickInput): NoRunMemory {
  const suspect = Object.fromEntries(stalled.map(({ entry }) => [entry.headSha as string, memory.suspect[entry.headSha as string] ?? now]));
  return {
    suspect,
    requeued: Object.fromEntries(Object.entries(memory.requeued).filter(([, record]) => now - record.at < DAY_MS)),
    days: Object.fromEntries(Object.entries(memory.days).toSorted(([a], [b]) => b.localeCompare(a)).slice(0, DAYS_KEPT)),
  };
}

function actOnFinding(finding: NoRunFinding, tick: NoRunTick): void {
  const { entry } = finding;
  if (entry.pull === null) return logUnnamedEntry(entry, tick.context);
  const before = tick.next.requeued[String(entry.pull)];
  if (before !== undefined) {
    tick.repeats.push({ pull: entry.pull, sha: entry.headSha as string, minutes: finding.minutes, why: repeatWhy(before) });
    return;
  }
  if (tick.context.now - tick.next.suspect[entry.headSha as string] < QUEUE_ENTRY_NO_RUN_CONFIRM_MS) return;
  reQueueFinding(finding, entry.pull, tick);
}

function reQueueFinding(finding: NoRunFinding, pull: number, tick: NoRunTick): void {
  const { entry } = finding;
  const { next, day, context } = tick;
  next.requeued[String(pull)] = { sha: entry.headSha as string, at: context.now, outcome: "attempted" };
  next.days[day] = (next.days[day] ?? 0) + 1;
  if (!isMemoryKept(tick.path, next, context)) return unrecordAttempt(pull, tick);
  const outcome = requeueEntry(finding, context, tick.port);
  next.requeued[String(pull)].outcome = outcome;
  tick.requeued.push(pull);
  context.log(`queue-entry-no-run: #${pull} stood AWAITING_CHECKS ${finding.minutes} minutes with no run; ${outcome === "requeued" ? "dequeued and armed again" : `NOT re-queued -- ${outcome}`}.\n`);
}

function unrecordAttempt(pull: number, tick: NoRunTick): void {
  const { next, day } = tick;
  delete next.requeued[String(pull)];
  next.days[day] -= 1;
}

function logUnnamedEntry(entry: QueueEntry, context: NoRunContext): void {
  context.log(`queue-entry-no-run: the entry at position ${entry.position} has no run and names no pull request; it is not re-queued.\n`);
}

function outcomeOf(tick: NoRunTick): NoRunOutcome {
  const head = queueHead(tick.reads.entries);
  const headMinutes = head === null ? null : minutesStood(head, tick.context.now);
  return { fact: { today: tick.next.days[tick.day] ?? 0, repeats: tick.repeats }, requeued: tick.requeued, head: headReadingOf(head, headMinutes, tick.reads.runs) };
}

function queueHead(entries: readonly QueueEntry[]): QueueEntry | null {
  let first: QueueEntry | null = null;
  for (const entry of entries) {
    if (first === null || entry.position < first.position) first = entry;
  }
  return first;
}

/**
 * The reason a repeat stands as: when its pull request was re-queued, or why its one re-queue did not complete.
 * @param before the pull request's re-queue record, already known to be held
 */
function repeatWhy(before: Requeue): string {
  return before.outcome === "requeued" ? `re-queued at ${new Date(before.at).toISOString()}` : `its one re-queue did not complete: ${before.outcome}`;
}

/**
 * The head the outcome reports: the head pull request, the minutes it stood and the count of runs on its head, or `null` when the read holds no entry or its minutes do not parse.
 * @param head the head entry of the queue, or `null` when the read holds none
 * @param headMinutes the minutes the head stood, or `null` when its time does not parse
 * @param runs the runs read, by head sha
 */
function headReadingOf(head: QueueEntry | null, headMinutes: number | null, runs: ReadonlyMap<string, number | null>): NoRunOutcome["head"] {
  if (head === null || headMinutes === null) return null;
  return { pull: head.pull, minutes: headMinutes, state: head.state, runs: head.headSha === null ? null : runs.get(head.headSha) ?? null };
}

/**
 * Whole minutes since the entry was enqueued; `null` when GitHub's time does not parse, which names nothing (absence is not proof).
 * @param entry the queue entry
 * @param now the tick's time, in milliseconds
 */
export function minutesStood(entry: QueueEntry, now: number): number | null {
  const at = Date.parse(entry.enqueuedAt);
  return Number.isFinite(at) ? Math.max(0, Math.floor((now - at) / MS_PER_MINUTE)) : null;
}

/**
 * PURE. The entries that are `AWAITING_CHECKS` for MORE than the limit and for which the runs read says there are none. `runs` maps a group's head sha to its count of `merge_group` runs, or `null` for a
 * read that was not made or failed: such an entry is returned in `unread` and is NOT named, because a refused read is not an empty run list.
 * The runs are read, not the webhook feed, so the detector holds while `events.source` is `poll`; a refused runner names nothing and re-queues nothing.
 * @param options the queue's entries, the runs by head sha, and the time
 * @param options.entries the entries of the queue
 * @param options.runs each group's count of `merge_group` runs by head sha, `null` when unread
 * @param options.now the tick's time, in milliseconds
 */
export function entriesWithoutRun({ entries, runs, now }: EntriesWithoutRunInput): WithoutRunResult {
  const stalled: NoRunFinding[] = [];
  const unread: QueueEntry[] = [];
  for (const entry of entries) {
    const minutes = minutesPastLimit(entry, now);
    if (minutes !== null) classifyByRunCount({ entry, minutes, runs, stalled, unread });
  }
  return { stalled, unread };
}

function classifyByRunCount({ entry, minutes, runs, stalled, unread }: ClassifyByRunCountInput): void {
  if (entry.headSha === null) return;
  const count = runs.get(entry.headSha);
  if (count === undefined || count === null) unread.push(entry);
  else if (count === 0) stalled.push({ entry, minutes });
}

function minutesPastLimit(entry: QueueEntry, now: number): number | null {
  const minutes = minutesStood(entry, now);
  const isStale = entry.state === AWAITING_CHECKS && minutes !== null && minutes > QUEUE_ENTRY_NO_RUN_MINUTES;
  return isStale ? minutes : null;
}

/**
 * The memory's text, or the empty memory when there is no file. A file that is there and does not parse THROWS: a memory read as empty would re-queue a pull request a second time.
 * @param path the memory file's path
 */
export function readNoRunMemory(path: string): NoRunMemory {
  if (!existsSync(path)) return { suspect: {}, requeued: {}, days: {} };
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  const [suspect, requeued, days] = [recordOrNull(parsed?.suspect), recordOrNull(parsed?.requeued), recordOrNull(parsed?.days)];
  if (suspect === null || requeued === null || days === null) throw new Error(`${path} is not { suspect, requeued, days }`);
  return { suspect, requeued, days };
}

/**
 * The value as a record, or `null` when it is not an object (an array is not one).
 * @param value the parsed value
 */
function recordOrNull(value: unknown): MemoryRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, any> : null;
}

/**
 * The arming port the gate re-queues through: the ticket adapter's comment, and `armMerge` READ BACK from the pull request, because an exit code is not "armed" (#1022).
 * @param scope the repository whose queue the port acts on
 * @param run the gate's `gh` runner: an argument list in, its output out
 */
export function queueArmingPort(scope: string, run: GhRun): ArmingPort {
  const tickets = githubTicketAdapter({ run, scope });
  return {
    postDecision: (ref, decision) => tickets.postDecision(ref, decision),
    armMerge(ref) {
      const [repository, number] = ref.id.split("#", 2);
      armPullRequest({ number, repo: repository }, { run, sleep: () => "ok", error: () => {} });
      return armedAlready({ number, repo: repository, run, error: () => {} }) !== null;
    },
  };
}

/**
 * The queue and the runs of the entries that could be named, and of the head. A run read that fails is `null` for that group, said once. THROWS when the queue itself cannot be read.
 * @param context what one tick reads with: the scope, the runner, the time and the log
 */
function readQueue(context: NoRunContext): Reads {
  const entries = queueEntriesOf({ repo: context.scope, branch: QUEUE_BRANCH, run: context.run });
  const head = queueHead(entries);
  const runs = new Map<string, number | null>();
  for (const entry of entries) {
    const sha = shaToCountRunsOf({ entry, head, runs, now: context.now });
    if (sha !== null) runs.set(sha, readRunCount(entry, sha, context));
  }
  return { entries, runs };
}

function shaToCountRunsOf({ entry, head, runs, now }: ShaCountInput): string | null {
  const isAskable = entry === head || entry.state === AWAITING_CHECKS;
  const minutes = minutesStood(entry, now);
  const isCandidate = entry.headSha !== null && !runs.has(entry.headSha) && isAskable && minutes !== null && minutes > QUEUE_ENTRY_NO_RUN_MINUTES;
  return isCandidate ? entry.headSha : null;
}

function readRunCount(entry: QueueEntry, sha: string, context: NoRunContext): number | null {
  try {
    return mergeGroupRunCountOf({ repo: context.scope, sha, run: context.run });
  } catch (error) {
    context.log(`queue-entry-no-run: the runs of #${entry.pull ?? "?"}'s group could not be read (${firstLine(error)}); it is not named this tick.\n`);
    return null;
  }
}

/**
 * The one re-queue. Returns what it came to: `requeued`, or why it did not (the dequeue refused, or the pull request does not read as armed after it). Never throws.
 * @param finding the entry the detector named, with its minutes
 * @param context what one tick reads with: the scope, the runner, the time and the log
 * @param port the port the pull request is re-armed through
 */
function requeueEntry(finding: NoRunFinding, context: NoRunContext, port: ArmingPort): string {
  const { entry } = finding;
  if (entry.pullId === null || entry.pull === null) return "the entry names no pull request to dequeue";
  const dequeueProblem = dequeueProblemOf(entry.pullId, context);
  if (dequeueProblem !== null) return dequeueProblem;
  const rearmProblem = rearmProblemOf(port, `${context.scope}#${entry.pull}`);
  if (rearmProblem !== null) return rearmProblem;
  postRecord(finding, context, port);
  return "requeued";
}

function dequeueProblemOf(pullId: string, context: NoRunContext): string | null {
  try {
    dequeuePullRequestOf({ pullId, run: context.run });
    return null;
  } catch (error) {
    return `the dequeue failed: ${firstLine(error)}`;
  }
}

function rearmProblemOf(port: ArmingPort, id: string): string | null {
  try {
    return port.armMerge({ host: TRACKER, id }) ? null : "the dequeue went through and the pull request does not read as armed";
  } catch (error) {
    return `the dequeue went through and the re-arm failed: ${firstLine(error)}`;
  }
}

/**
 * The record on the pull request, once. A failure to post it is said and does not undo the re-queue.
 * @param finding the entry the detector named, with its minutes
 * @param context what one tick reads with: the scope, the time, the log and the pull requests read
 * @param port the port the record is posted through
 */
function postRecord(finding: NoRunFinding, context: NoRunContext, port: ArmingPort): void {
  const { entry, minutes } = finding;
  const pr = context.prs?.find((candidate) => Number(candidate?.number) === entry.pull);
  const marker = `${RECORD_MARKER} ${entry.headSha}`;
  if ((pr?.comments ?? []).some((comment: any) => String(comment?.body ?? "").includes(marker))) return;
  const posted = attempt(() => port.postDecision({ tracker: TRACKER, scope: context.scope, id: entry.pull as number }, { role: "work-gate", runId: `tick-${context.now}`, kind: RECORD_KIND, text:
      `**work-gate, ${RECORD_KIND}:** this pull request's merge-queue entry stood \`AWAITING_CHECKS\` for ${minutes} minutes and no \`merge_group\` run was ever created for its group (\`${entry.headSha}\`). `
      + `The gate took it out of the queue and armed it again (agent-org#1195, flag \`${QUEUE_ENTRY_NO_RUN_FLAG}\`). It is re-queued once: a second entry with no run is an incident for \`product-manager\`.\n\n<!-- ${marker} -->` }));
  if (!posted.ok) context.log(`queue-entry-no-run: #${entry.pull} was re-queued; the record could not be posted (${firstLine(posted.error)}).\n`);
}

function isMemoryKept(path: string, memory: NoRunMemory, context: NoRunContext): boolean {
  try {
    writeJsonObject(path, memory);
    return true;
  } catch (error) {
    context.log(`queue-entry-no-run: the record was not kept (${firstLine(error)}); nothing is re-queued until it can be.\n`);
    return false;
  }
}
