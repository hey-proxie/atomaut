#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: print the pipeline's sections -- trunk, open PRs, stalled work, red checks on merged PRs, this host, and (#790) branch prefixes
import { execFileSync } from "node:child_process";
import { loadavg } from "node:os";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { refuseUnknownFlags, flagValue } from "./lib/cli-flags.ts";
import { behindByCount } from "./queue-stalled.ts";
import { REPO } from "./project-identity.ts";
import { sandboxGitEnv } from "./lib/git-env.ts";
import { newestPerName } from "./newest-check-run.ts";
import { holdersOf } from "./pr-hold-state.ts";
import { brokenChecks } from "./red-pr.ts";
import { armedFromApi } from "./pr-armed-state.ts";
import { readRequiredContexts } from "./work-gate/causes/pr-checks.ts";
import type { RowsRun } from "./plugins/contracts/code-host-rows.ts";
import type { PullQueueNode } from "./plugins/contracts/code-host-rows-queue.ts";
import { rows } from "./plugins/rows.ts";
export type Pool = import("./api-pool.ts").Pool;

export const EXIT = { EXAMINED: 0, INCOMPLETE: 2 };

/**
 * SUCCESS, SKIPPED and NEUTRAL are not red, because `gate`'s own loop treats skipped as success, or every path-filtered job would read as a failure.
 * CANCELLED is a run superseded by a newer run on the same ref, so it is not a verdict about the commit. An empty conclusion is a run still in flight, which is not a verdict either.
 * A mistake in this list reads as a red that is not one, which is the direction that gets acted on.
 */
export const NOT_RED = ["SUCCESS", "SKIPPED", "NEUTRAL", "CANCELLED", ""];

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
 * @param args the arguments for the `gh` call
 */
const gh: RowsRun = (args) => {
  ghCalls += 1;
  return rows().runnerWith({ echo: false })(args);
};
const git = (args: string[]) => {
  try {
    return { status: 0, stdout: execFileSync("git", args, { encoding: "utf8", env: sandboxGitEnv() }) };
  } catch {
    return { status: 1, stdout: "" };
  }
};

/**
 * Runs `fn`, and returns its value, or null when it throws.
 * @param fn the read to try
 */
const ask = <T>(fn: () => T): T | null => { try { return fn(); } catch { return null; } };

/**
 * Throws on failure, unlike the local `git` above: a completeness statement that swallowed its own read would report "OK, 0 of 0 checked" having asked nothing.
 * @param args the arguments for `git`
 */
const defaultRunGit: (args: string[]) => string = (args): string => execFileSync("git", args, { encoding: "utf8", env: sandboxGitEnv() });

/**
 * `load` and `gitProcesses` are nullable even though `os.loadavg()` cannot fail today, so a reader cannot take a missing reading for `false` in `host.load > LOAD_CEILING`.
 */
export type HostState = {compressedMb: number, inactiveMb: number, freeMb: number, pageouts: number, load: number | null, gitProcesses: number | null, worktrees: number, topConsumers?: {pid: string, cpu: number, command: string}[] | null};

/**
 * The live `run` that `collect()` hands `apiBudget`. It is not counted in `ghCalls`, so a meter does not report its own observation as consumption.
 * @param args the arguments for the `gh` call
 */
export const ghHeaders: RowsRun = (args) => rows().runnerWith({ echo: false })(args);

/** How many processes to name. Enough to see a pattern, few enough to read in a table. */
const CONSUMERS_SHOWN = 5;

/** Concurrent git processes above which a carry is contending rather than working. */
export const GIT_PROCESS_CEILING = 10;

/** Load average above which the gate is slow because the host is, not because anything is wrong. */
export const LOAD_CEILING = 12;

/** Processes that are this org's own work, so the relief advice can tell ours from everyone else's. */
const OURS = /^(node|npm|git|tsc|tsx|esbuild|Claude|claude)/;

/** A user application whose presence means a person is USING this machine, not just sharing it. */
const A_PERSON_IS_USING_THIS_MACHINE = /^(zoom\.us|Google Chrome|Safari|Firefox|Slack|Teams|obs|QuickTime)/i;

