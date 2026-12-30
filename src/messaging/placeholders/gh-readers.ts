/**
 * The real reads behind the vocabulary: GitHub's API through `gh`, `systemctl show`, and the fleet-watch and work-tick files the host names.
 */

import { present } from "../../lib/present.ts";
import type { AsyncRowsRun } from "../../plugins/contracts/code-host-rows-facts.types.ts";
import { rows } from "../../plugins/rows.ts";
import type { FleetFiles, GhReadersOptions, GithubApi, Readers } from "../placeholders.types.ts";
import type { IssueAnswer } from "../sources/answers.types.ts";
import { readFleetRoster } from "../sources/readers/fleet-roster.ts";
import { readLastTick } from "../sources/readers/gate-unit.ts";
import { readLastMerge } from "../sources/readers/last-merge.ts";
import { readWaitingRows } from "../sources/readers/waiting-rows.ts";
import { answerOf, isCommentAnswer, isIssueAnswer, isPullAnswer, isReleaseAnswer, isRunAnswer, labelName } from "../sources/stall.ts";
import { fieldValue } from "./vocabulary.ts";

const ROWS_PER_PAGE = 100;

/**
 * The real reads. `gh` takes an argv and resolves to what it printed; `systemctl` the same for `--user show`. Both are the caller's, so a test owns them
 * and so does the host (which decides which account `gh` is). `readLastMerge` and `readWaitingRows` are `sources/readers/`'s, so "the last merge" and "ready"
 * mean here what they mean to the watch's readers.
 *
 * `fleet` and `gate` read FILES, not GitHub, so the host that has them names them (`fleet`: the two files `fleet-watch` writes; `gateRecordPath`: the record
 * the tick writes at the end of `main()`). A host that names none gets a reader that refuses and says so, never a guess at a path.
 *
 * `repo` is the tracker's repository. A host with no project (a ticket-only one, HEY-104) names none: the readers of its rows and pull requests then refuse by name, as `fleet` and `gate` do without their files.
 * The issues endpoint answers for a pull request too, and "the row's state" of one would be a different fact than its pull request's.
 * `reviewDecision` is EMPTY when the base requires no approval (`.claude/rules/main-review-requirement.md`): that is a reading, and it says "none".
 * `systemctl show` of a name it has never heard of prints `ActiveState=inactive`: a false reading of a unit that does not exist.
 * `releases/latest` is the newest PUBLISHED release: a draft or a prerelease is not "the newest release" to the chairman either.
 * @param options the reads' dependencies, as the host supplies them
 * @param options.gh runs GitHub's API calls
 * @param options.systemctl runs `systemctl` with the given argv and returns its output
 * @param options.repo the tracker's repository, or undefined on a host with no project
 * @param options.fleet the two fleet-watch files, when the host names them
 * @param options.gateRecordPath the record the work tick writes at its end, when the host names it
 * @param options.now the clock, in milliseconds
 */
export function createGhReaders({ gh, systemctl, repo, fleet, gateRecordPath, now = Date.now }: GhReadersOptions): Readers {
  const context: GhContext = {
    github: githubApiOf(gh), repo, gh, systemctl, fleet, gateRecordPath, now,
  };
  return { ...githubReaders(context), ...hostReaders(context) };
}

type GhContext = {
  github: ReturnType<typeof githubApiOf>;
  repo: string | undefined;
  gh: AsyncRowsRun;
  systemctl: (argv: string[]) => Promise<string>;
  fleet: FleetFiles | undefined;
  gateRecordPath: string | undefined;
  now: () => number;
};

function githubReaders(context: GhContext): Omit<Readers, "unit" | "fleet" | "gate"> {
  return {
    issue: (number) => readIssue(context, number), pr: (number) => readPr(context, number), run: (id) => readRun(context, id),
    ready: () => readReady(context), open: () => readOpen(context), lastMerge: () => lastMergeOf(context),
    comment: (id) => readComment(context, id), release: (name) => readRelease(context, name),
  };
}

function hostReaders(context: GhContext): Pick<Readers, "unit" | "fleet" | "gate"> {
  return { unit: (name) => readUnit(context, name), fleet: () => readFleet(context), gate: () => readGate(context) };
}

function githubApiOf(gh: AsyncRowsRun): GithubApi {
  return { api: async (path: string) => rows().restGetAsync({ path, run: gh }) };
}

