/**
 * THE ORG FIXES WHAT IT IS TOLD ABOUT AND DOES NOT LOOK (#2936, the chairman's "why isn't the agent org self healing ... surely
 * the ceo should be optimising?", 2026-10-01). #2841, #2842, #2845, #2847, #2853 and #2882/#2912 each closed the exact instance
 * the chairman's own session found; nothing asked "is anything landing".
 *
 * `org-stalled` fires only when NO other cause produced an order (`stalledOrder`: `if (orders.length > 0) return null`), so an org
 * busy offering orders and landing nothing is invisible to it; `failingChecksOrder` wakes a PR's owner on the FIRST red and never
 * asks whether that wake produced a fix. THIS IS THE QUESTION: four signals, read once per tick from state the gate already
 * holds, each OFFERED to `ceo` as ONE judgment cause (`org-health`) with its numbers in the prompt, which is
 * `org-routing-and-timers.md`'s rule for a health question: it goes in the gate, where it costs an API call and wakes the session
 * WITH the answer, never a cron and never a standing model turn.
 *
 * THE FOUR SIGNALS AND THEIR THRESHOLDS, EACH FROM THE 14-DAY TABLE POSTED ON #2936 (2026-09-17..10-01), NOT GUESSED. A reading at
 * a moment: re-derive before quoting. #2937 ADDS TWO MORE (the idle fleet, the drifting copies), described below the four.
 *   no-merge-while-work-exists  N = 3 h     p97.7 of 647 merge gaps; 1.07 gaps/day over N, 0.57/day with a PR already open
 *   red-pr-unattended           M = 120 min p95.7 of 462 red->next-run ages; at most 2.50 episodes/day (an upper bound)
 *   ready-row-refused           75 ticks    NOT A PERCENTILE: the #2845 counter is 13 hours old, so it is structural -- 15 ticks for
 *                                           `product-manager` plus one 2-hour judgment window; the row says to re-measure
 *   review-gated-unasked        120 min     a red PR whose every failing check names a review as its remedy (`Cleared-by: review`, a11ign#5528) and no reviewer was
 *                                           ordered at its head: the gate has the check's answer and asked nobody. THE 2 HOURS IS THE CHAIRMAN'S (a11ign#5528: red ten hours unasked).
 *   primary-not-at-main         60 min      9 episodes in 14 days: seven of one tick and two of 20 h and 24 h (0.14/day)
 *
 * THE TWO ADDED BY #2937 (the chairman's own list):
 *   fleet-idle-while-work-waits  24 h        zero captures for a day while a `fleet-gated` row or a lab job waits for the fleet. THE
 *                                            24 h IS THE CHAIRMAN'S, not a percentile: the 2026-09 incidents of a worker unable to
 *                                            capture ran 4.9 days and were found by a human reading a terminal.
 *   copies-drifted               any         a declared copy (every file in `packages/agent-org/src/lib`, each headed `COPIED FROM <original>`) whose
 *                                            body no longer matches its original beyond the lines its own header names
 * THE SEVENTH, #2970, REPLACED BY THE OUTCOME CLOCK (#3486, the chairman, 2026-10-04: "how do we make sure nothing happens again?"):
 *   overdue                      3 x median  an open PR, or a claimed row, that has not MERGED or CLOSED within three times the median it takes.
 *                                            THE CLOCK STARTS WHEN THE ITEM OPENS (a PR's `createdAt`, a row's newest claim record) AND ONLY
 *                                            A MERGE OR A CLOSE STOPS IT: a comment, a label, a hold, a draft and a push do not restart it, and
 *                                            no state excuses it. The state the gate can read (`stallReasonOf`: red, held-on-purpose,
 *                                            awaiting-review ...) rides on the alarm as a LABEL, and the gate understanding it is never a
 *                                            condition for raising it. The bounds and their measurement are beside `OVERDUE_PR_MINUTES`.
 * THE CLAIM-REFUSAL STORM, agent-org#889 (a11ign/agent-org#885 class 2, the chairman, 2026-10-11):
 *   claim-refusal-storm          > 10 / 15 min   more than ten claims refused inside fifteen minutes, naming the most frequent reason. THE BOUND IS THE CHAIRMAN'S,
 *                                            not a percentile: 163 refusals in 66 minutes (08:09-09:15) stopped every worker start, the fixer's included.
 * THE "MERGED BUT OFF" COUNT, agent-org#1135 (class `hand-reroute`, a11ign#4437):
 *   flag-without-a-switch        any         a `*_FLAG` the code ships (`src/flags/flag-switch-ledger.ts`) whose key no declaration file carries, `false` counting as decided; or, for a flag whose home is the canary state, one absent from `machinery-canary.json` more than two hours after its merge with no open `ready`/`in-progress` row naming it (agent-org#1324). Named once a day with the date
 *                                            of the merge that added it, to `product-manager`, who files the a11ign switch row the chairman's rule (a11ign#928, 2026-10-12) asks for with the change.
 * THE TICK RECORD, agent-org#1208 (a11ign#928: a slow tick is recorded on one standing row and wakes nobody):
 *   tick-record-unwritten        any         the standing comment a slow tick edits could not be written (or the project declares no row). A DIGEST that rides the next order and is
 *                                            never an order of its own to wake on; the tick retries each tick, so it clears itself. The record's own p50/p95 are on the row.
 *   tick-wall-high               any         the tick wall's p95 over the last 24 h is past the limit (`tickHealthOf`, the record's own cost file): more than one tick in twenty overran, which is a trend
 *                                            for `ceo`'s daily read and not an order per overrun. Its detail carries p50/p95 and `tick-overran` wakes per day (slow reads 0; killed is the one that wakes).
 * THE MERGE QUEUE'S ENTRY WITH NO RUN, agent-org#1195 (a11ign#928: "the merge queue sat for 50 minutes on an entry whose CI never started"; asked only while `queue.queueEntryNoRun` is on):
 *   queue-entry-no-run           any         the day's re-queues of an entry GitHub never requested checks for (the count the chairman asked for), and an INCIDENT for a repeat: no run AGAIN after its
 *                                            one re-queue, which the gate does not re-queue a second time. To `product-manager`, who reads it first, and `ceo`.
 *   queue-head-age               > 10 min    the position-1 entry has stood in the queue longer than the detector's limit, so a stall of that shape shows at ten minutes and not at fifty.
 * WHY THE 180-MINUTE "NOT PROGRESSING" SIGNAL WAS REPLACED, not tuned: it fired at about 13x the median open-to-merge, exempted held and
 * drafted PRs by construction (so a hold whose reason had gone, agent-org #149, and an approved draft with no stamp, #3406, were
 * invisible), and counted any comment as activity, so a PR the bots kept commenting on never aged (#2950 sat 7.5 h; #3460 was re-queued).
 * WHAT `host-units-stale` AND `primary-not-at-main` ALREADY COVER, so this does not repeat them: the first asks about the systemd UNIT
 * files against the installed ones, the second about the primary checkout the work-tick unit runs from (its code IS that working
 * tree) against `origin/main`. NEITHER READS A DECLARED COPY.
 *
 * NO STATE OF ITS OWN. Every "first tripped" time is DERIVED from a fact the tick reads (the last merge plus N hours, the failing
 * check's own time plus M minutes, the oldest commit the primary lacks plus 60 minutes), so the discriminator is stable across
 * ticks without a file and a signal that clears simply stops being offered. The one exception is the refused-row signal, whose
 * counter carries ticks and no time: it is keyed on the ROWS, for the reason given there.
 *
 * A READ THAT WAS REFUSED IS A STATED UNKNOWN, NEVER A CLEAR (#1286). Each reading is `tripped`, `clear` or `unknown`, and an
 * unknown says why on stderr -- a line that repeats for a persistent refusal and is therefore offered by `repeating-lines.ts`.
 *
 * A LEAF, RELATIVE IMPORTS ONLY, like `repeating-lines.ts`: `work-gate.ts` imports this, and it runs before any `pnpm install`/build.
 */
import { STANDARD_MACHINERY_SIGNALS, type CanaryState, type FlagRecord } from "./org-health/fleet-build-readings.ts";
import type { MachineryFlagChange } from "./org-health.types.ts";

/** How long a green, approved pull request may stand unqueued before it counts toward `approved-unqueued` (the row's figure). */
export const UNQUEUED_MINUTES = 15;

/** Turn the flag `name` on (`on`) or off in `state`, watching `signals`. Turning it ON starts a fresh canary (`onAt` is set by the gate's next tick, which is when the hour begins). PURE. */
export function withMachineryFlag(state: CanaryState, { name, on, signals = STANDARD_MACHINERY_SIGNALS }: MachineryFlagChange): CanaryState {
  const record: FlagRecord = { on, signals: [...signals], onAt: null, verdict: null, decidedAt: null, readings: [], incident: null };
  return { ...state, flags: { ...state.flags, [name]: record } };
}