function main() {
  refuseUnknownFlags(["--json"], { entry: import.meta.url, command: "node packages/agent-org/src/queue-table.ts" });
  const data = collect();
  if (flagValue(process.argv, "json") !== undefined || process.argv.includes("--json")) {
    process.stdout.write(`${JSON.stringify({
      trunk: data.trunk, prs: data.prs,
      merged: data.merged && [...nonSuccessByName(data.merged).byName.entries()]
        .map(([name, prs]) => ({ name, prs })),
    }, null, 2)}\n`);
    process.exit(data.prs && data.merged && data.trunk ? EXIT.EXAMINED : EXIT.INCOMPLETE);
  }
  const { text, code } = render(data);
  process.stdout.write(`${text}\n`);
  process.exit(code);
}

/**
 * The budget is read last, so `spent` counts every call above it.
 * @param now the moment the table is drawn
 */
export function collect(now = new Date()) {
  const fetched = fetchRefs(git);
  const trunk = trunkState();
  const raw = openPRs();
  const base = trunk?.sha ?? "origin/main";
  const prs = raw === null ? null : raw.map((pr) => {
    const behind = git(["rev-list", "--count", `${pr.headRefOid}..${base}`]).status === 0
      ? behindByCount(base, pr.headRefOid, git)
      : null;
    return prRow(pr, behind, now);
  });
  const data = { trunk, prs, merged: recentlyMerged(), now, fetched, required: requiredContexts(),
    host: hostState(), branchCensus: ask(() => fetchRemoteBranchesChecked()) };
  return { ...data, budget: apiBudget({ run: ghHeaders }), spent: ghCallsMade() };
}

export function ghCallsMade(): number { return ghCalls; }

/**
 * Lists the remote's branches by their short names, examined against an independent second read of the same remote. A `fetch` that ran a while ago can leave the local read stale without either command failing, so it throws on a mismatch rather than report a population that may have moved between the two reads.
 * It reads each branch by its symref, not its name, because `%(refname:short)` collapses `origin/HEAD` to `origin`, which the census would flag as a stray on every run. It exists to catch a branch named `origin` pushed to the remote, which a check that asks only for a prefix never sees.
 * @param given the options: the reader of git
 * @param given.run the reader of git, which may throw
 */
