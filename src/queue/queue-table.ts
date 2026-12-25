#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: print the pipeline's sections -- trunk, open PRs, stalled work, red checks on merged PRs, this host, and (#790) branch prefixes
import { execFileSync } from "node:child_process";
import { loadavg } from "node:os";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { refuseUnknownFlags, flagValue } from "../lib/cli-flags.ts";
import { behindByCount } from "./queue-stalled.ts";
import { REPO } from "../project/project-identity.ts";
import { sandboxGitEnv as sandboxGitEnvironment } from "../lib/git-env.ts";
import { newestPerName } from "../ci/newest-check-run.ts";
export {newestPerName} from "../ci/newest-check-run.ts";
import { holdersOf } from "../pulls/pr-hold-state.ts";
import { brokenChecks } from "../pulls/red-pr.ts";
import { armedFromApi } from "../pulls/pr-armed-state.ts";
import { readRequiredContexts } from "../work-gate/causes/pr-checks.ts";
import type { RowsRun } from "../plugins/contracts/code-host-rows.ts";
import type { OpenPullRow, PullQueueNode } from "../plugins/contracts/code-host-rows-queue.ts";
import { rows } from "../plugins/rows.ts";
import { ask } from "../queue-table/read-or-null.ts";
import { renderOpenPRs, renderStalled } from "../queue-table/open-pr-section.ts";
export { renderOpenPRs, renderStalled } from "../queue-table/open-pr-section.ts";
import { branchNamesOf, renderBranchPrefixes } from "../queue-table/branch-prefix-census.ts";
export { renderBranchPrefixes, branchPrefixCensus } from "../queue-table/branch-prefix-census.ts";
import { nonSuccessByName, renderMergedChecks } from "../queue-table/merged-checks-section.ts";
export { NOT_RED, isRed, nonSuccessByName, windowOf, renderMergedChecks } from "../queue-table/merged-checks-section.ts";
import { apiBudget, renderBudget } from "../queue-table/api-budget-reading.ts";
export { apiBudget, renderBudget } from "../queue-table/api-budget-reading.ts";
import { gitProcessCount, memoryReadings, renderHost, topConsumers } from "../queue-table/host-reading.ts";
export { GIT_PROCESS_CEILING, LOAD_CEILING, hostContention, reliefFor, renderHost, topConsumers } from "../queue-table/host-reading.ts";
export type { HostState } from "../queue-table/host-reading.ts";
export type Pool = import("../gh/api-pool.ts").Pool;

export const EXIT = { EXAMINED: 0, INCOMPLETE: 2 };

/** How many commits on main section 4 examines. */
export const MERGED_HEADS_EXAMINED = 10;

/** A PR whose head has not moved in this long, while it is behind, is stalled rather than waiting. */
export const STALL_MINUTES = 90;

/**
 * Every `gh` call this process has made. A budget level alone does not say whether this table spent it, so the table reports its own cost beside the level.
 */
let ghCalls = 0;

/**
 * The code host's own runner, counted: every call the table's reads make goes through it, so the count is the table's cost. Its stderr is kept to the failure's message, because a refused read here is a `?`, never a journal line.
 * @param commandArguments the arguments for the `gh` call
 */
const gh: RowsRun = (commandArguments) => {
  ghCalls += 1;
  return rows().runnerWith({ echo: false })(commandArguments);
};
const git = (commandArguments: string[]) => {
  try {
    return { status: 0, stdout: execFileSync("git", commandArguments, { encoding: "utf8", env: sandboxGitEnvironment() }) };
  } catch {
    return { status: 1, stdout: "" };
  }
};

/**
 * Throws on failure, unlike the local `git` above: a completeness statement that swallowed its own read would report "OK, 0 of 0 checked" having asked nothing.
 * @param commandArguments the arguments for `git`
 */
const defaultRunGit: (commandArguments: string[]) => string = (commandArguments): string => execFileSync("git", commandArguments, { encoding: "utf8", env: sandboxGitEnvironment() });

/**
 * The live `run` that `collect()` hands `apiBudget`. It is not counted in `ghCalls`, so a meter does not report its own observation as consumption.
 * @param commandArguments the arguments for the `gh` call
 */
export const ghHeaders: RowsRun = (commandArguments) => rows().runnerWith({ echo: false })(commandArguments);

