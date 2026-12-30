// @ts-check
import type { RunRow,TrunkSource, VerdictRun, VerdictRunPayload } from "./trunk-red.types.ts";

/** The workflow whose newest run on `main` says whether `main` is red. */
export const TRUNK_WORKFLOW = "trunk.yml";

export const RECHECK_ANNOTATION_TITLE = "trunk-recheck";

/**
 * `push` is the merge itself and `schedule` the nightly (`pull_request` and `merge_group` say nothing about `main`).
 * The nightly runs with no commit, and reads red when the tool it tests moves.
 */
const CODE_REPOSITORY_EVENT_FILTERS: readonly string[] = Object.freeze(["event=push", "event=schedule"]);

/**
 * A declared code repository's: its `ci.yml`, whose one job `gate` is the required check and runs the suite. A repository declared with no
 * `ci.yml` answers 404, which is a refused read (`undefined`, nothing emitted) and never a red.
 * @param repositoryKey the key the repository is declared under
 * @param repository the repository's owner and name
 * @returns the source the repository's trunk is read from
 */
export function trunkOfCodeRepository(repositoryKey: string, repository: string): TrunkSource {
  return { repo: repository, repoKey: repositoryKey, workflow: "ci.yml", testJob: "gate", recheckJob: null, eventFilters: CODE_REPOSITORY_EVENT_FILTERS, crossRepoLeg: true };
}

/** The most parent failures the recheck records: an annotation is bounded, and a parent this broken is named by its first few. */
export const MAX_RECORDED_PARENT_FAILURES = 30;

/**
 * The policy as data, so a test can pin it: while a fix is in flight, other pull requests keep merging.
 * A freeze would need the merge queue's and branch protection's admin surfaces, which a session must not edit; a red main already stops the merges that would make it worse, because the queue tests each one with the full gate.
 * `trunkGate` still refuses a merge that silently undoes work, red or not.
 * The fix goes first by the order, not by the queue; jumping it past the merge queue is not built, because only a live queue can verify that and a misfire costs more than the wait it saves.
 */
export const RED_TRUNK_POLICY = Object.freeze({
  othersKeepMerging: true,
  fixOrderIsFirst: true,
  fixPrJumpsQueue: false,
});

const isVerdictRun = (run: RunRow): run is RunRow & VerdictRun => run.status === "completed" && (run.conclusion === "success" || run.conclusion === "failure");

/**
 * The newest COMPLETED run that said `success` or `failure` -- or `null` when there is none, and `null`
 * is also what a run that is merely red-then-cancelled returns, deliberately.
 *
 * A CANCELLED OR SKIPPED RUN SAYS NOTHING ABOUT `main`, so it is looked through rather than read as
 * green: someone cancelling a run must not silence a red that is still true, and must not raise one either.
 * A run still in flight is looked through for the same reason. `created_at` is compared as a string
 * because ISO-8601 sorts lexically.
 *
 * @param payload the `actions/workflows/<f>/runs` body
 */
export function newestVerdictRun(payload: VerdictRunPayload | null): VerdictRun | null {
  const runs = (payload?.workflow_runs ?? [])
    .filter(isVerdictRun)
    .toSorted((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  return runs.length === 0 ? null : runs[0];
}
