/**
 * How long this check itself has been silent, which the report prints so a quiet watchdog is seen.
 */

import type { GhRun } from "../../board-data/checkout-commands.types.ts";
import { rows } from "../../plugins/rows.ts";
import { REPO } from "../board-data.ts";
import type { RecentWorkflowRun } from "./watchdog-silence.types.ts";

/**
 * How long this check may be silent before its own quiet is worth a warning. 26 hours rather than 24:
 * the board publishes daily, so a full day plus a margin is the first gap that cannot be explained by
 * ordinary timing drift between one push and the next.
 */
const WATCHDOG_QUIET_HOURS = 26;

/**
 * The line the report carries about the WATCHDOG rather than about the board -- `null` when there is
 * nothing worth saying.
 *
 * Past the threshold it reads as a warning about this check, because a reader who sees "editions are
 * arriving" has no way to know the sentence is a day old. Under it, the gap is stated plainly and without
 * alarm: a number a reader can weigh beats a reassurance they cannot.
 *
 * UNREADABLE SAYS SO. A failed lookup is not "it ran recently" -- the same rule this file applies to
 * every other absence.
 *
 * @param hours how long since the watchdog last ran, in hours, or null when unknown
 * @param thresholdHours the silence, in hours, past which the line is a warning
 */
export function watchdogSilenceLine(hours: number | null, thresholdHours: number = WATCHDOG_QUIET_HOURS): string | null {
  if (hours === null) {
    return "This check could not read its own run history, so how long it has been silent is UNKNOWN. "
      + "Unknown is not recent.";
  }
  const rounded = Math.round(hours);
  if (hours >= thresholdHours) return watchdogWarningLine(rounded);
  return `This check last ran ${rounded}h ago.`;
}

function watchdogWarningLine(rounded: number): string {
  return `WARNING ABOUT THIS CHECK, NOT ABOUT THE BOARD: it last ran ${rounded}h ago. It runs on push `
    + "to main and nothing else, so a quiet spell here means nobody pushed -- and a missing edition in "
    + "that window would have gone unreported until now.";
}

/**
 * HOW LONG SINCE THIS WATCHDOG ITSELF LAST RAN, in hours -- `null` when the answer could not be had.
 *
 * #272. THIS CHECK RUNS ON `push` AND ONLY ON `push`, deliberately: a watchdog moved onto a cron is
 * disabled by the same repository inactivity it watches for, so `push` is the one trigger that cannot be
 * silenced by the condition it exists to detect. `board-liveness.test.ts` pins the absence of a
 * `schedule:` key for that reason.
 *
 * The cost of that choice is the gap this function closes: on a day nobody pushes to main, this check
 * does not run, and a missing edition goes unreported until the next push. Not noticed and nothing wrong
 * look identical from the outside -- which is the exact failure this whole file exists to end, turned on
 * the file itself.
 *
 * SO THE WATCHDOG REPORTS ITS OWN SILENCE rather than being given a second trigger. Two alternatives were
 * refused and the reasons are worth keeping: a `schedule:` contradicts the header and the pinned test,
 * and a second event trigger (`issues`, say) buys a workflow firing on every label change -- measured on
 * `ready-label-audit` the same day at 200 runs, 175 cancelled, 0 succeeded -- to cover a gap that has not
 * occurred once: `git log origin/main` shows a push on every one of the last 15 days.
 *
 * A number in the report costs one call and turns an unobservable absence into a printed line.
 * The workflow name is read from `GITHUB_WORKFLOW_REF`, never written here, because GitHub keeps a deleted workflow's history addressable by path and a guessed name then reads as a real, frozen answer. Outside Actions the answer is unknown rather than a guess, since a wrong answer is worse than none.
 * It reads index 1, not 0, because the newest run is this one, which is reporting on itself.
 * @param run runs a `gh` command and returns its output
 * @param now the time the silence is measured to
 * @param environment the process environment, which names the workflow when running in Actions
 * @returns the hours since the previous run, or null when that cannot be had
 */
export function hoursSincePreviousRun(run: GhRun, now: Date, environment = process.env): number | null {
  const workflow = hostWorkflowFile(environment);
  if (!workflow) return null;
  const runs = recentRunsOrNull(workflow, run);
  const previous = Array.isArray(runs) ? runs[1]?.createdAt : null;
  if (!previous) return null;
  const hours = (now.getTime() - new Date(previous).getTime()) / 3_600_000;
  return Number.isFinite(hours) ? hours : null;
}

function recentRunsOrNull(workflow: string, run: GhRun): RecentWorkflowRun[] | null {
  try {
    return rows().workflowRunListOf({ repo: REPO, workflow, fields: "createdAt", limit: 2, run });
  } catch {
    return null;
  }
}

/**
 * THE WORKFLOW FILE THIS PROCESS IS RUNNING INSIDE, or `null` when it is not running in Actions.
 *
 * #1154. `GITHUB_WORKFLOW_REF` is `owner/repo/.github/workflows/<file>@<ref>`; the basename is what
 * `gh run list --workflow` takes. Reading it is the whole point: a name read from the run cannot name a
 * workflow that no longer exists, which is the defect this row is about.
 * The first `@` is cut, not the last, because a branch name may contain one, and cutting at the last would turn a valid run into unknown. A reusable workflow resolves to the called file, which is right here because the reported run is that one.
 * @param environment the process environment, which holds `GITHUB_WORKFLOW_REF` when running in Actions
 */
export function hostWorkflowFile(environment: NodeJS.ProcessEnv): string | null {
  const ref = environment?.GITHUB_WORKFLOW_REF;
  if (typeof ref !== "string" || ref.trim() === "") return null;
  const path = ref.split("@", 1)[0];
  const file = path.slice(path.lastIndexOf("/") + 1);
  return /^[\w.-]+\.ya?ml$/.test(file) ? file : null;
}
