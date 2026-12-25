/**
 * No `gh` in this file: its two reads and its dequeue are argument builders in `ticket-port/queue-entry-reads.ts`, run through the gate's `run`.
 * Of the repositories the gate reads, only the home one: the other scopes' queues are not asked.
 */
import { existsSync, readFileSync } from "node:fs";
import { armMerge as armPullRequest, armedAlready } from "../../pulls/arm-pr.ts";
import { machineryFlagOn, orgHealthOrders, type CanaryState } from "../../org-health/fleet-build-readings.ts";
import { queueEntryNoRunReading, queueHeadAgeReading } from "../../org-health/claim-and-tick-readings.ts";
import type { QueueNoRunFact } from "../../org-health/claim-and-tick-readings.types.ts";
import { writeJsonObject } from "../../claims/claim-stall.ts";
import { TRACKER, githubTicketAdapter } from "../../ticket-port/github-adapter.ts";
import { dequeuePullRequestOf, mergeGroupRunCountOf, queueEntriesOf, type QueueEntry } from "../../ticket-port/queue-entry-reads.ts";
import { type ArmingPort, MS_PER_MINUTE } from "../vocabulary.ts";
import { attempt } from "../../lib/attempt.ts";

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

type Run = (args: string[]) => string;

/** One re-queue: the group it was for, when, and what it came to (`requeued`, `attempted` before the act's result is known, or why it failed). */
type Requeue = { sha: string; at: number; outcome: string };

/**
 * What the gate remembers between ticks: when each entry was first seen with no run, each pull request it re-queued, and the re-queues per UTC day.
 * The re-queues are counted here, not in the failure ledger: `class-repeat` reads that ledger over all time, so two pull requests would file a class row for the measurement itself.
 */
export type NoRunMemory = { suspect: Record<string, number>; requeued: Record<string, Requeue>; days: Record<string, number> };

export type NoRunContext = {
  scope: string; run: Run; state: CanaryState; stateDir: string; now: number; log: (line: string) => void;
  portFor?: (scope: string) => ArmingPort; prs?: readonly any[];
};

/** An entry named by the detector, with how long it has stood. */
export type NoRunFinding = { entry: QueueEntry; minutes: number };

const dayOf = (now: number): string => new Date(now).toISOString().slice(0, 10);
const firstLine = (cause: unknown): string => String((cause as Error)?.message ?? cause).split("\n")[0].slice(0, 160);

type Reads = { entries: QueueEntry[]; runs: Map<string, number | null> };
type TickRead = { reads: Reads; memory: NoRunMemory };

type NoRunTick = {
  ctx: NoRunContext; path: string; reads: Reads; day: string; next: NoRunMemory; port: ArmingPort;
  order: NoRunFinding[]; repeats: QueueNoRunFact["repeats"]; requeued: number[];
};

/** What one tick read and did, for the two readings. */
export type NoRunOutcome = { fact: QueueNoRunFact; head: { pull: number | null; minutes: number; state: string; runs: number | null } | null; requeued: number[] };

/**
 * THE ONE PLACE THE GATE ASKS FOR IT: the org-health orders this tick owes, from `inspectQueue`'s two readings. FLAG OFF is none, and a tick that could not read the queue owes none.
 * The two signals ride `orgHealthOrders`, so a class that is not in `ORG_HEALTH_CLASSES` fails its test and not the gate.
 * The head age uses the same limit as the detector, so a stall of this shape shows at ten minutes and not at fifty.
 * @param ctx what one tick reads with: the scope, the runner, the flag state, the state directory, the time and the log
 */
export function queueEntryNoRunOrders(ctx: NoRunContext) {
  const outcome = inspectQueue(ctx);
  if (outcome === null) return [];
  const day = dayOf(ctx.now);
  return orgHealthOrders([queueEntryNoRunReading({ day, fact: outcome.fact }), queueHeadAgeReading({ day, head: outcome.head, limit: QUEUE_ENTRY_NO_RUN_MINUTES })]);
}