async function readIssue(context: GhContext, number: number) {
  const issue = answerOf(await context.github.api(`repos/${trackerOf(context.repo)}/issues/${number}`), isIssueAnswer);
  if (issue.pull_request !== undefined) throw new TypeError(`${number} is a pull request: ask for {{pr:${number}.state}}`);
  return { number: issue.number, state: issue.state, labels: present(issue.labels, "the labels of an issue").map(labelName) };
}

async function readPr(context: GhContext, number: number) {
  const [answer, decision] = await Promise.all([context.github.api(`repos/${trackerOf(context.repo)}/pulls/${number}`), rows().pullReviewDecisionAsync({ repo: trackerOf(context.repo), number, run: context.gh })]);
  const pull = answerOf(answer, isPullAnswer);
  return { number: pull.number, state: pull.merged_at ? "merged" : pull.state, review: reviewWord(decision) };
}

/**
 * The review a pull request reads as: its decision, or "none" when there is none, the empty decision included.
 * @param decision the review decision GitHub gives, if any
 */
function reviewWord(decision: string | null): string {
  if (!decision) return "none";
  return decision;
}

async function readRun(context: GhContext, id: number) {
  const run = answerOf(await context.github.api(`repos/${trackerOf(context.repo)}/actions/runs/${id}`), isRunAnswer);
  return { status: String(run.status), conclusion: run.conclusion ?? null };
}

async function readReady(context: GhContext) {
  const waiting = await readWaitingRows({ github: context.github, repo: trackerOf(context.repo) });
  return { count: waiting.length };
}

async function readOpen(context: GhContext) {
  return { count: await countOpenRows(context.github, trackerOf(context.repo)) };
}

async function lastMergeOf(context: GhContext) {
  return { at: await readLastMerge({ github: context.github, repo: trackerOf(context.repo) }) };
}

async function readComment(context: GhContext, id: number) {
  const comment = answerOf(await context.github.api(`repos/${trackerOf(context.repo)}/issues/comments/${id}`), isCommentAnswer);
  return { body: comment.body, url: comment.html_url };
}

async function readRelease(context: GhContext, name: string) {
  const release = answerOf(await context.github.api(`repos/${name}/releases/latest`), isReleaseAnswer);
  return { tag: release.tag_name };
}

async function readUnit(context: GhContext, name: string) {
  const properties = parseProperties(await context.systemctl(["--user", "show", name, "-p", "ActiveState,LoadState"]));
  if (properties.LoadState === undefined || properties.LoadState === "not-found") throw new RangeError(`systemd has no unit named ${name}`);
  return { state: fieldValue(properties.ActiveState, "ActiveState") };
}

async function readFleet(context: GhContext) {
  if (context.fleet === undefined) throw new TypeError("this host named no fleet-watch state files, so the fleet cannot be read");
  return readFleetRoster({ ...context.fleet, now: context.now() });
}

async function readGate(context: GhContext) {
  if (context.gateRecordPath === undefined) throw new TypeError("this host named no work-tick completion record, so the gate cannot be read");
  return readLastTick({ recordPath: context.gateRecordPath });
}

function trackerOf(repository: string | undefined): string {
  if (repository === undefined) throw new TypeError("this host has no project, so the rows and pull requests of a tracker cannot be read from it");
  return repository;
}

/** `text` is `systemctl show` output, `Key=value` per line. */
function parseProperties(text: string): Record<string, string> {
  return Object.fromEntries(text.split("\n").filter((line) => line.includes("=")).map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
}

/**
 * How many ROWS are open: the issues, never the pull requests the issues endpoint lists beside them (`repos/<repo>.open_issues_count` counts both, so it is
 * not this fact). `github` lists the issues of `repo`, paged to the end, so a count over one page is the count and not the page's size.
 * @param github the GitHub API calls the count is read through
 * @param repository the repository whose open rows are counted
 */
async function countOpenRows(github: GithubApi, repository: string): Promise<number> {
  let count = 0;
  let page = 1;
  let listed: IssueAnswer[];
  do {
    listed = await openIssuesPage(github, `repos/${repository}/issues?state=open&per_page=${ROWS_PER_PAGE}&page=${page++}`);
    count += listed.filter((issue) => issue.pull_request === undefined).length;
  } while (listed.length >= ROWS_PER_PAGE);
  return count;
}

/** One page of the issues endpoint at `path`, as `github` answers it. @throws {TypeError} when that is not a list */
async function openIssuesPage(github: GithubApi, path: string): Promise<IssueAnswer[]> {
  const listed = await github.api(path);
  if (!Array.isArray(listed)) throw new TypeError("GitHub's list of open issues was not a list");
  return listed.map((issue) => answerOf(issue, isIssueAnswer));
}
