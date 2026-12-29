/**
 * The checks of a pull request's head commit, as GitHub's rollup holds them: which are red, which have passed or still wait, which run is in progress
 * and which were cancelled. Each takes the checks as the query answered them, and asks the core policy which of two runs is newer; none asks GitHub.
 */
import type { FailingCheck, RunningCheck } from "../../../src/plugins/contracts/code-host.ts";
import type { CodeHostPolicy } from "../../../src/plugins/manifest.types.ts";
import { jobOfDetails } from "../checks/check-runs.ts";
import { presentFields } from "../present-fields.ts";
import type { Check, PendingAsked, RedCheck, SettledChecks } from "./pull-check-reading.types.ts";

/** The conclusions of a check run that are neither a pass nor red (`red-pr.ts`'s `RED_CONCLUSIONS`): GitHub holds a merge on them, and the board does not read them as green. */
const NOT_PASSED_CONCLUSIONS: ReadonlySet<string> = new Set(["CANCELLED", "STALE"]);

/** The states of a commit status that have not concluded. */
const UNCONCLUDED_STATUSES: ReadonlySet<string> = new Set(["PENDING", "EXPECTED"]);

/** The states of a commit status that mean it failed, read as a check run's conclusion so `red-pr.ts` can decide on it. */
const FAILED_STATUSES: ReadonlySet<string> = new Set(["FAILURE", "ERROR"]);

/**
 * The checks of a rollup as GitHub answered them: a check run's field that is not set yet is `null` there, and is left out here.
 * @param nodes the contexts of the rollup
 */
export const checksFrom = (nodes: readonly unknown[]): Check[] => nodes.map((node) => presentFields<Check>(node));

/** A time of GitHub's, `value`, as epoch milliseconds, or null for one that is not set, not asked for or no time. */
export const time = (value: string | null): number | null => {
  const at = Date.parse(value ?? "");
  return Number.isNaN(at) ? null : at;
};

const nameOf = (check: Check): string => (check.__typename === "StatusContext" ? check.context : check.name) ?? "";

/**
 * Each context as a check run, which the red-check decider and the newest-run comparator read: a commit status is a run named for its context, failed by its state, completed when it was created.
 * @param contexts the checks and commit statuses of a head commit
 */
const asCheckRuns = (contexts: readonly Check[]): Check[] => contexts.map((check) => (check.__typename === "StatusContext"
  ? { name: check.context ?? "", conclusion: FAILED_STATUSES.has(check.state ?? "") ? "FAILURE" : check.state, state: check.state, completedAt: check.createdAt, isRequired: check.isRequired }
  : check));

/** The conclusions of a check run, and the states of a commit status, that are a pass: GitHub merges on them, and a skipped or neutral check does not hold a merge. */
const PASSED_CONCLUSIONS: ReadonlySet<string> = new Set(["SUCCESS", "NEUTRAL", "SKIPPED"]);

/**
 * The checks whose newest run is not red (`red`, as {@link failingChecks} reads the newest of each name), split into the ones that passed and the ones that have not (contract 1.15): `passing` is the newest run concluded
 * green, `pending` is a run with no conclusion yet, a cancelled or stale one, and a commit status that is pending or expected. A name is in one of `red`, `passing` and `pending`, never two. A commit status is read as a check run, as it is there.
 * @param contexts the checks and commit statuses of a head commit
 * @param policy the core policy that says which of two runs is newer
 * @param red the names of the checks that are red
 */
export function settledChecks(contexts: readonly Check[], policy: CodeHostPolicy, red: ReadonlySet<string>): SettledChecks {
  const newest = new Map<string, Check>();
  for (const run of asCheckRuns(contexts)) {
    const seen = newest.get(run.name ?? "");
    if (seen === undefined || policy.isAtLeastAsNew(run, seen)) newest.set(run.name ?? "", run);
  }
  const isPassed = (run: Check): boolean => run.state === undefined ? PASSED_CONCLUSIONS.has(run.conclusion ?? "") : run.state === "SUCCESS";
  const notRed = newest.values().filter((run) => !red.has(run.name ?? "")).toArray();
  return { passing: notRed.filter(isPassed).map(({ name = "" }) => name), pending: notRed.filter((run) => !isPassed(run)).map(({ name = "" }) => name) };
}