/**
 * ONE TICK OF THE DETECTOR AND ITS REMEDY. Reads the queue, names the entries with no run, re-queues the ones not re-queued before, and reports the rest as a repeat. NEVER THROWS: a refused queue read, a
 * memory that cannot be read or written, and every failed act leave the queue as it was and say so. FLAG OFF returns `null` and reads and writes nothing.
 * The once is written before the act, so a tick killed between the two never re-queues twice, and an attempt that failed still spends it.
 * An entry with no run again after its one re-queue is not re-queued again: it is an incident, raised as the reading.
 * @param ctx what one tick reads with: the scope, the runner, the flag state, the state directory, the time and the log
 */
export function inspectQueue(ctx: NoRunContext): NoRunOutcome | null {
  if (!machineryFlagOn(ctx.state, QUEUE_ENTRY_NO_RUN_FLAG)) return null;
  const path = `${ctx.stateDir}/${QUEUE_ENTRY_NO_RUN_FILE}`;
  const read = readTick(path, ctx);
  if (read === null) return null;
  const tick = tickOf(read, path, ctx);
  for (const finding of tick.order) {
    actOnFinding(finding, tick);
  }
  remember(path, tick.next, ctx);
  return outcomeOf(tick);
}

function readTick(path: string, ctx: NoRunContext): TickRead | null {
  try {
    const memory = readNoRunMemory(path);
    return { memory, reads: readQueue(ctx) };
  } catch (error) {
    ctx.log(`queue-entry-no-run: nothing is named this tick, the queue or the record could not be read (${firstLine(error)}).\n`);
    return null;
  }
}

function tickOf(read: TickRead, path: string, ctx: NoRunContext): NoRunTick {
  const { reads, memory } = read;
  const { stalled } = entriesWithoutRun({ entries: reads.entries, runs: reads.runs, now: ctx.now });
  const next = memoryAfterTick({ memory, stalled, now: ctx.now });
  const port = (ctx.portFor ?? ((scope: string) => queueArmingPort(scope, ctx.run)))(ctx.scope);
  const order = [...stalled].sort((a, b) => a.entry.position - b.entry.position);
  return { ctx, path, reads, day: dayOf(ctx.now), next, port, order, repeats: [], requeued: [] };
}

function memoryAfterTick({ memory, stalled, now }: { memory: NoRunMemory; stalled: NoRunFinding[]; now: number }): NoRunMemory {
  const suspect = Object.fromEntries(stalled.map(({ entry }) => [entry.headSha as string, memory.suspect[entry.headSha as string] ?? now]));
  return {
    suspect,
    requeued: Object.fromEntries(Object.entries(memory.requeued).filter(([, record]) => now - record.at < DAY_MS)),
    days: Object.fromEntries(Object.entries(memory.days).sort(([a], [b]) => b.localeCompare(a)).slice(0, DAYS_KEPT)),
  };
}

function actOnFinding(finding: NoRunFinding, tick: NoRunTick): void {
  const { entry } = finding;
  if (entry.pull === null) return logUnnamedEntry(entry, tick.ctx);
  const before = tick.next.requeued[String(entry.pull)];
  if (before !== undefined) {
    tick.repeats.push({ pull: entry.pull, sha: entry.headSha as string, minutes: finding.minutes, why: repeatWhy(before) });
    return;
  }
  if (tick.ctx.now - tick.next.suspect[entry.headSha as string] < QUEUE_ENTRY_NO_RUN_CONFIRM_MS) return;
  reQueueFinding(finding, entry.pull, tick);
}

