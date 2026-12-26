// @ts-check
import type { Queue } from "./queue-entries-and-outcomes.ts";
import type { Counted, DayView, InterventionsView } from "./interventions.types.ts";

/** How many days the tally keeps: today and the 29 before it. */
export const DAYS_KEPT = 30;

/** How many days `/api/interventions` answers. */
export const DAYS_SHOWN = 7;

const DAY_MS = 86_400_000;

/**
 * The UTC day, `YYYY-MM-DD`, of a time in milliseconds. It is UTC, so the count does not change with the time zone of the machine that reads it.
 * @param at the time, in milliseconds since the epoch
 */
export const dayOf = (at: number): string => new Date(at).toISOString().slice(0, 10);

/**
 * The queue with one more run counted as gone to Needs you, on the day of `at`. PURE. {@link logEvent} counts a Needs-you event as it logs it, which is why every transition into Needs you is counted once without each being edited.
 * @param queue the queue to count in
 * @param at when the run went to Needs you, in milliseconds
 */
export const countNeedsYou = (queue: Queue, at: number): Queue => counted(queue, at, "needsYou");

/**
 * The tally with one more of `kind` on the day of `at`, and the days older than {@link DAYS_KEPT} dropped. A time that is no date counts nothing, so logging an event never throws (`toISOString` does on one).
 * @param queue the queue to count in
 * @param at when it happened, in milliseconds
 * @param kind which count goes up by one
 */
function counted(queue: Queue, at: number, kind: Counted): Queue {
  if (!Number.isFinite(at)) return queue;
  const day = dayOf(at);
  const held = queue.interventions?.[day] ?? { needsYou: 0, fixes: 0 };
  const oldest = dayOf(at - (DAYS_KEPT - 1) * DAY_MS);
  const kept = Object.entries({ ...queue.interventions, [day]: { ...held, [kind]: (held[kind] ?? 0) + 1 } }).filter(([each]) => each >= oldest);
  return { ...queue, interventions: Object.fromEntries(kept) };
}

/**
 * The queue with one more fix a chairman session made by hand counted, on the day of `at`. PURE.
 * @param queue the queue to count in
 * @param at when the fix was made, in milliseconds
 */
export const countFix = (queue: Queue, at: number): Queue => counted(queue, at, "fixes");

/**
 * The queue with one more stand-off counted as settled with no person (A11-290), on the day of `at`. PURE.
 * @param queue the queue to count in
 * @param at when the stand-off settled, in milliseconds
 */
export const countStandoffSettled = (queue: Queue, at: number): Queue => counted(queue, at, "standoffs");

/**
 * The queue with one more question counted as answered by the answerer, from what is written down (A11-438), on the day of `at`. PURE.
 * @param queue the queue to count in
 * @param at when the question was answered, in milliseconds
 */
export const countAutoAnswer = (queue: Queue, at: number): Queue => counted(queue, at, "autoAnswers");

/**
 * The queue with one more question counted as answered by a person through the answer route (A11-438), on the day of `at`. PURE.
 * @param queue the queue to count in
 * @param at when the question was answered, in milliseconds
 */
export const countPersonAnswer = (queue: Queue, at: number): Queue => counted(queue, at, "personAnswers");

/**
 * The last {@link DAYS_SHOWN} days at `now`, oldest first, a day with none counting 0, and today's total. PURE.
 * @param queue the queue whose tally is shown
 * @param now the time now, in milliseconds
 */
export function interventionsView(queue: Queue, now: number): InterventionsView {
  const days = Array.from({ length: DAYS_SHOWN }, (_, back): DayView => {
    const date = dayOf(now - (DAYS_SHOWN - 1 - back) * DAY_MS);
    const { needsYou, fixes, standoffs = 0, autoAnswers = 0, personAnswers = 0 } = queue.interventions?.[date] ?? { needsYou: 0, fixes: 0 };
    return { date, needsYou, fixes, total: needsYou + fixes, standoffs, autoAnswers, personAnswers };
  });
  return { today: days.at(-1)?.total ?? 0, days };
}