function main() {
  refuseUnknownFlags(["--json"], { entry: import.meta.url, command: "node packages/agent-org/src/queue/queue-table.ts" });
  const data = collect();
  if (flagValue(process.argv, "json") !== undefined || process.argv.includes("--json")) {
    printJsonTable(data);
  }
  const { text, code } = render(data);
  process.stdout.write(`${text}\n`);
  process.exit(code);
}

function printJsonTable(data: ReturnType<typeof collect>) {
  process.stdout.write(`${JSON.stringify({
    trunk: data.trunk, prs: data.prs,
    merged: data.merged && [...nonSuccessByName(data.merged).byName.entries()]
      .map(([name, prs]) => ({ name, prs })),
  }, null, 2)}\n`);
  process.exit(data.prs && data.merged && data.trunk ? EXIT.EXAMINED : EXIT.INCOMPLETE);
}

/**
 * The budget is read last, so `spent` counts every call above it.
 * @param now the moment the table is drawn
 */
export function collect(now = new Date()) {
  const isFetched = fetchRefs(git);
  const trunk = trunkState();
  const raw = openPRs();
  const base = trunk?.sha ?? "origin/main";
  const prs = raw === null ? null : prRowsOf(raw, base, now);
  const data = { trunk, prs, merged: recentlyMerged(), now, fetched: isFetched, required: requiredContexts(),
    host: hostState(), branchCensus: ask(() => fetchRemoteBranchesChecked()) };
  return { ...data, budget: apiBudget({ run: ghHeaders }), spent: ghCallsMade() };
}

function prRowsOf(raw: NonNullable<ReturnType<typeof openPRs>>, base: string, now: Date) {
  return raw.map((pr) => {
    const behind = git(["rev-list", "--count", `${pr.headRefOid}..${base}`]).status === 0
      ? behindByCount(base, pr.headRefOid, git)
      : null;
    return prRow(pr, behind, now);
  });
}

export function ghCallsMade(): number { return ghCalls; }

/**
 * Lists the remote's branches by their short names, examined against an independent second read of the same remote. A `fetch` that ran a while ago can leave the local read stale without either command failing, so it throws on a mismatch rather than report a population that may have moved between the two reads.
 * It reads each branch by its symref, not its name, because `%(refname:short)` collapses `origin/HEAD` to `origin`, which the census would flag as a stray on every run. It exists to catch a branch named `origin` pushed to the remote, which a check that asks only for a prefix never sees.
 * @param given the options: the reader of git
 * @param given.run the reader of git, which may throw
 */
export function fetchRemoteBranchesChecked({ run = defaultRunGit }: { run?: typeof defaultRunGit; } = {}): { branches: string[]; remoteCount: number; } {
  const localRaw = readOrRefuse(run, ["for-each-ref", "--format=%(refname:short)%09%(symref)", "refs/remotes/origin"],
    "queue-table: could not list remote-tracking branches -- refusing to census. ");
  const branches = branchNamesOf(localRaw);
  const remoteRaw = readOrRefuse(run, ["ls-remote", "--heads", "origin"],
    "queue-table: could not ask the remote for its own branch count -- refusing to "
    + "census a population it cannot vouch for. ");
  const remoteCount = remoteRaw.split("\n").map((line) => line.trim()).filter(Boolean).length;
  refuseIfCountsDiffer(branches.length, remoteCount);
  return { branches, remoteCount };
}

function readOrRefuse(run: typeof defaultRunGit, commandArguments: string[], refusal: string): string {
  try {
    return run(commandArguments);
  } catch (error) {
    throw new Error(`${refusal}${(error as Error).message}`, { cause: error });
  }
}

function refuseIfCountsDiffer(examined: number, remoteCount: number): void {
  if (examined !== remoteCount) {
    throw new Error(`queue-table: examined ${examined} branch(es) from the local mirror but the `
      + `remote reports ${remoteCount} -- refusing to census a population that may have moved between `
      + `the two reads. Run \`git fetch --prune origin\` and retry.`);
  }
}

