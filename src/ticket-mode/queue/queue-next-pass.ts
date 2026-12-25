// @ts-check
/**
 * The board queues the next pass of a repeating step, ends a loop, and stops at the limit of passes that merged nothing (HEY-301) -- PURE
 *
 * A plan step that repeats (HEY-140) has one pull request for each pass, and the worker of a pass has ended by the time its pass merges, so the board starts the next one: `pool-step-stack.ts` asks {@link passesDue} on every sweep and applies
 * {@link queueNextPass}. A pass is queued through the run's `continues` (HEY-225). The count of passes with nothing merged is read from the run log, which outlives the entry each pass replaces.
 */
import { isParked } from "../board-view/crashed-blockers.ts";
import { isAwaitingNextPass, loopPullsOf, passOfRun } from "../board-view/plan-steps.ts";
import type { MergedStep, RunPass } from "../board-view/plan-steps.types.ts";
import { replace, SETTLED, type Entry, type Queue } from "./queue-entries-and-outcomes.ts";
import { idlePassOf, loopDoneStep, nextPassWords } from "./queue-pass-ending.ts";
import { mergedStepOf, queueContinuation, queueNextStep } from "./queue-next-step.ts";
import { logEvent, logOf, shortReason, type RunEvent } from "./run-log.ts";

/** How many passes in a row may merge nothing before the board asks a person. */
export const MAX_IDLE_PASSES = 3;

/** What the sweep does with a finished pass: queues the next pass or the step after the loop, or hands the run to a person with `handedBack`. `said` is the line for the board's log. */
export type PassDue = Readonly<{ entry: Entry; said: string }> & Readonly<{ pass: true } | { step: MergedStep } | { handedBack: string }>;

/** Each finished pass of `queue` with something for the board to do. PURE. */
export const passesDue = (queue: Queue): PassDue[] => queue.entries.flatMap((entry) => mergedPassDue(entry) ?? idlePassDue(queue, entry) ?? []);

/** The next pass of `entry`, a merged pass whose bodies were read and whose run is live, or null for any other run. PURE. */
function mergedPassDue(entry: Entry): PassDue | null {
  if (entry.declared === undefined || !isAwaitingNextPass(entry)) return null;
  const { pass, step } = passOfRun(entry)!;
  return { entry, pass: true, said: `pass ${pass} of step ${step} merged; pass ${pass + 1} queued` };
}

/** What follows `entry` as a pass of `queue` that merged nothing, or null when the board leaves the run: it is no such pass, or a person, a planner or a review holds it. PURE. */
function idlePassDue(queue: Queue, entry: Entry): PassDue | null {
  const pass = idlePassOf(entry);
  if (pass === null || isHeld(entry)) return null;
  const next = loopDoneStep(entry);
  if (next !== null) return { entry, step: mergedStepOf(entry, next), said: `the loop of step ${pass.step} is done; step ${next.step} of ${next.of} queued` };
  const idle = idlePasses(logOf(queue, entry.ticket.key));
  if (idle >= MAX_IDLE_PASSES) return { entry, handedBack: limitWords(entry, pass, idle), said: `${idle} passes in a row of step ${pass.step} merged nothing; handed to a person` };
  return { entry, pass: true, said: `pass ${pass.pass} of step ${pass.step} merged nothing; pass ${pass.pass + 1} queued` };
}

/** Whether the board leaves the finished run `entry` alone: it holds its workspace, is a review, talk or planning run, was handed to a person, or its ticket is settled. PURE. */
const isHeld = (entry: Entry): boolean => isParked(entry) || entry.review !== undefined || entry.talk === true || entry.plan !== undefined || entry.handedBack !== undefined || SETTLED.has(entry.trackerState ?? "");

/**
 * How many passes started in `events`, one ticket's log, since something merged, or since a person's Queue when that is later: each was queued fresh, by `queued` or a requeue for the next step, the next pass or a person's continue. Retries and review
 * rounds start none. PURE.
 */
function idlePasses(events: readonly RunEvent[]): number {
  const afterMerge = events.findLastIndex((event) => event.kind === "merged") + 1;
  const asked = events.findLastIndex((event) => event.kind === "requeued" && event.why === "continue");
  return events.slice(Math.max(afterMerge, asked)).filter(startsPass).length;
}

/** Whether `event` queues a fresh pass. PURE. */
const startsPass = (event: RunEvent): boolean => event.kind === "queued" || (event.kind === "requeued" && (event.why === "next-step" || event.why === "next-pass" || event.why === "continue"));

/** What the card says of the run `entry` at the limit: its `step`, the `idle` passes that merged nothing, the last one, `pass`, and why it merged nothing. PURE. */
function limitWords(entry: Entry, { pass, step }: RunPass, idle: number): string {
  const said = entry.outcome?.kind === "checked" ? (shortReason(entry.outcome.reason) ?? "no reason given") : "its pull requests closed unmerged";
  return `step ${step} repeats: ${idle} passes in a row merged nothing, the last one pass ${pass}: ${said.replace(/\.$/, "")}. Queue the ticket to start the next pass, or close it if the loop is done`;
}

/** `queue` with what `due` says done to its run at `now`. PURE. */
export function queueNextPass(queue: Queue, due: PassDue, now: number): Queue {
  const { entry } = due;
  const { key } = entry.ticket;
  if ("step" in due) return queueNextStep(queue, key, { step: due.step, now });
  if ("handedBack" in due) return handBack(queue, key, { handedBack: due.handedBack, now });
  return queueContinuation(queue, { key, continues: { remains: nextPassWords(entry), prs: loopPullsOf(entry) }, now, why: "next-pass" });
}

/** `queue` with the run of `key` handed to a person with `handedBack`, which logs at `now` that it needs them. PURE. */
function handBack(queue: Queue, key: string, { handedBack, now }: Readonly<{ handedBack: string; now: number }>): Queue {
  const handed = replace(queue, key, (entry) => ({ ...entry, handedBack }));
  return logEvent(handed, key, { at: now, body: { kind: "needs-you", reason: shortReason(handedBack) ?? handedBack } });
}