/**
 * The cancelled runs of the required checks on the head commit (contract 1.28), when EVERY run of a required check there that did not pass is a cancelled one; empty otherwise. A concurrency group that cancels one of two runs of a head leaves a green `gate` beside the cancelled
 * one, and GitHub keeps the pull request BLOCKED on the cancelled one: all the runs of a name are read, not the newest alone. A required run that failed, is still running or has no conclusion, and a required commit status that has not passed, mean the pull request waits on something else, and the answer is empty.
 * @param contexts the checks and commit statuses of a head commit
 */
export function cancelledRequired(contexts: readonly Check[]): FailingCheck[] {
  const unpassed = contexts.filter((check) => check.isRequired === true && !(check.__typename === "StatusContext" ? check.state === "SUCCESS" : PASSED_CONCLUSIONS.has(check.conclusion ?? "")));
  const onlyCancelled = unpassed.every((check) => check.__typename !== "StatusContext" && check.conclusion === "CANCELLED");
  return onlyCancelled ? unpassed.map((check) => ({ name: nameOf(check), detailsUrl: typeof check.detailsUrl === "string" ? check.detailsUrl : null })) : [];
}

/**
 * Each check on the head commit, newest per name, that failed, as `red-pr.ts` decides it. `counted` says whether the board answers it: a pull request with required checks counts only
 * those (in a merge-bot repository with none, `gate` alone), and one with none counts every check, because then nothing tells a gate from the rest, and the worker is told to leave every check passing. A check that is not counted
 * is still listed, so a round can name the job behind a roll-up that failed. A commit status is read as a check run: its context is its name, its failure its conclusion, and
 * its time its completion. A cancelled run of a name that has another, uncancelled run on the head is left out (HEY-583): a run a newer one replaced must not hide the failure of an older one that finishes after it.
 * Which checks are red is core's to decide, so this asks the policy it is given, since a plugin imports only core's types.
 * @param contexts the checks and commit statuses of a head commit
 * @param policy the core policy that decides which checks are red
 * @param flowRequires the checks the repository's flow requires where GitHub names none
 */
export function failingChecks(contexts: readonly Check[], policy: CodeHostPolicy, flowRequires: readonly string[] = []): RedCheck[] {
  const required = requiredNames(contexts, flowRequires);
  const asRuns = withoutSupersededRuns(asCheckRuns(contexts));
  return policy.redChecksOf({ rollup: asRuns, labels: [] }).map(({ name, failedAt }) =>
    ({ name, at: Number.isNaN(failedAt) ? null : failedAt, detailsUrl: detailsUrlOf(asRuns, name, policy), counted: required === null || required.has(name) }));
}

/**
 * `runs` without the cancelled runs a name has another run for: core's `withoutSupersededRuns` (`src/ci/newest-check-run.ts`), copied since a plugin imports only core's types. PURE.
 * @param runs the check runs of one head, a commit status read as a run
 */
function withoutSupersededRuns(runs: readonly Check[]): Check[] {
  const uncancelled = new Set(runs.filter(({ conclusion }) => conclusion !== "CANCELLED").map(({ name }) => name));
  return runs.filter(({ conclusion, name }) => conclusion !== "CANCELLED" || !uncancelled.has(name));
}

/**
 * The details address of the newest run of the check `name`, as the red-check decider reads the newest of each name, or null when it has none.
 * @param runs the check runs to choose from
 * @param name the check's name
 * @param policy the core policy that says which of two runs is newer
 */
function detailsUrlOf(runs: readonly Check[], name: string, policy: CodeHostPolicy): string | null {
  const named = runs.filter((candidate) => candidate.name === name);
  let newest: Check | null = null;
  for (const run of named) {
    if (newest === null || policy.isAtLeastAsNew(run, newest)) newest = run;
  }
  return typeof newest?.detailsUrl === "string" ? newest.detailsUrl : null;
}

/**
 * The names of the checks the pull request waits on, or null when nothing tells a gate from the rest and every check counts. They are the checks GitHub says are required (`isRequired`, from the base branch's rulesets and
 * protection). Where it says none is, the checks the repository's flow requires (`flowRequires`: the merge bot's own condition, `gate`, for a merge-bot repository) are the required ones: a private repository on GitHub Free has no ruleset to name it, and
 * a red check that is not the merge condition holds nothing. A required `gate` that has no run on the head yet is named here and not in the rollup, as a required check of a ruleset is.
 * @param contexts the checks and commit statuses of a head commit
 * @param flowRequires the checks the repository's flow requires where GitHub names none
 */
function requiredNames(contexts: readonly Check[], flowRequires: readonly string[]): ReadonlySet<string> | null {
  const required = new Set(contexts.filter((check) => check.isRequired === true).map(nameOf));
  if (required.size > 0) return required;
  return flowRequires.length > 0 ? new Set(flowRequires) : null;
}