function reQueueFinding(finding: NoRunFinding, pull: number, tick: NoRunTick): void {
  const { entry } = finding;
  const { next, day, ctx } = tick;
  next.requeued[String(pull)] = { sha: entry.headSha as string, at: ctx.now, outcome: "attempted" };
  next.days[day] = (next.days[day] ?? 0) + 1;
  if (!remember(tick.path, next, ctx)) return unrecordAttempt(pull, tick);
  const outcome = requeueEntry(finding, ctx, tick.port);
  next.requeued[String(pull)].outcome = outcome;
  tick.requeued.push(pull);
  ctx.log(`queue-entry-no-run: #${pull} stood AWAITING_CHECKS ${finding.minutes} minutes with no run; ${outcome === "requeued" ? "dequeued and armed again" : `NOT re-queued -- ${outcome}`}.\n`);
}

function unrecordAttempt(pull: number, tick: NoRunTick): void {
  const { next, day } = tick;
  delete next.requeued[String(pull)];
  next.days[day] -= 1;
}

function logUnnamedEntry(entry: QueueEntry, ctx: NoRunContext): void {
  ctx.log(`queue-entry-no-run: the entry at position ${entry.position} has no run and names no pull request; it is not re-queued.\n`);
}

function outcomeOf(tick: NoRunTick): NoRunOutcome {
  const head = queueHead(tick.reads.entries);
  const headMinutes = head === null ? null : minutesStood(head, tick.ctx.now);
  return { fact: { today: tick.next.days[tick.day] ?? 0, repeats: tick.repeats }, requeued: tick.requeued, head: headReadingOf(head, headMinutes, tick.reads.runs) };
}