/**
 * PURE. One PR's row, from facts already gathered, so every shape is exercisable without a network. It counts `behind` from git and reads redness from check-runs, because `mergeStateStatus` reads BLOCKED for a stale base and for a failing required check alike.
 * A missing queue or draft reading is `null`, never `false`: "not a draft" for a payload that did not carry the flag would read as armed-and-ready work. Each field is carried through, because a field added here and dropped in this row is a field nobody has.
 * `stalled` misses a PR that is behind and red, since `update-branch` carries only green PRs and its owner's fixes keep it from reading as untouched, so that case needs its own predicate, `absorbed`.
 * @param pr the PR as `openPRs()` read it
 * @param pr.number the PR's number
 * @param pr.headRefName the PR's head branch name
 * @param pr.headRefOid the commit at the head of the PR's branch
 * @param pr.armed whether auto-merge is armed, or null when that could not be read
 * @param pr.queue the PR's merge-queue reading, if any
 * @param pr.holders the hold labels on the PR
 * @param pr.updatedAt when the PR was last updated
 * @param pr.redChecks the names of the PR's red checks, or null when they could not be read
 * @param pr.draft whether the PR is a draft, or null when the listing did not say
 * @param behind how many commits the PR is behind its base, or null when that could not be counted
 * @param now the moment the row is made
 */
export function prRow(pr: PrFacts, behind: number | null, now: Date) {
  const idleMinutes = Math.round((now.getTime() - new Date(pr.updatedAt).getTime()) / 60000);
  return {
    ...prIdentity(pr, behind),
    armed: pr.armed,
    ...prQueueAndHolds(pr),
    idleMinutes,
    draft: pr.draft ?? null,
    ...prStaleness(behind, idleMinutes, pr.redChecks),
    red: pr.redChecks,
  };
}

type PrFacts = {
  number: number; headRefName: string; headRefOid: string;
  armed: boolean | null; queue?: { state?: string; position?: number; } | null; holders?: string[];
  updatedAt: string; redChecks: string[] | null; draft?: boolean | null;
};

function prIdentity(pr: PrFacts, behind: number | null) {
  const owner = pr.headRefName.includes("/") ? pr.headRefName.split("/", 1)[0] : "(no prefix)";
  return { number: pr.number, owner, behind };
}

function prQueueAndHolds(pr: PrFacts) {
  return { queue: pr.queue ?? null, holders: pr.holders ?? [] };
}

function prStaleness(behind: number | null, idleMinutes: number, redChecks: string[] | null) {
  return {
    stalled: (behind ?? 0) > 0 && idleMinutes >= STALL_MINUTES,
    absorbed: (behind ?? 0) > 0 && (redChecks?.length ?? 0) > 0,
  };
}

export function trunkState(): { sha: string; runId: string; conclusion: string; status: string; } | null {
  const sha = ask(() => rows().mainShaOf({ repo: REPO, run: gh }));
  if (!sha) return null;
  const runs = ask(() => rows().checkoutWorkflowRunsOf({ workflow: "trunk.yml", limit: 20, run: gh }));
  if (!Array.isArray(runs)) return { sha, runId: "?", conclusion: "?", status: "?" };
  const mine = runs.find((r: { headSha: string; }) => r.headSha === sha);
  return mine
    ? { sha, runId: String(mine.databaseId), conclusion: mine.conclusion || "(none yet)", status: mine.status }
    : { sha, runId: "(no run)", conclusion: "(none)", status: "(none)" };
}

/**
 * Every open PR, with its red check names. A `null` red list means the lookup failed for that PR.
 * It reads REST, not `gh pr list`, because the GraphQL pool can run out during an outage, and this table exists to report one.
 * `armed` is asked of `armedFromApi` with the queue read beside the REST list, because REST shows no auto-merge for a PR in the merge queue.
 * A listing that carries no draft flag is `null`, not `false`. Holders use `holdersOf`, the predicate the arm path uses, because a held PR is disarmed on purpose.
 */
export function openPRs() {
  const prs = ask(() => rows().openPullRowsOf({ repo: REPO, run: gh }));
  if (!Array.isArray(prs)) return null;
  const queue = queueEntries();
  return prs.map((pr) => openPrFacts(pr, queue));
}

function openPrFacts(pr: OpenPullRow, queue: ReturnType<typeof queueEntries>) {
  return {
    number: pr.number,
    headRefName: pr.headRefName,
    headRefOid: pr.headRefOid,
    updatedAt: pr.updatedAt,
    ...armedState(pr, queue),
    draft: pr.draft,
    holders: holdersOf([...pr.labels]),
    redChecks: brokenCheckNames(pr.labels.map((name) => ({ name })), checksOnSha(pr.headRefOid)),
  };
}

