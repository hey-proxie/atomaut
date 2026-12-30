/** THE VERDICT on the week's report: PURE, from the slot, the runs and the comments. */
import type { LivenessFacts, NoRunCase, Reading, Run, RunCase, Slot } from "../ci-health-liveness.types.ts";
import { DAYS_PER_WEEK, headingForRun, latestSlot,MS_PER_DAY, MS_PER_HOUR } from "./cron-slot.ts";

/**
 * CANNOT TELL is never reported as healthy: a rate limit must not read as "nothing to see here", and the gate raises no order for it, so the tick prints it instead.
 */
export const VERDICT = Object.freeze({
  PRESENT: "PRESENT",
  NOT_YET: "NOT YET",
  SILENT: "SILENT",
  NO_COMMENT: "NO COMMENT",
  CANNOT_TELL: "CANNOT TELL",
});

/**
 * The hours a scheduled run may come late before the week counts as missing. GitHub has started scheduled runs about five hours late, so six hours clears that with an hour over; a longer grace only delays the finding, and a shorter one offers a week that is merely late.
 */
export const GRACE_HOURS = 6;

/**
 * @param unread what could not be read, so the line says WHICH half is unknown
 */
export const cannotTell = (unread: string[]): Reading => ({ verdict: VERDICT.CANNOT_TELL, slotAt: null, graceEndsAt: null, heading: null, runId: null,
  detail: `could not read ${unread.join("; ")}. This is INCONCLUSIVE, not healthy.` });

/**
 * THE VERDICT, PURE: a run list and a comment list are handed in, and `null` for either means that lookup failed.
 * `workflowState` is printed beside SILENT and decides nothing: a disabled schedule and a schedule that never fired are
 * both SILENT, and which one it is changes what `product-manager` does about it.
 * Nothing else reads the report's comments, and GitHub disables a schedule after 60 days without repository activity, silently, so a missing run reports nothing unless this asks for it.
 * @param facts the facts the verdict is decided from
 * @param facts.now the instant the verdict is read at
 * @param facts.slot the workflow's cron slot, or null when it could not be named
 * @param facts.runs the workflow's schedule runs, or null when the lookup failed
 * @param facts.comments the report issue's comment bodies, or null when the lookup failed
 * @param facts.workflowState the workflow's state as GitHub reports it, left out when it was not read
 * @param facts.graceHours how many hours a run may come late before the week counts as missing
 * @param facts.unread the descriptions of the reads that failed
 */
export function ciHealthLiveness({ now, slot, runs, comments, workflowState = "unread", graceHours = GRACE_HOURS, unread = [] }: LivenessFacts): Reading {
  const missing = unread.length > 0 ? unread : missingList(slot, runs, comments);
  if (slot === null || runs === null || comments === null) return cannotTell(missing);

  const slotAt = latestSlot(now, slot);
  const graceEndsAt = new Date(slotAt.getTime() + graceHours * MS_PER_HOUR);
  const run = scheduledRunInSlot(runs, slotAt);

  if (run === null) return noRunReading({ slotAt, graceEndsAt, graceHours, stillInGrace: now < graceEndsAt, comments, workflowState });
  return runReading({ run, slotAt, graceEndsAt, stillInGrace: now < graceEndsAt, comments });
}

function scheduledRunInSlot(runs: Run[], slotAt: Date): Run | null {
  const slotEnd = new Date(slotAt.getTime() + DAYS_PER_WEEK * MS_PER_DAY);
  const forSlot = runs.filter((r) => r.event === "schedule" && new Date(r.created_at) >= slotAt && new Date(r.created_at) < slotEnd)
    .toSorted((a, b) => a.created_at.localeCompare(b.created_at));
  return forSlot[0] ?? null;
}

function runReading({ run, slotAt, graceEndsAt, stillInGrace, comments }: RunCase): Reading {
  const base = { slotAt: slotAt.toISOString(), graceEndsAt: graceEndsAt.toISOString() };
  const heading = headingForRun(run.created_at);
  const posted = comments.some((body) => body.startsWith(heading));
  const ran = `\`schedule\` run ${run.id} (${run.created_at}, ${run.conclusion ?? run.status ?? "unknown"})`;
  if (posted) return { ...base, verdict: VERDICT.PRESENT, heading, runId: run.id, detail: `${ran} and "${heading}" are both present` };
  return { ...base, verdict: stillInGrace ? VERDICT.NOT_YET : VERDICT.NO_COMMENT, heading, runId: run.id,
    detail: `${ran} exists and "${heading}" is not on the report issue${stillInGrace ? `; grace ends ${graceEndsAt.toISOString()}` : ""}` };
}

/**
 * The reads that are missing when a needed read is null: the slot's cron, the schedule runs and the report comments, each named when it is null.
 * @param slot the workflow's cron slot, or null
 * @param runs the workflow's schedule runs, or null
 * @param comments the report issue's comments, or null
 * @returns the missing reads' descriptions
 */
function missingList(slot: Slot | null, runs: Run[] | null, comments: string[] | null): string[] {
  return [slot === null && "the workflow's one cron slot (none, or not a plain `m h * * d`)",
    runs === null && "the workflow's `schedule` runs", comments === null && "the report issue's comments"].filter((m) => typeof m === "string");
}

/**
 * The reading for a slot with no `schedule` run: NOT_YET while the grace stands, SILENT once it has passed, each naming the workflow state and any CI-health comment.
 * @param need the slot's times, the grace, the comments and the workflow state
 * @param need.slotAt the slot's start
 * @param need.graceEndsAt the instant the grace ends
 * @param need.graceHours the grace, in hours
 * @param need.stillInGrace whether the grace still stands
 * @param need.comments the report issue's comment bodies
 * @param need.workflowState the workflow's state, or left out when it was not read
 * @returns the reading
 */
function noRunReading({ slotAt, graceEndsAt, graceHours, stillInGrace, comments, workflowState }: NoRunCase): Reading {
  const base = { slotAt: slotAt.toISOString(), graceEndsAt: graceEndsAt.toISOString() };
  const anyComment = comments.some((body) => body.startsWith("## CI health, week of "));
  const beside = `workflow state: ${workflowState}${anyComment ? "; a CI-health comment exists, but no `schedule` run produced one for this slot" : ""}`;
  return stillInGrace
    ? { ...base, verdict: VERDICT.NOT_YET, heading: null, runId: null, detail: `no \`schedule\` run yet; grace ends ${graceEndsAt.toISOString()} (${beside})` }
    : { ...base, verdict: VERDICT.SILENT, heading: null, runId: null, detail: `no \`schedule\` run of the ${slotAt.toISOString()} slot, ${graceHours} h grace over (${beside})` };
}