export function fetchRemoteBranchesChecked({ run = defaultRunGit }: { run?: typeof defaultRunGit; } = {}): { branches: string[]; remoteCount: number; } {
  let localRaw: string;
  try {
    localRaw = run(["for-each-ref", "--format=%(refname:short)%09%(symref)", "refs/remotes/origin"]);
  } catch (cause) {
    throw new Error(`queue-table: could not list remote-tracking branches -- refusing to census. `
      + `${(cause as Error).message}`, { cause });
  }
  const branches = localRaw.split("\n").map((line) => line.trim()).filter(Boolean)
    .map((line) => line.split("\t"))
    .filter(([, symref]) => !symref)
    .map(([name]) => name.replace(/^origin\//, ""));
  let remoteRaw: string;
  try {
    remoteRaw = run(["ls-remote", "--heads", "origin"]);
  } catch (cause) {
    throw new Error(`queue-table: could not ask the remote for its own branch count -- refusing to `
      + `census a population it cannot vouch for. ${(cause as Error).message}`, { cause });
  }
  const remoteCount = remoteRaw.split("\n").map((line) => line.trim()).filter(Boolean).length;
  if (branches.length !== remoteCount) {
    throw new Error(`queue-table: examined ${branches.length} branch(es) from the local mirror but the `
      + `remote reports ${remoteCount} -- refusing to census a population that may have moved between `
      + `the two reads. Run \`git fetch --prune origin\` and retry.`);
  }
  return { branches, remoteCount };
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
export function prRow(pr: {
        number: number; headRefName: string; headRefOid: string;
        armed: boolean | null; queue?: { state?: string; position?: number; } | null; holders?: string[];
        updatedAt: string; redChecks: string[] | null; draft?: boolean | null;
    }, behind: number | null, now: Date) {
  const owner = pr.headRefName.includes("/") ? pr.headRefName.split("/")[0] : "(no prefix)";
  const idleMinutes = Math.round((now.getTime() - new Date(pr.updatedAt).getTime()) / 60000);
  return {
    number: pr.number,
    owner,
    behind,
    armed: pr.armed,
    queue: pr.queue ?? null,
    holders: pr.holders ?? [],
    idleMinutes,
    draft: pr.draft ?? null,
    stalled: (behind ?? 0) > 0 && idleMinutes >= STALL_MINUTES,
    absorbed: (behind ?? 0) > 0 && (pr.redChecks?.length ?? 0) > 0,
    red: pr.redChecks,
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
  return prs.map((pr) => ({
    number: pr.number,
    headRefName: pr.headRefName,
    headRefOid: pr.headRefOid,
    updatedAt: pr.updatedAt,
    ...armedState(pr, queue),
    draft: pr.draft,
    holders: holdersOf([...pr.labels]),
    redChecks: brokenCheckNames(pr.labels.map((name) => ({ name })), checksOnSha(pr.headRefOid)),
  }));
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
    const [sha, date, subject] = line.split("\t");
    const named = /Merge pull request #(\d+)/.exec(subject ?? "");
    return { sha, date: date ?? null, pr: named ? Number(named[1]) : null };
  });
}

function defaultGitLog(limit: number) {
  return execFileSync("git",
    ["log", "--first-parent", "-n", String(limit), "--format=%H%x09%cI%x09%s", "origin/main"],
    { encoding: "utf8", env: sandboxGitEnv() });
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
 * The API budget this table is spending, and what is left, read from the response headers. `gh api rate_limit` reports zero used for these tokens, and core and GraphQL are separate pools, both shared across every session of the same user, so a table reading one pool reports a healthy budget during an outage of the other.
 * The figure that matters is whether the budget falls while this session is idle: a shared window does, and a private one does not.
 * `run` is required, because a defaulted one would make two live `gh` calls each time the table is drawn, spending the pools this line reports.
 * @param given the options
 * @param given.run returns a `gh ... -i` call's raw output, and throws with the response on `error.stdout` when gh exits non-zero, as `execFileSync` does
 */
export function apiBudget({ run }: { run?: RowsRun; } = {}): { core: Pool | null; graphql: Pool | null; } | null {
  if (typeof run !== "function") {
    throw new Error("apiBudget: no run given -- it is required, because a defaulted one is two live gh calls "
      + "(#1405: render() reached them on every run of queue-table.test.ts, 24 calls a run).");
  }
  return rows().apiBudgetOf({ repo: REPO, run });
}

/**
 * The host itself, because a contended machine read as idle owners attributes a machine fault to people. The threshold keys on load and the git count, not on free memory, which macOS keeps small by design; the compressor is reported beside them, since paging is read as a delta.
 * Pages are counted by label and multiplied by the page size `vm_stat` reports, because a positional field reads the four-word compressor label as "by" and prints 0, which reads as good news.
 * The load is `os.loadavg()`, not `sysctl`, because a PATH without `/usr/sbin` made `sysctl` return null on a loaded host, which printed `load ?` as fine. A git count that cannot be read is null, never zero.
 */
export function hostState() {
  const stat = ask(() => execFileSync("vm_stat", [], { encoding: "utf8" }));
  if (stat === null) return null;
  const pageSize = Number((/page size of (\d+)/.exec(stat) ?? [])[1] ?? 16384);
  const mb = (label: string) => {
    const match = new RegExp(`${label}:\\s+(\\d+)`).exec(stat);
    return match ? Math.round((Number(match[1]) * pageSize) / 1048576) : 0;
  };
  const count = (label: string) => {
    const match = new RegExp(`${label}:\\s+(\\d+)`).exec(stat);
    return match ? Number(match[1]) : 0;
  };
  return {
    compressedMb: mb("Pages occupied by compressor"),
    inactiveMb: mb("Pages inactive"),
    freeMb: mb("Pages free"),
    pageouts: count("Pageouts"),
    load: loadavg()[0],
    gitProcesses: gitProcessCount(),
    worktrees: ask(() => execFileSync("git", ["worktree", "list"],
      { encoding: "utf8", env: sandboxGitEnv() }).trim().split("\n").length) ?? 0,
    topConsumers: topConsumers(),
  };
}

/**
 * The five processes actually using the CPU. A contended verdict without its consumer has no remedy: serialising pushes fixes nine sessions running tests, and does nothing for Spotlight indexing worktrees.
 * `ps -r` is used, not `top -l 1`, because a single `top` sample has no interval to measure against and reads `0.0` for every process.
 */
export function topConsumers(): { pid: string; cpu: number; command: string; }[] | null {
  const out = ask(() => execFileSync("ps", ["-Ao", "pid,pcpu,comm", "-r"], { encoding: "utf8" }));
  if (out === null) return null;
  return out.split("\n").slice(1, CONSUMERS_SHOWN + 1).flatMap((line) => {
    const match = /^\s*(\d+)\s+([\d.]+)\s+(.+)$/.exec(line);
    return match ? [{ pid: match[1], cpu: Number(match[2]), command: match[3].split("/").pop() ?? match[3] }] : [];
  });
}

/**
 * Concurrent `git` processes, or null when `pgrep` could not be asked. Its own exit status tells the two apart: it exits 1 for "no process matched" and 2 or more for "I could not look", so a control probe would share that failure and could not tell them apart.
 */
function gitProcessCount(): number | null {
  try {
    return execFileSync("pgrep", ["-x", "git"], { encoding: "utf8" })
      .trim().split("\n").filter(Boolean).length;
  } catch (err) {
    return (err as {status?: number}).status === 1 ? 0 : null;
  }
}

/**
 * Fetches first, or every count is `?`: the local repository can say how far apart two shas are only for objects it holds, and a sha pushed a minute ago is not one of them.
 * @param runGit runs a git command and returns its status and output
 * @returns whether the fetch succeeded; a failed fetch is reported, never silently tolerated
 */
export function fetchRefs(runGit: (args: string[]) => { status: number; stdout: string; }): boolean {
  return runGit(["fetch", "--quiet", "origin", "+refs/heads/*:refs/remotes/origin/*"]).status === 0;
}

/**
 * PURE. Section 4's tally: which check names were non-success on these merged PRs' heads.
 * Counted BY NAME rather than by PR, because one check red on ten PRs and ten checks red on one PR are different faults and must not print the same.
 * A commit's `number` is null when nothing merged it. A direct push to main is still red, and it is exactly what this section exists to surface, so it is carried rather than dropped.
 * @param merged the merged commits on main, each with its PR number and its check runs, or null when they could not be read
 */
export function nonSuccessByName(merged: { number: number | null; sha?: string; checks: { name: string; conclusion: string; }[] | null; }[]): { byName: Map<string, (number | null)[]>; unreadable: (number | null)[]; } {
  const byName = new Map();
  const unreadable = [];
  for (const pr of merged) {
    if (pr.checks === null) { unreadable.push(pr.number); continue; }
    pr.checks.forEach((check) => {
      if (!isRed(check)) return;
      if (!byName.has(check.name)) byName.set(check.name, []);
      byName.get(check.name).push(pr.number);
    });
  }
  return { byName, unreadable };
}

/**
 * Section 4's decider only: merged commits on `main` carry no `hold:` label. Open PRs use `brokenCheckNames`, because a hold turns two jobs red on purpose and this predicate cannot tell that from a breakage.
 * @param check the check run, with its conclusion
 * @param check.conclusion the conclusion the check run reached, or null while it is in flight
 */
export function isRed(check: { conclusion?: string | null; }) {
  return !NOT_RED.includes((check.conclusion ?? "").toUpperCase());
}

/**
 * Every section is printed, empty ones included: a section that vanishes when it has nothing to say is indistinguishable from one that was dropped. Each section has its own renderer, because `render` reached a complexity of 18 against this repository's limit of 15.
 * @param given the table's readings, with the options that default them
 * @param given.trunk main's latest run, or null when it could not be read
 * @param given.prs the open PRs, or null when they could not be listed
 * @param given.merged the merged commits on main, or null when they could not be listed
 * @param given.now the moment the table is drawn
 * @param given.fetched whether the git fetch succeeded
 * @param given.required the required check names on main, or null when they could not be read
 * @param given.host the host's reading, or null when it could not be read
 * @param given.branchCensus the census of remote branches, or null when it could not be read
 * @param given.budget the API budget, or null when it could not be read
 * @param given.spent how many `gh` calls this table made
 */
export function render({ trunk, prs, merged, now, fetched = true, required = null, host = null,
  branchCensus = null, budget = null, spent = 0 }: {
        trunk: any; prs: any[] | null; merged: any[] | null; now: Date; fetched?: boolean;
        required?: string[] | null; host?: ReturnType<typeof hostState> | null;
        branchCensus?: { branches: string[]; remoteCount: number; } | null;
        budget?: ReturnType<typeof apiBudget>; spent?: number;
    }) {
  const sections = [
    { heading: "1. TRUNK", body: renderTrunk(trunk) },
    { heading: "2. OPEN PRs  (behind is COUNTED, never read off mergeStateStatus)", body: renderOpenPRs(prs) },
    {
      heading: `3. STALLED OR ABSORBED  (behind and untouched for ${STALL_MINUTES}+ minutes, OR behind`
        + " and red -- the train carries only green PRs, so a red one can never catch up however hard its"
        + " owner pushes, #600)",
      body: { lines: renderStalled(prs ?? []), incomplete: false },
    },
    {
      heading: [`4. NON-SUCCESS CHECKS ON THE LAST ${MERGED_HEADS_EXAMINED} COMMITS ON MAIN, BY NAME`,
        "   (the view the chairman reads. A check red here blocks nothing and is therefore the red people",
        "    stop reading -- which is exactly how one sat on seven merged PRs for ninety minutes.)"].join("\n"),
      body: renderMergedChecks(merged, required),
    },
    {
      heading: "5. THIS HOST  (it was the bottleneck on 2026-09-09 and nothing said so)",
      body: withBudget(renderHost(host), budget, spent),
    },
    {
      heading: "6. BRANCH PREFIXES  (#790 -- a REAL branch can exist with no owner prefix at all, and only "
        + "naming it, never assuming one, tells it apart from a normal role branch. `origin/HEAD`, a "
        + "symbolic ref rather than a branch, is excluded by `%(symref)`, not by name -- its short form "
        + "collapses to the bare string `origin`, which would otherwise read exactly like the anomaly "
        + "this section exists to catch)",
      body: renderBranchPrefixes(branchCensus),
    },
  ];
  const header = [`QUEUE TABLE  ${now.toISOString()}`];
  if (!fetched) header.push("   ! git fetch FAILED -- every 'behind' below is unknown, not zero");
  const text = [...header, "",
    ...sections.flatMap((s) => [s.heading, ...s.body.lines, ""])].join("\n").trimEnd();
  const incomplete = !fetched || sections.some((s) => s.body.incomplete);
  return { text, code: incomplete ? EXIT.INCOMPLETE : EXIT.EXAMINED };
}

/**
 * A failed branch census is a line, never an incomplete table: a branch has no owner to page over a red result, so it is never worth failing the exit code.
 * @param census the census of remote branches, or null when it could not be read
 * @returns the section's lines, and whether it is incomplete
 */
export function renderBranchPrefixes(census: { branches: string[]; remoteCount: number; } | null): { lines: string[]; incomplete: boolean; } {
  if (!census) return { lines: ["   ? could not census remote branches"], incomplete: false };
  const { total, noPrefix } = branchPrefixCensus(census.branches);
  if (noPrefix.length === 0) {
    return {
      lines: [`   OK  ${total} of ${census.remoteCount} remote branch(es) checked (symbolic refs `
        + "excluded), every one but `main` carries an owner prefix"],
      incomplete: false,
    };
  }
  return {
    lines: noPrefix.map((name) => `   NO PREFIX  ${name} -- not attributable to any session by name`),
    incomplete: false,
  };
}

/**
 * PURE. Which of these branch names carry NO owner prefix at all. It asks presence or absence, never which prefix is the right one. `main` is the one name allowed without a prefix, since it is the trunk and not an unattributed stray.
 * @param branchNames the remote's branch names, short form
 */
export function branchPrefixCensus(branchNames: string[]): { total: number; noPrefix: string[]; } {
  const noPrefix = branchNames.filter((name) => name !== "main" && !name.includes("/"));
  return { total: branchNames.length, noPrefix };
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
 * A held PR is unarmed by decision, so HELD outranks UNARMED. Held-and-armed keeps its own word, since the label says stop and auto-merge says go, the pair the hold exists to prevent.
 * @param prs the open PRs, or null when they could not be listed
 * @returns the section's lines, and whether it is incomplete
 */
export function renderOpenPRs(prs: any[] | null): { lines: string[]; incomplete: boolean; } {
  if (!prs) return { lines: ["   ? could not list open PRs"], incomplete: true };
  if (prs.length === 0) return { lines: ["   none open"], incomplete: false };
  const lines = prs.map((row) => {
    const behind = row.behind === null ? "?" : String(row.behind);
    const red = row.red === null ? " red:?" : row.red.length ? ` red: ${row.red.join(" ")}` : "";
    const arm = row.holders.length
      ? (row.armed ? `HELD+ARMED(${row.holders.join(",")})` : `HELD(${row.holders.join(",")})`)
      : armedWord(row);
    return `   #${row.number}  ${row.owner.padEnd(11)} behind=${behind.padEnd(3)} ${arm}${red}`;
  });
  return { lines, incomplete: prs.some((r) => r.behind === null || r.red === null || r.armed === null) };
}

/**
 * The word for a pull request nobody has held. QUEUED is named rather than folded into `armed`, since auto-merge waiting for its checks and a queued pull request already merging are different facts. `armed?` is never `UNARMED`: when the queue was unreadable and REST shows no auto-merge, that is silence rather than an answer.
 * @param row the open PR's row
 * @param row.armed whether auto-merge is armed, or null when that could not be read
 * @param row.queue the PR's merge-queue reading, if any
 */
function armedWord(row: { armed: boolean | null; queue?: { position?: number; } | null; }) {
  if (row.armed === null) return "armed? ";
  if (!row.armed) return "UNARMED";
  return row.queue ? `QUEUED(${row.queue.position ?? "?"})` : "armed  ";
}

/**
 * @param prs the open PRs
 * @returns the section's lines
 */
export function renderStalled(prs: any[]): string[] {
  const lines = [
    ...prs.filter((r) => r.absorbed).map((r) =>
      `   #${r.number}  ${r.owner}  behind=${r.behind}  ABSORBED (behind AND red -- the train will not `
      + `carry it, #600). red: ${r.red.join(" ")}`),
    ...prs.filter((r) => r.stalled && !r.absorbed).map((r) =>
      `   #${r.number}  ${r.owner}  behind=${r.behind}  idle ${r.idleMinutes}m`),
  ];
  return lines.length ? lines : ["   none"];
}

/**
 * An empty list is a quiet repository and needs no window, but merged PRs whose times could not be read are a failed lookup, and only that may make the table incomplete. Collapsing them would report a quiet hour as a broken one.
 * @param merged the merged commits on main, or null when they could not be listed
 * @param required the required check names on main, or null when they could not be read
 * @returns the section's lines, and whether it is incomplete
 */
export function renderMergedChecks(merged: any[] | null, required: string[] | null): { lines: string[]; incomplete: boolean; } {
  if (!merged) return { lines: ["   ? could not list merged PRs"], incomplete: true };
  const since = windowOf(merged);
  const timesMissing = merged.length > 0 && since === null;
  const header = merged.length === 0
    ? "   (no merged PRs in range)"
    : `   since ${since ?? "(merge times unreadable)"}`;
  const { byName, unreadable } = nonSuccessByName(merged);
  const blocking = (name: string) => (required === null
    ? "  (required? unknown)"
    : required.includes(name) ? "  ** REQUIRED -- this one blocks **" : "  (non-blocking)");
  const lines = [header, ...(byName.size === 0 ? ["   none"] : [...byName.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .map(([name, prsWith]) => `   ${name.padEnd(18)} ${prsWith.length} of ${merged.length}  `
      + `(#${prsWith.slice(0, 6).join(", #")}${prsWith.length > 6 ? ", ..." : ""})${blocking(name)}`))];
  if (unreadable.length > 0) lines.push(`   ? checks unreadable on #${unreadable.join(", #")}`);
  return { lines, incomplete: unreadable.length > 0 || timesMissing || required === null };
}

/**
 * The window these merged PRs span: the oldest merge time among them.
 * @param merged the merged PRs, each with its merge time
 */
export function windowOf(merged: { mergedAt?: string | null; }[]) {
  const stamps = merged.map((pr) => pr.mergedAt).filter((t: any) => typeof t === "string");
  return stamps.length === 0 ? null : stamps.sort()[0];
}

/**
 * @param host the host's reading from `hostState`, or null when it could not be read
 * @param previousPageouts a prior table's reading, so paging reads as a DELTA
 */
export function renderHost(host: HostState | null, previousPageouts: number | null = null): { lines: string[]; incomplete: boolean; } {
  if (!host) return { lines: ["   ? could not read the host"], incomplete: true };
  const delta = previousPageouts === null
    ? "(no baseline yet)"
    : `+${host.pageouts - previousPageouts} since the last table`;
  const lines = [
    `   compressed ${host.compressedMb} MB   inactive ${host.inactiveMb} MB   free ${host.freeMb} MB`,
    `   pageouts ${delta}   load ${host.load === null ? "?" : host.load.toFixed(2)}   `
      + `git ${host.gitProcesses ?? "?"}   `
      + `worktrees ${host.worktrees}`,
  ];
  const consumers = host.topConsumers ?? null;
  if (consumers === null) {
    lines.push("   ? could not read the CPU consumers -- contention below is a verdict without a cause");
  } else if (consumers.length > 0) {
    lines.push("   using the CPU: "
      + consumers.map((c) => `${c.command} ${c.cpu.toFixed(0)}%`).join("   "));
  }
  const { contended, unknown } = hostContention(host);
  if (unknown.length > 0) {
    lines.push(`   ^ COULD NOT READ: ${unknown.join(", ")} -- not a reading of zero, and not a`,
      "     verdict that the host is fine. Every threshold below is answered on what was read.");
  }
  if (contended) {
    lines.push("   ^ THE HOST IS CONTENDED. A carry is a merge plus a pre-push gate running lint and",
      "     typecheck; at this load those are minutes rather than seconds. A PR that is not carried",
      "     right now is a busy machine, NOT an idle owner -- do not name people for it.");
    lines.push(...reliefFor(consumers));
  }
  return { lines, incomplete: false };
}

/**
 * Whether the host is contended, and which readings are missing. A missing reading is not zero: a metric that fails into the reassuring answer "the host is fine" is worse than no metric, because it is believed.
 * @param host the host's readings
 * @param host.load the one-minute load average, or null when it could not be read
 * @param host.gitProcesses the number of running git processes, or null when it could not be counted
 */
export function hostContention(host: { load: number | null; gitProcesses: number | null; }): { contended: boolean; unknown: string[]; } {
  const unknown = [];
  if (host.load === null || Number.isNaN(host.load)) unknown.push("load");
  if (host.gitProcesses === null) unknown.push("git process count");
  const contended = (host.load !== null && !Number.isNaN(host.load) && host.load > LOAD_CEILING)
    || (host.gitProcesses !== null && host.gitProcesses > GIT_PROCESS_CEILING);
  return { contended, unknown };
}

/**
 * What to do, derived from who is using the CPU, because the remedies are disjoint and picking the wrong one costs the whole cycle. Advice that names the wrong cause is worse than none, because sessions act on it and the load does not move.
 * @param consumers the processes using the CPU, most first, or null when they could not be read
 */
export function reliefFor(consumers: { command: string; cpu: number; }[] | null): string[] {
  if (consumers === null) return ["     No CPU reading, so no cause -- do not guess at a remedy."];
  const ours = consumers.filter((c) => OURS.test(c.command));
  const person = consumers.filter((c) => A_PERSON_IS_USING_THIS_MACHINE.test(c.command));
  const spotlight = consumers.filter((c) => c.command.startsWith("mds"));
  const lines = [];
  if (person.length > 0) {
    lines.push(`     THROTTLED -- SOMEBODY IS USING THIS MACHINE (${person.map((c) => c.command).join(", ")}).`,
      "     Our load is competing with their session, not just with itself: carries serialise,",
      "     one push at a time across all sessions, no parallel suites from any session, sweeps",
      "     paused -- until this line is gone. The word is here so a reader can SEE the state.");
  }
  if (spotlight.length > 0) {
    lines.push("     Spotlight is indexing the worktrees. Prune every one whose PR has merged. The",
      "     `.metadata_never_index` marker does NOT help -- measured, no effect; it is honoured at a",
      "     volume root only, and per-directory exclusion is the Privacy list, a machine-owner action.");
  }
  if (ours.length > 0) {
    lines.push(`     Ours, and stoppable now: ${ours.map((c) => `${c.command} ${c.cpu.toFixed(0)}%`)
      .join(", ")}. A full local suite belongs in CI -- the pre-push gate is enough.`);
  } else {
    lines.push("     NONE of the top five is ours. Serialising our own work will not move this load;",
      "     the cost is being paid by something we do not control, so wait rather than throttle harder.");
  }
  return lines;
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

/**
 * How the budget line reads. A remaining count with no window is not a measurement, so the reset is always beside it.
 * Every number carries its word, and a bare fraction is banned: `4961/5000` reads as a budget spent when it is remaining.
 * Exhaustion is its own line, because graphql at 0 takes out most of this table while core still reads healthy.
 * The pool reader lives in `api-pool.ts`, so `work-gate.ts` can share it without importing this file.
 * @param budget the API budget with its `core` and `graphql` pools, or null when it could not be read
 * @param spent how many `gh` calls this table itself made
 * @returns the budget's lines, joined with newlines
 */
export function renderBudget(budget: { core: Pool | null; graphql: Pool | null; } | null, spent: number): string {
  if (budget === null) return `   api budget: could not read either pool (this table spent ${spent} call(s))`;
  const line = (name: string, pool: Pool | null) => pool === null
    ? `${name} UNREADABLE`
    : `${name} ${pool.used} used, ${pool.remaining} remaining of ${pool.limit}`
      + (pool.resetInMinutes === null ? "" : ` (resets in ${pool.resetInMinutes}m)`);
  const lines = [`   api budget: ${line("core", budget.core)}   ${line("graphql", budget.graphql)}`
    + `   this table spent ${spent}`];
  const pools: [string, Pool | null][] = [["core", budget.core], ["graphql", budget.graphql]];
  for (const [name, pool] of pools) {
    if (pool === null) continue;
    if (pool.remaining === 0) {
      lines.push(`   ^ ${name.toUpperCase()} IS EXHAUSTED. `
        + (name === "graphql" ? "`gh pr list`/`gh issue list`/`gh pr view` all fail until it resets."
          : "`gh api` calls all fail until it resets.")
        + " The pool is SHARED across every session on this account.");
    } else if (pool.remaining < pool.limit / 10) {
      lines.push(`   ^ ${name} under 10% -- read state once per action, and let git answer what git can.`);
    }
  }
  return lines.join("\n");
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();

/** Re-exported so `queue-table.test.ts` keeps its import; the definition lives in one place (#634). */
export { newestPerName };
