/**
 * Each read takes the `run` the gate hands it and builds the argument list the gate built, so the tick's memo keys and the ledger's lines stay what they are. Each THROWS when `gh` refuses or an answer is not the shape, unless its comment says it answers `null`: "could not read" is never an empty list.
 */
import type { ListedRow } from "../../../../src/plugins/contracts/code-host-rows/answer-shapes.types.ts";
import type { ActionsJob, RequiredContexts, RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import { presentFields } from "../../present-fields.ts";
import type { RefusedRunFailure, RepositoryRowArguments, RunCarrying } from "../index.types.ts";
import { presentedRows } from "../present-row.ts";
import type {
  ActionsJobRequest, Attempt, BranchAnswer, BranchPull, BranchPullsRequest, BranchRuleAnswer, CheckRunSummary, ClassicProtection, CommitArguments, CompareArguments, LabelPrefixRequest, MainTip, MergedPull,
  MergeGroupJobsRequest, MergeGroupRun, MergeGroupRunsRequest, OpenRowsRequest, PullNumberArguments, RequiredContextsRequest, RequiredSource, RequiredSourceRequest,
} from "./gate-pull-reads.types.ts";

/**
 * `branches/main`, NOT `branches/main/protection` (#2331). The protection endpoints are repository-ADMIN only, and the gate runs as an account with `permissions.admin: false`, so they 404'd on every tick for four
 * days (#2106). `branches/main` needs only `pull` and carries the same list.
 */
const BRANCH_ENDPOINT = "branches/main";

/**
 * WHERE THE REQUIRED CHECKS ARE NOW (#5020). On 2026-10-11 classic branch protection was deleted on every repo and each `merge-queue-main` ruleset took over `required_status_checks`, so `BRANCH_ENDPOINT`'s
 * `protection` object answers `{"enabled": false, "contexts": []}` -- a read that "works" and lists nothing. `rules/branches/main` lists every rule that applies to the branch whichever ruleset it comes from, and
 * needs only `pull`. One page is enough: a branch carries a handful of rules, far under the page size.
 */
const RULES_ENDPOINT = "rules/branches/main";

/**
 * The union of the contexts of every `required_status_checks` rule in a `rules/branches/main` answer, or `null`. Filtered HERE and not by a `--jq`, so the rule shapes a branch really carries (`pull_request`,
 * `deletion`, `merge_queue`, ...) are exercised by tests rather than by a jq string nobody runs.
 * @param rules the answer of `rules/branches/main`, as GitHub gave it
 */
function rulesetContexts(rules: unknown): unknown {
  if (!Array.isArray(rules)) return null;
  const listed: (BranchRuleAnswer | null)[] = rules;
  return listed
    .filter((rule) => rule?.type === "required_status_checks")
    .flatMap((rule) => rule?.parameters?.required_status_checks ?? [])
    .map((check) => check?.context);
}

/**
 * The two facts of a `branches/main` answer the gate uses: whether `main` is protected at all (`false` is a trunk fact worth escalating) and the classic list. Quoted in the report instead of the whole body, which carries a commit.
 * @param branch the answer of `branches/main`, as GitHub gave it
 */
function classicProtection(branch: unknown): ClassicProtection | null {
  if (!isBranchAnswer(branch)) return null;
  return { protected: branch.protected, contexts: branch.protection?.required_status_checks?.contexts };
}

/** Whether `branch` is an object, as the answer of `branches/main` is. */
const isBranchAnswer = (branch: unknown): branch is BranchAnswer => branch !== null && typeof branch === "object";

/** How much of an unusable answer is worth echoing before it becomes the noise it is reporting. */
const ECHOED_ANSWER_CHARS = 200;

/** The places the required checks may be listed, in the order they are asked. */
const REQUIRED_SOURCES: RequiredSource[] = [
  { path: RULES_ENDPOINT, names: rulesetContexts },
  { path: BRANCH_ENDPOINT, names: (branch) => classicProtection(branch)?.contexts, shown: classicProtection },
];

/**
 * THE ONE READER OF "WHICH CHECKS CAN BLOCK A MERGE ON `main`" (#5020), so no caller carries its own copy of the classic-only read, which goes blind when classic protection is deleted.
 *
 * RULESETS FIRST, CLASSIC ONLY WHEN THE RULESET SOURCE GIVES NOTHING: a repository the rulesets do not cover (or a refused read of them) still answers from `branches/main`'s classic list. Neither -> `null`, which is
 * still UNKNOWN and still fails open at every caller -- never `[]`, which would read as "nothing blocks".
 *
 * `repo` is `owner/name`, or `gh`'s own `{owner}/{repo}` placeholder (the gate's default) which resolves from the working directory. Never throws: a refusal becomes part of `diagnosis`.
 * @param request the executor and the repository to read
 * @param request.run the executor that runs `gh`
 * @param request.repo the repository, as `owner/name`, or the `{owner}/{repo}` placeholder
 */
export function readRequiredContexts({ run, repo: repository = "{owner}/{repo}" }: RequiredContextsRequest): RequiredContexts {
  const reports: string[] = [];
  for (const source of REQUIRED_SOURCES) {
    const names = namesOfSource(source, { run, repo: repository, reports });
    if (names) return { contexts: names };
  }
  return { contexts: null, diagnosis: `${reports.join("; ")}.` };
}

/**
 * The usable names `source` gives for `repo`, read by `run`; when it gives none, `null`, and what it said goes onto `reports`.
 * The two sources differ only in path and parse, so they share this one call site, which the gh-call ratchet counts.
 * @param source the place the required checks may be listed
 * @param request the executor, the repository and the list of what each source said
 * @param request.run the executor that runs `gh`
 * @param request.repo the repository, as `owner/name`
 * @param request.reports the list that collects what a source said when it gives no names
 */
function namesOfSource(source: RequiredSource, { run, repo: repository, reports }: RequiredSourceRequest): string[] | null {
  const endpoint = `repos/${repository}/${source.path}`;
  const read = attempt(run, ["api", endpoint]);
  const parsed = read.answer === undefined ? null : parsedOrNull(read.answer);
  const names = usableNames(source.names(parsed));
  if (!names) reports.push(describeAttempt(endpoint, read, source.shown?.(parsed)));
  return names;
}

/**
 * One source's contribution to the "CANNOT READ" report; `shown` replaces the raw answer where one is smaller.
 * @param endpoint the REST path that was read
 * @param read what the read answered, or how it was refused
 * @param shown the smaller form of the answer, when the source has one
 */
function describeAttempt(endpoint: string, read: Attempt, shown?: unknown): string {
  if (read.refusal !== undefined) return `\`gh api ${endpoint}\` was REFUSED (${read.refusal})`;
  const answer = shown === undefined || shown === null ? read.answer : JSON.stringify(shown);
  return `\`gh api ${endpoint}\` answered, but with no usable list of contexts: ${quoted(answer)}`;
}

/**
 * The answer itself, bounded: a diagnostic that pastes a 32MB body into the tick log replaces a silent failure with an unreadable one.
 * @param text the answer as it came
 */
function quoted(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > ECHOED_ANSWER_CHARS ? `${trimmed.slice(0, ECHOED_ANSWER_CHARS)}... (${trimmed.length} chars)` : trimmed;
}

function parsedOrNull<Answer = unknown>(text: string): Answer | null {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * A non-empty list of names, or `null`: an empty required set is "could not read", never "nothing blocks".
 * @param value what a source gave for the names
 */
function usableNames(value: unknown): string[] | null {
  const isMalformedList = !Array.isArray(value) || value.length === 0 || value.some((v) => !(typeof v === "string" && v));
  if (isMalformedList) return null;
  return [...new Set<string>(value)];
}

/**
 * Reads `args` through `run`, keeping a refusal apart from the answer: a refusal says nothing about whether `main` is protected, so it is never read as if it did.
 * @param run the executor that runs `gh`
 * @param commandArguments the `gh` arguments to read with
 */
function attempt(run: RowsRun, commandArguments: string[]): Attempt {
  try {
    return { answer: run(commandArguments) };
  } catch (error) {
    return { refusal: String((error as RefusedRunFailure | undefined)?.message ?? error).split("\n", 1)[0].trim() };
  }
}

/**
 * `main`'s tip commit and its committer date, as GitHub states them (not checked: the gate holds the rule for what a usable tip is). THROWS when the read is refused.
 * @param request the executor the read is made with
 * @param request.run the executor that runs `gh`
 */
export function mainTipOf({ run }: RunCarrying): MainTip | null {
  return parsedOrNull(run(["api", "repos/{owner}/{repo}/commits/main", "--jq", "{sha: .sha, date: .commit.committer.date}"]));
}

/**
 * Every pull request opened from `branch`, whatever its state (`--state all`: a closed one is the point), at most `limit`. `null` when the answer is not a list.
 * @param request the branch to list and the executor that asks
 * @param request.branch the head branch of the pull requests
 * @param request.limit the most pull requests to list
 * @param request.run the executor that runs `gh`
 */
export function pullsOfBranch({ branch, limit, run }: BranchPullsRequest): BranchPull[] | null {
  const parsed = JSON.parse(run(["pr", "list", "--head", branch, "--state", "all", "--limit", String(limit), "--json", "number,state"]));
  return Array.isArray(parsed) ? parsed.map((pr: BranchPull) =>({ number: pr.number, state: String(pr.state) })) : null;
}

/**
 * The newest 100 merged pull requests, in `gh pr list --json` shape. `null` when the answer is not a list. THROWS when the read is refused.
 * @param request the executor the read is made with
 * @param request.run the executor that runs `gh`
 */
export function newestMergedPulls({ run }: RunCarrying): MergedPull[] | null {
  const parsed = JSON.parse(run(["pr", "list", "--state", "merged", "--limit", "100", "--json", "number,headRefName,mergedAt,title,labels"]));
  return Array.isArray(parsed) ? parsed : null;
}

/** The arguments that list the open pull requests, newest `limit` first, with the JSON fields `fields` names. The gate runs them through its own executor, which folds and memoises by them. */
export const openPullListArguments = (limit: number, fields: string): string[] => ["pr", "list", "--state", "open", "--limit", String(limit), "--json", fields];

/**
 * The file names of a pull request past the 100 its listing carries, all pages. THROWS when the read is refused.
 * @param request the pull request and the executor that asks
 * @param request.number the number of the pull request
 * @param request.run the executor that runs `gh`
 */
export function pullFileNamesOf({ number, run }: PullNumberArguments): string[] {
  return run(["api", "--paginate", `repos/{owner}/{repo}/pulls/${number}/files?per_page=100`, "--jq", ".[].filename"]).split("\n").filter(Boolean);
}

/**
 * The shas of a pull request's commits, oldest first. REST and not the list call: `commits` on `gh pr list --limit 100` is refused outright by GraphQL ("requesting up to 1,000,000 possible nodes"), and REST returns every commit.
 * @param request the repository, the pull request and the executor that asks
 * @param request.repo the repository, as `owner/name`
 * @param request.number the number of the pull request
 * @param request.run the executor that runs `gh`
 */
export function commitShasOf({ repo, number, run }: RepositoryRowArguments): string[] {
  return run(["api", `repos/${repo}/pulls/${number}/commits`, "--paginate", "--jq", ".[].sha"]).split("\n").map((line) => line.trim()).filter((line) => line !== "");
}

/**
 * The compare API's diff, `base...head`, as text: `merge-base(base, head)..head`, because the gate holds no checkout. Read as a diff and not the JSON's per-file `patch`, which truncates a file's patch silently
 * and would hash two different changes to one id. THROWS when the read is refused, GitHub's own "diff too large" included.
 * @param request the repository, the two ends of the comparison and the executor that asks
 * @param request.repo the repository, as `owner/name`
 * @param request.base the base ref of the comparison
 * @param request.head the head ref of the comparison
 * @param request.run the executor that runs `gh`
 */
export function compareDiffOf({ repo, base, head, run }: CompareArguments): string {
  return run(["api", "-H", "Accept: application/vnd.github.diff", `repos/${repo}/compare/${base}...${head}`]);
}

/**
 * The names of the check runs that concluded `failure` at `commit` (an abbreviation resolves), without repeats. THROWS when the read is refused.
 * @param request the repository, the commit and the executor that asks
 * @param request.repo the repository, as `owner/name`
 * @param request.commit the commit, or an abbreviation of it
 * @param request.run the executor that runs `gh`
 */
export function failingCheckNamesAt({ repo, commit, run }: CommitArguments): string[] {
  const out = run(["api", `repos/${repo}/commits/${commit}/check-runs?per_page=100`, "--paginate", "--jq", '.check_runs[] | select(.conclusion == "failure") | .name']);
  return [...new Set(out.split("\n").map((line) => line.trim()).filter((line) => line !== ""))];
}

/**
 * The check runs at `commit` with each one's `output.summary`, where a check says what clears it. THROWS when the read is refused.
 * @param request the repository, the commit and the executor that asks
 * @param request.repo the repository, as `owner/name`
 * @param request.commit the commit whose check runs are read
 * @param request.run the executor that runs `gh`
 */
export function checkRunSummariesAt({ repo, commit, run }: CommitArguments): CheckRunSummary[] {
  const out = run(["api", `repos/${repo}/commits/${commit}/check-runs?per_page=100`, "--paginate", "--jq", ".check_runs[] | {id, name, summary: .output.summary}"]);
  return out.split("\n").filter((line) => line.trim() !== "").map((line) => JSON.parse(line));
}

/**
 * The newest 50 `merge_group` runs of `repo`: their id, branch and creation time, and (with `withConclusion`) how each concluded. THROWS when the read is refused.
 * @param request the repository, whether conclusions are read, and the executor that asks
 * @param request.repo the repository, as `owner/name`
 * @param request.withConclusion whether each run's conclusion is read too
 * @param request.run the executor that runs `gh`
 */
export function mergeGroupRunsOf({ repo, withConclusion, run }: MergeGroupRunsRequest): MergeGroupRun[] {
  const fields = withConclusion ? "{id, head_branch, conclusion, created_at}" : "{id, head_branch, created_at}";
  const listed: unknown[] = JSON.parse(run(["api", `repos/${repo}/actions/runs?event=merge_group&per_page=50`, "--jq", `[.workflow_runs[] | ${fields}]`]));
  return listed.map((one) => presentFields<MergeGroupRun>(one));
}

/** What the gate reads of a job to tell whether it ever got a runner: its conclusion, the runner it ran on and how many steps it ran. */
const JOB_FIELDS = "{conclusion, runner_name, steps: (.steps // [] | length)}";

/**
 * The jobs of workflow run `runId`, each with {@link JOB_FIELDS}. THROWS when the read is refused.
 * @param request the repository, the run and the executor that asks
 * @param request.repo the repository, as `owner/name`
 * @param request.runId the id of the workflow run
 * @param request.run the executor that runs `gh`
 */
export function jobsOfMergeGroupRun({ repo, runId, run }: MergeGroupJobsRequest): ActionsJob[] {
  return JSON.parse(run(["api", `repos/${repo}/actions/runs/${runId}/jobs?per_page=100`, "--jq", `[.jobs[] | ${JOB_FIELDS}]`]));
}

/**
 * One Actions job, with {@link JOB_FIELDS}. THROWS when the read is refused.
 * @param request the repository, the job and the executor that asks
 * @param request.repo the repository, as `owner/name`
 * @param request.jobId the id of the job
 * @param request.run the executor that runs `gh`
 */
export function actionsJobOf({ repo, jobId, run }: ActionsJobRequest): ActionsJob {
  return JSON.parse(run(["api", `repos/${repo}/actions/jobs/${jobId}`, "--jq", JOB_FIELDS]));
}

/**
 * The open rows, newest `limit`, with the JSON fields `fields` names. THROWS when the read is refused, and when the answer parses but is not a list (a refusal too, which said nothing for three ticks before it was
 * named).
 * @param request the open rows to read: how many, which fields, and the executor that asks
 * @param request.limit the most rows to list
 * @param request.fields the JSON fields to print for each row
 * @param request.run the executor that runs `gh`
 */
export function openRowsOf({ limit, fields, run }: OpenRowsRequest): ListedRow[] {
  const answer = run(["issue", "list", "--state", "open", "--limit", String(limit), "--json", fields]);
  const parsed = JSON.parse(answer);
  if (Array.isArray(parsed)) return presentedRows(parsed);
  throw new Error(`the answer was not a list: ${JSON.stringify(String(answer).slice(0, 120))}`);
}

/**
 * The names of the repository's labels that start with `prefix`, or `null` when the answer is not a list. `gh label list --json` prints ZERO BYTES, not `[]`, when nothing matches, which is no label. THROWS when the read is refused.
 * @param request the prefix to match and the executor that asks
 * @param request.prefix the start of the label names to keep
 * @param request.run the executor that runs `gh`
 */
export function labelNamesWithPrefix({ prefix, run }: LabelPrefixRequest): string[] | null {
  const text = run(["label", "list", "--search", prefix, "--limit", "100", "--json", "name"]);
  if (text.trim() === "") return [];
  const labels = JSON.parse(text);
  if (!Array.isArray(labels)) return null;
  return labels.map((label) => label?.name).filter((name) => typeof name === "string" && name.startsWith(prefix));
}