/**
 * Each open PR's queue reading by number, or `null` when the queue could not be asked. NULL, NEVER AN EMPTY
 * MAP: an empty map says "read it, nobody is queued", and a GraphQL outage must not produce that answer.
 *
 * The reading is the queue field REST cannot carry (`mergeQueueEntry` is a GraphQL-only object), for every open
 * pull request in ONE call -- the code host's `pullQueueStatesOf` asks it -- and `autoMergeRequest` rides along so
 * a single node answers `armedFromApi`'s whole question. First 100, matching the REST page of `openPRs`.
 */
export function queueEntries(): Map<number, PullQueueNode> | null {
  const nodes = ask(() => rows().pullQueueStatesOf({ repo: REPO, run: gh }));
  if (!Array.isArray(nodes)) return null;
  return new Map(nodes.map((node) => [node.number, node]));
}

/**
 * PURE. Is this listed pull request armed, and where in the queue is it? One question, put to
 * `armedFromApi` and to nothing else in this file.
 *
 * `merged: false` is a fact about the population, not a guess: this is the OPEN list. `armed` is `null`
 * when the queue reading is missing for this PR (unreadable, or the PR was past the first 100) and REST
 * alone shows no auto-merge -- the state in which "not armed" would be an answer nobody had made.
 *
 * @param pr one element of the REST pulls list
 * @param pr.number the number
 * @param pr.auto_merge the auto_merge
 * @param queue the queue readings by number, or null when the queue could not be asked
 */
export function armedState(pr: { number: number; auto_merge?: unknown; }, queue: ReturnType<typeof queueEntries>): { armed: boolean | null; queue: { state?: string; position?: number; } | null; } {
  const node = queue?.get(pr.number);
  const view = { merged: false, autoMergeRequest: pr.auto_merge ?? node?.autoMergeRequest ?? null,
    mergeQueueEntry: node?.mergeQueueEntry ?? null };
  const armed = armedFromApi(view);
  return { armed: armed || node ? armed : null, queue: view.mergeQueueEntry };
}

/**
 * Names the broken checks of a PR with `brokenChecks`, not `isRed`: a held PR is red by design, so `isRed` would call it broken. `brokenChecks` leaves out a hold's own two jobs and keeps every other red, so a held PR with a real failure is still named.
 * The mapping to the decider's shape happens here, so the hold's job list is never copied. `null` stays `null`: an unreadable sha is not an empty list of reds.
 * @param labels the PR's labels
 * @param checks the check runs on the PR's head, or null when they could not be read
 */
export function brokenCheckNames(labels: { name?: string; }[] | undefined, checks: { name: string; conclusion: string; }[] | null): string[] | null {
  if (checks === null) return null;
  const statusCheckRollup = checks.map((c) => ({ name: c.name, conclusion: c.conclusion.toUpperCase() }));
  return brokenChecks({ labels, statusCheckRollup }).map((c) => c.name);
}

/**
 * Every check-run on one sha, newest per name. `null` when the lookup fails, never an empty list -- an
 * unreadable sha and a sha with no checks are different facts and the caller reports them differently.
 * @param sha the commit whose check runs are read
 */
export function checksOnSha(sha: string): { name: string; conclusion: string; }[] | null {
  const runs = ask(() => rows().checkRunBriefsOf({ repo: REPO, sha, run: gh }));
  if (runs === null) return null;
  return newestPerName([...runs] as Parameters<typeof newestPerName>[0]).map((c) => ({ name: c.name, conclusion: c.conclusion ?? "" }));
}

/**
 * The last N merged PRs, each head's checks, and WHEN THE OLDEST OF THEM MERGED.
 * The window is part of the figure: a count without its denominator and its window is not a measurement, since "a check was red once, months ago" and "a check has been red all morning" are different facts.
 * @param limit how many merged PRs to read, `MERGED_HEADS_EXAMINED` by default
 */
export function recentlyMerged(limit = MERGED_HEADS_EXAMINED) {
  const commits = mergeCommitsOnMain(limit);
  if (commits === null) return null;
  return commits.map((commit) => ({
    number: commit.pr,
    sha: commit.sha,
    mergedAt: commit.date,
    checks: checksOnSha(commit.sha),
  }));
}

