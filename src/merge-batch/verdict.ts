/**
 * What the log says of one candidate (HEY-643). Only results recorded for that identity count. PURE.
 */
import type { Candidate, Cell, Entry, ResultEntry, Verdict } from "./simulator.types.ts";

/** A runner that fails gets one rerun of the same candidate. */
const UNSTARTED_RUNS_ALLOWED = 1;

/** The results `log` holds for the candidate `id`. PURE. */
export const resultsOf = (log: readonly Entry[], id: string): ResultEntry[] => log.filter((entry): entry is ResultEntry => entry.kind === "result" && entry.id === id);

/** Whether `results` hold a pass of `cell`. PURE. */
export const hasPass = (results: readonly ResultEntry[], cell: Cell): boolean =>
  results.some(({ check, platform, outcome }) => check === cell.check && platform === cell.platform && outcome.kind === "pass");

/** How many runs of the candidate `id` had a job that, by `log`, the runner did not start. PURE. */
export const unstartedRuns = (log: readonly Entry[], id: string): number =>
  new Set(resultsOf(log, id).filter(({ outcome }) => outcome.kind === "unstarted").map(({ run }) => run)).size;

/** The verdict of `log` on `candidate` against every `required` cell. Nothing counts until the candidate has run for its own branch. A failed test decides; then a runner that failed too often; then what has no pass yet. PURE. */
export function verdictOf(log: readonly Entry[], candidate: Candidate, required: readonly Cell[]): Verdict {
  const results = hasRun(log, candidate) ? resultsOf(log, candidate.id) : [];
  for (const { check, platform, outcome } of results) {
    if (outcome.kind === "fail") return { kind: "failed", check, platform, test: outcome.test };
  }
  const missing = required.filter((cell) => !hasPass(results, cell));
  if (missing.length === 0) return { kind: "passed" };
  const unstarted = results.findLast(({ outcome }) => outcome.kind === "unstarted")?.outcome;
  if (unstarted?.kind === "unstarted" && unstartedRuns(log, candidate.id) > UNSTARTED_RUNS_ALLOWED) return { kind: "broken", cause: unstarted.cause };
  return { kind: "incomplete", cells: missing };
}

/** Whether `log` holds a run of the candidate `id` for the branch `target`. Two branches at one base can make one identity. PURE. */
const hasRun = (log: readonly Entry[], { id, target }: Candidate): boolean =>
  log.some((entry) => entry.kind === "run" && entry.candidate.id === id && entry.candidate.target === target);
