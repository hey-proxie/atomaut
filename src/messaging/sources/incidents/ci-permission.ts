/** The incident of CI refused a permission. */
import type { RunAnswer } from "../answers.types.ts";
import { span } from "../stall.ts";
import { concludedAt, currentStreak, lastRun, newestFirst } from "./run-history.ts";
import { MAX_NAMED } from "./thresholds.ts";

/** The annotation GitHub writes when a workflow's token lacks a permission. */
export const PERMISSION_ANNOTATION = /Resource not accessible/i;

const hasPermissionAnnotation = (run: RunAnswer): boolean =>
  Array.isArray(run.annotations) && run.annotations.some((note) => PERMISSION_ANNOTATION.test(String(note?.message ?? "")));

/**
 * CI that cannot do what it is for: a workflow whose NEWEST completed run carries a `Resource not accessible` annotation. Per
 * workflow, so a fixed workflow stops counting while a still-broken one keeps the incident open.
 * @param runs the completed runs of any workflow, in any order, each with its `annotations`
 * @param now the current time in ms
 */
export function ciPermissionEvents(runs: RunAnswer[], now: number): Record<string, unknown>[] {
  const completed = newestFirst(runs).filter((run) => run.status === "completed");
  const broken = brokenWorkflowsOf(completed);
  const base = { key: "incident:ci-permission", kind: "incident", severity: "warning" };
  if (broken.length === 0) {
    return completed.length === 0 ? [] : [{ ...base, firstSeenAt: now, text: "CI permission failures have stopped.", links: [], resolved: true }];
  }
  const since = Math.min(...broken.map(({ streak }) => concludedAt(lastRun(streak))));
  return [{ ...base, firstSeenAt: since, resolved: false, links: broken.map(({ streak }) => streak[0].html_url).filter(Boolean).slice(0, MAX_NAMED),
    text: `CI is refused a permission (\`Resource not accessible\`) in ${broken.map(({ name }) => name).join(", ")}, since ${span(now - since)} ago.` }];
}

function brokenWorkflowsOf(completed: RunAnswer[]) {
  const byWorkflow: Map<string, RunAnswer[]> = new Map();
  for (const run of completed) byWorkflow.set(String(run.name), [...(byWorkflow.get(String(run.name)) ?? []), run]);
  return [...byWorkflow]
    .map(([name, workflowRuns]) => ({ name, streak: currentStreak(workflowRuns, hasPermissionAnnotation) }))
    .filter(({ streak }) => streak.length > 0);
}