/**
 * The last N commits on `main`'s FIRST-PARENT chain, with the PR each merge names.
 * The population is main's own log, not merged PRs' head shas: a merged PR's head is the branch tip before the merge, while post-merge check-runs attach to the merge commit itself, so a PR-head read cannot see the checks that are red on main.
 * @param limit how many commits to read
 * @param given the options: the reader of the log
 * @param given.run reads the log of `limit` commits, `defaultGitLog` by default
 */
export function mergeCommitsOnMain(limit: number, { run = defaultGitLog } = {}): { sha: string; pr: number | null; date: string | null; }[] | null {
  const log = ask(() => run(limit));
  if (log === null) return null;
  return log.trim().split("\n").filter(Boolean).map((line) => {
    const [sha, date, subject] = line.split("\t", 3);
    const named = /Merge pull request #(\d+)/.exec(subject ?? "");
    return { sha, date: date ?? null, pr: named ? Number(named[1]) : null };
  });
}

function defaultGitLog(limit: number) {
  return execFileSync("git",
    ["log", "--first-parent", "-n", String(limit), "--format=%H%x09%cI%x09%s", "origin/main"],
    { encoding: "utf8", env: sandboxGitEnvironment() });
}

/**
 * The required status-check contexts on `main`, or `null` if the lookup failed.
 *
 * A check that is NOT in this list blocks nothing, which is why a red one can go unread. `null` prints as unknown rather than as "not required", because guessing in that direction understates the problem.
 * It is the gate's own reader, because classic branch protection is gone and the list lives in the rulesets.
 */
export function requiredContexts() {
  return readRequiredContexts(gh, REPO).contexts;
}

/**
 * The host itself, because a contended machine read as idle owners attributes a machine fault to people. The threshold keys on load and the git count, not on free memory, which macOS keeps small by design; the compressor is reported beside them, since paging is read as a delta.
 * Pages are counted by label and multiplied by the page size `vm_stat` reports, because a positional field reads the four-word compressor label as "by" and prints 0, which reads as good news.
 * The load is `os.loadavg()`, not `sysctl`, because a PATH without `/usr/sbin` made `sysctl` return null on a loaded host, which printed `load ?` as fine. A git count that cannot be read is null, never zero.
 */
export function hostState() {
  const stat = ask(() => execFileSync("vm_stat", [], { encoding: "utf8" }));
  if (stat === null) return null;
  return {
    ...memoryReadings(stat),
    load: loadavg()[0],
    gitProcesses: gitProcessCount(),
    worktrees: worktreeCount(),
    topConsumers: topConsumers(),
  };
}

function worktreeCount(): number {
  return ask(() => execFileSync("git", ["worktree", "list"],
    { encoding: "utf8", env: sandboxGitEnvironment() }).trim().split("\n").length) ?? 0;
}

/**
 * Fetches first, or every count is `?`: the local repository can say how far apart two shas are only for objects it holds, and a sha pushed a minute ago is not one of them.
 * @param runGit runs a git command and returns its status and output
 * @returns whether the fetch succeeded; a failed fetch is reported, never silently tolerated
 */
export function fetchRefs(runGit: (commandArguments: string[]) => { status: number; stdout: string; }): boolean {
  return runGit(["fetch", "--quiet", "origin", "+refs/heads/*:refs/remotes/origin/*"]).status === 0;
}

/**
 * Every section is printed, empty ones included: a section that vanishes when it has nothing to say is indistinguishable from one that was dropped. Each section has its own renderer, because `render` reached a complexity of 18 against this repository's limit of 15.
 * @param readings the table's readings, with the options that default them
 * @param readings.trunk main's latest run, or null when it could not be read
 * @param readings.prs the open PRs, or null when they could not be listed
 * @param readings.merged the merged commits on main, or null when they could not be listed
 * @param readings.now the moment the table is drawn
 * @param readings.fetched whether the git fetch succeeded
 * @param readings.required the required check names on main, or null when they could not be read
 * @param readings.host the host's reading, or null when it could not be read
 * @param readings.branchCensus the census of remote branches, or null when it could not be read
 * @param readings.budget the API budget, or null when it could not be read
 * @param readings.spent how many `gh` calls this table made
 */
