// @ts-check
/** module: what a listing of a repository's scheduled runs says of each workflow, over what was known (HEY-342). PURE. */
import type { WorkflowRunBrief } from "../../plugins/contracts/code-host.ts";
import { isRed, type RedWorkflow, type WorkflowRecord } from "./state.ts";

/** The conclusions of a run that failed. `startup_failure` is the workflow-startups source's to report. */
const FAILED: ReadonlySet<string> = new Set(["failure", "timed_out"]);
const PASSED = "success";

/** Whether a run's `conclusion` says how its workflow stands: a skipped, cancelled or unfinished run says nothing. */
const says = ({ conclusion }: WorkflowRunBrief): boolean => conclusion !== null && (conclusion === PASSED || FAILED.has(conclusion));

/**
 * The workflows of one repository after its scheduled `runs` are listed, over those `known`. The newest scheduled run that says decides: a failure makes its workflow red, a success that is not older than the red run drops it.
 * A workflow with no such run in the listing keeps its record.
 */
export function judged(known: Readonly<Record<string, WorkflowRecord>>, runs: readonly WorkflowRunBrief[]): Record<string, WorkflowRecord> {
  const workflows = new Map(Object.entries(known));
  for (const run of newestSayingRuns(runs)) {
    const after = afterRun(workflows.get(run.workflow), run);
    if (after === undefined) workflows.delete(run.workflow);
    else workflows.set(run.workflow, after);
  }
  return Object.fromEntries(workflows);
}

/** The newest scheduled run that says, of each workflow of `runs`. */
function newestSayingRuns(runs: readonly WorkflowRunBrief[]): WorkflowRunBrief[] {
  const newest = new Map<string, WorkflowRunBrief>();
  for (const run of runs.filter((each) => each.event === "schedule" && says(each))) {
    const held = newest.get(run.workflow);
    if (held === undefined || run.createdAt > held.createdAt) newest.set(run.workflow, run);
  }
  return [...newest.values()];
}

/** The record of a workflow `before` once its newest saying scheduled `run` is read, or undefined for nothing to remember. */
function afterRun(before: WorkflowRecord | undefined, run: WorkflowRunBrief): WorkflowRecord | undefined {
  if (run.conclusion === PASSED) return before !== undefined && isRed(before) && run.createdAt >= before.scheduledAt ? undefined : before;
  if (before === undefined) return opened(run);
  if (!isRed(before)) return run.runId !== before.clearedRun && run.createdAt > before.clearedAt ? opened(run) : before;
  return run.createdAt > before.scheduledAt ? failedAgain(before, run) : before;
}

/** A red spell opened by the run `runId` of the workflow `name`, created at `createdAt`. */
const opened = ({ name, runId, createdAt }: WorkflowRunBrief): RedWorkflow =>
  ({ name, episodeRun: runId, since: createdAt, scheduledRun: runId, scheduledAt: createdAt, shownRun: runId, firstError: null, errorLines: [] });

/** `red` with the newer failed run `runId` (`name`, `createdAt`): the same spell, so its fix ticket is not asked for again. */
const failedAgain = (red: RedWorkflow, { name, runId, createdAt }: WorkflowRunBrief): RedWorkflow =>
  ({ ...red, name, scheduledRun: runId, scheduledAt: createdAt, shownRun: runId, firstError: null, errorLines: [] });
