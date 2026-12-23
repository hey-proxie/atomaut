#!/usr/bin/env node
// @ts-check
/**
 * It compares against the commit date of `main`'s tip, not a run of `main`, because what matters is whether this head was tested alongside the code it is about to join. A run can finish after that tip was committed while the branch still does not contain it, so this clock check is kept apart from `ancestry-rule.ts`.
 *
 * @param runs the set's runs, each with the time it finished, or null when it has not finished
 * @param mainTipIso the commit date of `main`'s tip, as an ISO timestamp
 */
export function stalenessReason(runs: { completedAt: string | null; }[], mainTipIso: string): string[] {
  const finished = runs.map((run) => run.completedAt).filter(Boolean).sort();
  const newest = finished[finished.length - 1];
  if (!newest || newest >= mainTipIso) return [];
  return [`EVERY RUN PREDATES THE CURRENT main. Newest run ${newest}, \`main\` tipped ${mainTipIso}.\n`
    + "  These runs are real results, which is what makes them misleading: they tested this head against\n"
    + "  a base that has since moved. Update the branch and let it re-run."];
}