export function render(readings: TableReadings) {
  const { now, fetched = true } = readings;
  const sections = sectionsOf(readings);
  const header = [`QUEUE TABLE  ${now.toISOString()}`];
  if (!fetched) header.push("   ! git fetch FAILED -- every 'behind' below is unknown, not zero");
  const text = [...header, "",
    ...sections.flatMap((s) => [s.heading, ...s.body.lines, ""])].join("\n").trimEnd();
  const incomplete = !fetched || sections.some((s) => s.body.incomplete);
  return { text, code: incomplete ? EXIT.INCOMPLETE : EXIT.EXAMINED };
}

type TableReadings = {
  trunk: any; prs: any[] | null; merged: any[] | null; now: Date; fetched?: boolean;
  required?: string[] | null; host?: ReturnType<typeof hostState> | null;
  branchCensus?: { branches: string[]; remoteCount: number; } | null;
  budget?: ReturnType<typeof apiBudget>; spent?: number;
};

const STALLED_HEADING = `3. STALLED OR ABSORBED  (behind and untouched for ${STALL_MINUTES}+ minutes, OR behind`
  + " and red -- the train carries only green PRs, so a red one can never catch up however hard its"
  + " owner pushes, #600)";
const MERGED_HEADING = [`4. NON-SUCCESS CHECKS ON THE LAST ${MERGED_HEADS_EXAMINED} COMMITS ON MAIN, BY NAME`,
  "   (the view the chairman reads. A check red here blocks nothing and is therefore the red people",
  "    stop reading -- which is exactly how one sat on seven merged PRs for ninety minutes.)"].join("\n");
const HOST_HEADING = "5. THIS HOST  (it was the bottleneck on 2026-09-09 and nothing said so)";
const BRANCH_HEADING = "6. BRANCH PREFIXES  (#790 -- a REAL branch can exist with no owner prefix at all, and only "
  + "naming it, never assuming one, tells it apart from a normal role branch. `origin/HEAD`, a "
  + "symbolic ref rather than a branch, is excluded by `%(symref)`, not by name -- its short form "
  + "collapses to the bare string `origin`, which would otherwise read exactly like the anomaly "
  + "this section exists to catch)";

function sectionsOf({ trunk, prs, merged, required = null, host = null, branchCensus = null, budget = null, spent = 0 }: TableReadings) {
  return [
    { heading: "1. TRUNK", body: renderTrunk(trunk) },
    { heading: "2. OPEN PRs  (behind is COUNTED, never read off mergeStateStatus)", body: renderOpenPRs(prs) },
    { heading: STALLED_HEADING, body: { lines: renderStalled(prs ?? []), incomplete: false } },
    { heading: MERGED_HEADING, body: renderMergedChecks(merged, required) },
    { heading: HOST_HEADING, body: withBudget(renderHost(host), budget, spent) },
    { heading: BRANCH_HEADING, body: renderBranchPrefixes(branchCensus) },
  ];
}

/**
 * A run still in flight is not red, because "nothing has said it is green yet" and "it said it is not" need opposite responses.
 * @param trunk main's latest run, or null when it could not be read
 * @returns the section's lines, and whether it is incomplete
 */
export function renderTrunk(trunk: any): { lines: string[]; incomplete: boolean; } {
  if (!trunk) return { lines: ["   ? could not read main's tip"], incomplete: true };
  const lines = [`   main ${trunk.sha.slice(0, 8)}  run ${trunk.runId}  ${trunk.status}/${trunk.conclusion}`];
  if (trunk.status !== "completed") lines.push("   (still running -- not a verdict either way yet)");
  else if (trunk.conclusion !== "success") lines.push("   ^ NOT GREEN -- this is the first line to act on");
  return { lines, incomplete: false };
}

/**
 * Section 5's own lines plus the API budget, appended last as a footer, because the budget is a fact about this table's cost and not about the machine. A budget that could not be read is reported in its own line and does not make the host section incomplete, because the host was read fine.
 * The budget is handed in, never read here, so drawing a table calls no `gh`.
 * @param host the host section, with its lines and whether it is incomplete
 * @param host.lines the host section's lines
 * @param host.incomplete whether the host section is incomplete
 * @param budget the API budget, or null when it could not be read
 * @param spent how many `gh` calls this table made
 */
function withBudget(host: { lines: string[]; incomplete: boolean; }, budget: ReturnType<typeof apiBudget>, spent: number): { lines: string[]; incomplete: boolean; } {
  return { lines: [...host.lines, renderBudget(budget, spent)], incomplete: host.incomplete };
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
