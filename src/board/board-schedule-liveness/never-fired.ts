/**
 * Whether a workflow's schedule trigger has ever fired at all (#272), asked of GitHub directly.
 */

import { rows } from "../../plugins/rows.ts";
import { gh, REPO } from "../board-data.ts";
import type { ScheduleNeverFiredInput, WorkflowRunEvent } from "./never-fired.types.ts";

/**
 * HAS THE SCHEDULE EVER FIRED, EVEN ONCE? — a SEPARATE, narrower question from everything above (#272).
 *
 * This file's own header argues against `gh run list` as the measure of a healthy edition, and that
 * argument stands: a run existing says nothing about whether it published, because the wrong half of
 * every day's cron pair exits successfully having done nothing. But #272 was not that -- `board-report.yml`
 * had ZERO runs of any kind beyond one hand dispatch, on EITHER of its two daily crons, the day after it
 * was added. The comment/summary inference above is blind to exactly this case: with no edition ever
 * published, `missedDays` only looks back `STALE_AFTER_DAYS`, and for a workflow under a day old that
 * window can span nothing but "too new to have a summary yet" -- which reads as ALIVE, not as evidence.
 *
 * So this asks GitHub directly whether the SCHEDULE TRIGGER has ever activated at all, independent of
 * what any run then did. `GRACE_HOURS` gives both daily windows (BST and GMT) a fair chance before
 * silence is read as death, rather than as the workflow simply not having reached its first window yet.
 */
const GRACE_HOURS = 36;

/**
 * Pure: given a workflow's recorded run events and how long it has existed, has its SCHEDULE genuinely
 * never fired? `null` -- too new to judge, or a lookup failed -- is deliberately distinct from both other
 * answers: a workflow added an hour ago having no scheduled run yet is not evidence of anything, and a
 * failed lookup must never be read as either "fine" or "dead".
 * Only a completed scheduled run counts, because a ghost run is registered with its trigger's event and never runs. A plain string still counts as completed, so the old shape does not turn a false green into a false alarm.
 * @param input the recorded events, the workflow's creation time, the clock and the grace period
 * @param input.events the recorded runs, or null when the lookup failed
 * @param input.createdAt when the workflow was registered, or null
 * @param input.now the time of this check
 * @param input.graceHours how long a new workflow is given before silence counts
 */
export function scheduleNeverFired({ events, createdAt, now, graceHours = GRACE_HOURS }: ScheduleNeverFiredInput): boolean | null {
  if (events === null || createdAt === null) return null;
  const fired = events.some((r: string | WorkflowRunEvent) => (typeof r === "string" ? r : r.event) === "schedule"
    && (typeof r === "string" || (r.conclusion ?? null) !== null));
  if (fired) return false;
  const hoursSinceCreated = (now.getTime() - Date.parse(createdAt)) / 3_600_000;
  if (hoursSinceCreated < graceHours) return null;
  return true;
}

/**
 * Every recorded run's `event` field for a workflow. `null` when the lookup itself failed -- never an
 * empty array standing in for it, which would read identically to "genuinely zero runs" and turn a
 * network blip into a false "the schedule has never fired".
 * Status comes back too, because unfinished runs prove nothing; the filtering is left to `scheduleNeverFired`, the pure function a test can reach.
 * @param workflowFile the workflow's file name, like `board-report.yml`
 */
export function workflowRunEvents(workflowFile: string): WorkflowRunEvent[] | null {
  try {
    return rows().workflowRunListOf({ repo: REPO, workflow: workflowFile, fields: "event,status,conclusion", limit: 100, run: gh });
  } catch {
    return null;
  }
}

/**
 * When a workflow was first registered with GitHub, or `null` if the lookup failed.
 * @param workflowFile the workflow's file name, like `board-report.yml`
 */
export function workflowCreatedAt(workflowFile: string): string | null {
  try {
    return rows().workflowCreatedAtOf({ repo: REPO, workflow: workflowFile, run: gh });
  } catch {
    return null;
  }
}
