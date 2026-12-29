/**
 * Whether the summary check's schedule ran this morning (#590): the workflow publishes nothing, so only its runs can be asked.
 */

import { rows } from "../../plugins/rows.ts";
import { gh, REPO } from "../board-data.ts";
import { editionDay } from "../board-discussion.ts";
import { EXIT } from "./liveness-verdict.ts";
import type { LivenessVerdict } from "./liveness-verdict.types.ts";
import type { MissedWindowInput } from "./missed-morning-run.types.ts";
import type { WorkflowRunEvent } from "./never-fired.types.ts";
import type { RecentWorkflowRun } from "./watchdog-silence.types.ts";

const SUMMARY_WORKFLOW = "board-summary-check.yml";
const SUMMARY_DEADLINE_HOUR = 8;

export function summaryMissedThisMorning(): boolean | null {
  const londonNow = new Date();
  return missedTodaysWindow({
    runDays: scheduledRunDays(SUMMARY_WORKFLOW),
    today: editionDay(londonNow),
    londonHour: Number(new Intl.DateTimeFormat("en-GB",
      { timeZone: "Europe/London", hour: "2-digit", hour12: false }).format(londonNow)),
    afterHour: SUMMARY_DEADLINE_HOUR,
  });
}

export function summaryMissingVerdict(): LivenessVerdict {
  return { code: EXIT.STOPPED,
    headline: `${SUMMARY_WORKFLOW} did not run this morning`,
    detail: `Its four daily crons should have produced a scheduled run before ${SUMMARY_DEADLINE_HOUR}:00 `
      + "London and none exists for today. That check is the only thing that warns a summary is missing "
      + "BEFORE the edition refuses -- and on 2026-09-08 it went quiet for nineteen hours, which no "
      + "staleness threshold could have caught: its own largest legitimate gap is about 22 hours. The "
      + `missing summary then turned main's tip red and blocked every PR in the repository. `
      + `https://github.com/${REPO}/issues/590 has the measurement.` };
}

/**
 * The London dates of a workflow's SCHEDULED runs -- `null` if the lookup failed. Each is `editionDay`'s (#1355),
 * so a run and the edition it belongs to can never be filed under different days.
 * @param workflowFile the workflow's file name, like `board-report.yml`
 * @returns the London dates of its scheduled runs, or null when the lookup failed
 */
export function scheduledRunDays(workflowFile: string): string[] | null {
  try {
    return rows().workflowRunListOf({ repo: REPO, workflow: workflowFile, fields: "event,createdAt", limit: 100, run: gh })
      .filter((r: WorkflowRunEvent) => r.event === "schedule")
      .map((r: RecentWorkflowRun) => editionDay(new Date(String(r.createdAt))));
  } catch {
    return null;
  }
}

/**
 * Did this workflow's schedule run at all on a given London day, asked AFTER its last daily window?
 *
 * NOT A STALENESS THRESHOLD, and that distinction is the whole of #590. The obvious check -- "the newest
 * scheduled run is more than N hours old" -- would NOT have caught this: `board-summary-check.yml` fires
 * four daily crons whose largest legitimate gap is about 22 hours, so the nineteen-hour silence that cost
 * the repository a morning sits comfortably inside any honest threshold. A check calibrated to a cadence
 * cannot see a gap shorter than that cadence's own worst case.
 *
 * The answerable question is narrower and exact: the workflow is *supposed* to have run today, and it is
 * now past the hour by which it should have. `null` when the day is not yet over for that workflow, or
 * the lookup failed -- never `false`, because "not yet" and "did not" are the two answers this whole file
 * exists to keep apart.
 *
 * @param input
 *   `runDays`: the London dates of this workflow's scheduled runs. `afterHour`: the London hour by which
 *   a run must have happened.
 * @param input.runDays `runDays`: the London dates of this workflow's scheduled runs.
 * @param input.today the London day being checked, `YYYY-MM-DD`
 * @param input.londonHour the current London hour
 * @param input.afterHour `afterHour`: the London hour by which a run must have happened.
 * @returns true = it should have run today and did not
 */
export function missedTodaysWindow({ runDays, today, londonHour, afterHour }: MissedWindowInput): boolean | null {
  if ((runDays === null) || (londonHour < afterHour)) return null;
  return !runDays.includes(today);
}