function queueHead(entries: readonly QueueEntry[]): QueueEntry | null {
  return entries.reduce<QueueEntry | null>((first, entry) => (first === null || entry.position < first.position ? entry : first), null);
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
export function entriesWithoutRun({ entries, runs, now }: { entries: readonly QueueEntry[]; runs: ReadonlyMap<string, number | null>; now: number; }): { stalled: NoRunFinding[]; unread: QueueEntry[] } {
  const stalled: NoRunFinding[] = [];
  const unread: QueueEntry[] = [];
  for (const entry of entries) {
    const minutes = minutesPastLimit(entry, now);
    if (minutes !== null) classifyByRunCount({ entry, minutes, runs, stalled, unread });
  }
  return { stalled, unread };
}

function classifyByRunCount({ entry, minutes, runs, stalled, unread }: { entry: QueueEntry; minutes: number; runs: ReadonlyMap<string, number | null>; stalled: NoRunFinding[]; unread: QueueEntry[] }): void {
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
  const object = (value: unknown) => (value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, any> : null);
  const [suspect, requeued, days] = [object(parsed?.suspect), object(parsed?.requeued), object(parsed?.days)];
  if (suspect === null || requeued === null || days === null) throw new Error(`${path} is not { suspect, requeued, days }`);
  return { suspect, requeued, days };
}

/**
 * The arming port the gate re-queues through: the ticket adapter's comment, and `armMerge` READ BACK from the pull request, because an exit code is not "armed" (#1022).
 * @param scope the repository whose queue the port acts on
 * @param run the gate's `gh` runner: an argument list in, its output out
 */
export function queueArmingPort(scope: string, run: Run): ArmingPort {
  const tickets = githubTicketAdapter({ run, scope });
  return {
    postDecision: (ref, decision) => tickets.postDecision(ref, decision),
    armMerge(ref) {
      const [repo, number] = ref.id.split("#");
      armPullRequest({ number, repo }, { run, sleep: () => "ok", error: () => {} });
      return armedAlready({ number, repo, run, error: () => {} }) !== null;
    },
  };
}

/**
 * The queue and the runs of the entries that could be named, and of the head. A run read that fails is `null` for that group, said once. THROWS when the queue itself cannot be read.
 * @param ctx what one tick reads with: the scope, the runner, the time and the log
 */
function readQueue(ctx: NoRunContext): Reads {
  const entries = queueEntriesOf({ repo: ctx.scope, branch: QUEUE_BRANCH, run: ctx.run });
  const head = queueHead(entries);
  const runs = new Map<string, number | null>();
  for (const entry of entries) {
    const sha = shaToCountRunsOf({ entry, head, runs, now: ctx.now });
    if (sha !== null) runs.set(sha, readRunCount(entry, sha, ctx));
  }
  return { entries, runs };
}

function shaToCountRunsOf({ entry, head, runs, now }: { entry: QueueEntry; head: QueueEntry | null; runs: ReadonlyMap<string, number | null>; now: number }): string | null {
  const askable = entry === head || entry.state === AWAITING_CHECKS;
  const minutes = minutesStood(entry, now);
  const isCandidate = entry.headSha !== null && !runs.has(entry.headSha) && askable && minutes !== null && minutes > QUEUE_ENTRY_NO_RUN_MINUTES;
  return isCandidate ? entry.headSha : null;
}

function readRunCount(entry: QueueEntry, sha: string, ctx: NoRunContext): number | null {
  try {
    return mergeGroupRunCountOf({ repo: ctx.scope, sha, run: ctx.run });
  } catch (error) {
    ctx.log(`queue-entry-no-run: the runs of #${entry.pull ?? "?"}'s group could not be read (${firstLine(error)}); it is not named this tick.\n`);
    return null;
  }
}

/**
 * The one re-queue. Returns what it came to: `requeued`, or why it did not (the dequeue refused, or the pull request does not read as armed after it). Never throws.
 * @param finding the entry the detector named, with its minutes
 * @param ctx what one tick reads with: the scope, the runner, the time and the log
 * @param port the port the pull request is re-armed through
 */
function requeueEntry(finding: NoRunFinding, ctx: NoRunContext, port: ArmingPort): string {
  const { entry } = finding;
  if (entry.pullId === null || entry.pull === null) return "the entry names no pull request to dequeue";
  const dequeueProblem = dequeueProblemOf(entry.pullId, ctx);
  if (dequeueProblem !== null) return dequeueProblem;
  const rearmProblem = rearmProblemOf(port, `${ctx.scope}#${entry.pull}`);
  if (rearmProblem !== null) return rearmProblem;
  postRecord(finding, ctx, port);
  return "requeued";
}

function dequeueProblemOf(pullId: string, ctx: NoRunContext): string | null {
  try {
    dequeuePullRequestOf({ pullId, run: ctx.run });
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
 * @param ctx what one tick reads with: the scope, the time, the log and the pull requests read
 * @param port the port the record is posted through
 */
function postRecord(finding: NoRunFinding, ctx: NoRunContext, port: ArmingPort): void {
  const { entry, minutes } = finding;
  const pr = ctx.prs?.find((candidate) => Number(candidate?.number) === entry.pull);
  const marker = `${RECORD_MARKER} ${entry.headSha}`;
  if ((pr?.comments ?? []).some((comment: any) => String(comment?.body ?? "").includes(marker))) return;
  const posted = attempt(() => port.postDecision({ tracker: TRACKER, scope: ctx.scope, id: entry.pull as number }, { role: "work-gate", runId: `tick-${ctx.now}`, kind: RECORD_KIND, text:
      `**work-gate, ${RECORD_KIND}:** this pull request's merge-queue entry stood \`AWAITING_CHECKS\` for ${minutes} minutes and no \`merge_group\` run was ever created for its group (\`${entry.headSha}\`). `
      + `The gate took it out of the queue and armed it again (agent-org#1195, flag \`${QUEUE_ENTRY_NO_RUN_FLAG}\`). It is re-queued once: a second entry with no run is an incident for \`product-manager\`.\n\n<!-- ${marker} -->` }));
  if (!posted.ok) ctx.log(`queue-entry-no-run: #${entry.pull} was re-queued; the record could not be posted (${firstLine(posted.error)}).\n`);
}

function remember(path: string, memory: NoRunMemory, ctx: NoRunContext): boolean {
  try {
    writeJsonObject(path, memory);
    return true;
  } catch (error) {
    ctx.log(`queue-entry-no-run: the record was not kept (${firstLine(error)}); nothing is re-queued until it can be.\n`);
    return false;
  }
}