/**
 * The names of the checks the pull request waits on that have not passed, newest per name: a check run with no conclusion yet or that was cancelled (a cancelled gate blocks the merge, and no newer run
 * replaced it) or went stale, and a commit status that is pending or expected. They are the required checks, or every check where none is required, as {@link requiredNames} says. A rerun that is
 * under way replaces the failure it re-runs. A required check that has no run on the head yet is not in the rollup and is not named. Nor is one in `red`, which a cancelled run beside its failure would otherwise list here too.
 * @param contexts the checks and commit statuses of a head commit
 * @param policy the core policy that says which of two runs is newer
 * @param asked what the answer leaves in and out
 * @param asked.flowRequires the checks the repository's flow requires where GitHub names none
 * @param asked.red the names of the checks that are red, as {@link failingChecks} names them
 */
export function pendingRequired(contexts: readonly Check[], policy: CodeHostPolicy, { flowRequires, red }: PendingAsked): string[] {
  const required = requiredNames(contexts, flowRequires);
  const isUnpassed = (run: Check): boolean => (run.state === undefined ? run.conclusion === null || run.conclusion === undefined || NOT_PASSED_CONCLUSIONS.has(run.conclusion) : UNCONCLUDED_STATUSES.has(run.state));
  return newestRuns(contexts, policy).filter((run) => !red.has(run.name ?? "") && (required === null || required.has(run.name ?? "")) && isUnpassed(run)).map(({ name = "" }) => name);
}

/**
 * The checks of `contexts` in progress that hold the pull request (contract 4.17): the ones in `required`, and the jobs of a workflow run that holds one of them, a cancelled one of an earlier attempt included, since a rerun keeps the run's id. Every check in progress when a required check has no
 * run on the head yet, because the jobs it waits for cannot be told from the rest, and when none is required. A check that has no start time yet is not listed.
 */
export function runningChecks(contexts: readonly Check[], required: ReadonlySet<string>): RunningCheck[] {
  const holding = contexts.filter((check) => required.has(nameOf(check)));
  const seen = new Set(holding.map(nameOf));
  const isWatchingAll = required.size === 0 || !required.isSubsetOf(seen);
  const runs = new Set(holding.map(runOf).filter((run) => run !== null));
  const isWatched = (check: Check): boolean => isWatchingAll || seen.has(nameOf(check)) || runs.has(runOf(check) ?? "");
  return startedChecks(contexts.filter((check) => check.status === "IN_PROGRESS" && isWatched(check)));
}

/**
 * The checks that have a start time, as running checks: a check that has none yet is not listed.
 * @param checks the checks in progress that hold the pull request
 */
function startedChecks(checks: readonly Check[]): RunningCheck[] {
  const running: RunningCheck[] = [];
  for (const check of checks) {
    const startedAt = time(check.startedAt ?? null);
    if (startedAt !== null) running.push({ name: nameOf(check), startedAt, detailsUrl: check.detailsUrl ?? null });
  }
  return running;
}

/** The workflow run the details address of `check` names, as one text to compare, or null for an address that names none. PURE. */
function runOf(check: Check): string | null {
  const job = jobOfDetails(check.detailsUrl ?? "");
  return job === null ? null : `${job.repo}#${job.runId}`;
}

/** The checks of `contexts` whose newest attempt in a workflow run was cancelled, one for each such run (contract 4.17), as `policy` says which of two is newer: a duplicate run's green or cancel says nothing of the other run. PURE. */
export function cancelledChecks(contexts: readonly Check[], policy: CodeHostPolicy): FailingCheck[] {
  const runs = new Set(contexts.map(runOf));
  return [...runs].flatMap((run) => newestRuns(contexts.filter((check) => runOf(check) === run), policy)).filter(({ conclusion }) => conclusion === "CANCELLED").map((check) => ({ name: nameOf(check), detailsUrl: check.detailsUrl ?? null }));
}

/** The newest run of each check of `contexts`, a commit status read as a run, as `policy` says which of two is newer. PURE. */
function newestRuns(contexts: readonly Check[], policy: CodeHostPolicy): Check[] {
  const newest = new Map<string, Check>();
  for (const run of asCheckRuns(contexts)) {
    const seen = newest.get(run.name ?? "");
    if (seen === undefined || policy.isAtLeastAsNew(run, seen)) newest.set(run.name ?? "", run);
  }
  return newest.values().toArray();
}
