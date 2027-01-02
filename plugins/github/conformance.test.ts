/** `row-mode.ts` is imported for what it does: it registers what core owns of row mode, which the contract checks ask for. */
import "../../src/plugins/row-mode.ts";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PassThrough } from "node:stream";
import { test } from "node:test";

import { runCodeHostConformance } from "../../src/plugins/conformance/code-host.ts";
import { ContractError } from "../../src/plugins/conformance/suite.ts";
import type { WrapperInputs } from "../../src/plugins/contracts/code-host.ts";
import { fakePluginDependencies } from "../../src/plugins/fakes/dependencies.ts";
import { corePolicy } from "../../src/plugins/handed-to-plugins/policy.ts";
import type { PluginDependencies } from "../../src/plugins/manifest.ts";
import type { ListenSpawn } from "./calls/event-listen.types.ts";
import { createCodeHost } from "./code-host/code-host.ts";
import type { ClaimStatus, GhAnswer } from "./conformance.types.ts";
import { PULL_MERGE_FIELDS } from "./pulls/pull-merge.ts";

export const REPOSITORY = "owner/repo";
export const PULL = `https://github.com/${REPOSITORY}/pull/7`;
export const MISSING = `https://github.com/${REPOSITORY}/pull/999`;
export const MERGED = `https://github.com/${REPOSITORY}/pull/8`;
const HEAD = "a".repeat(40);
/** The head a claim is written on, the failing check's address, and its log's text. */
export const CLAIM_HEAD = "c".repeat(40);
export const CHECK_URL = `https://github.com/${REPOSITORY}/actions/runs/31/job/32`;
export const CHECK_LOG = "Error: the build failed";
/** A pull request in a stack, with the arm bot's refusal of its stack merge on it at `STACK_REFUSAL_HEAD`, and a repository the arm bot's workflow cannot be dispatched in. */
export const STACKED = `https://github.com/${REPOSITORY}/pull/9`;
export const STACK_REFUSAL_HEAD = "d".repeat(40);
export const STACK_REFUSAL_REASON = "a member below has changes requested";
export const NO_ARM_BOT = { repo: "owner/no-arm-bot", number: 1 };
/** A merged pull request whose body names a ticket's key (contract 1.18). */
export const NAMED_KEY = "A11-240";
export const NAMED = `https://github.com/${REPOSITORY}/pull/10`;
/** A pull request the dependency bot opened, and one a person opened in the same repository with a bot-like title (contract 1.19). */
export const DEPENDENCY_PULLS = { bot: `https://github.com/${REPOSITORY}/pull/11`, foreign: `https://github.com/${REPOSITORY}/pull/12` };
/** A pull request closed without merging that still holds two commits, with its head and its base (contract 1.20). */
export const CLOSED = `https://github.com/${REPOSITORY}/pull/13`;
export const CLOSED_HEAD = "9".repeat(40);
export const CLOSED_COMMITS = [{ sha: "8".repeat(40), subject: "feat: check-report refuses unknown options" }, { sha: CLOSED_HEAD, subject: "test: a browser.newContext() suite" }];
/** The merge group a removal of pull request 7 was from, the `merge_group` run on its commit, and the job of it that failed (contract 1.21). */
export const QUEUE_GROUP = "e".repeat(40);
export const QUEUE_RUN_ID = 55;
export const QUEUE_JOB = "middleware";
/** A workflow run GitHub holds, halfway through (contract 1.17). */
export const CI_RUN_ID = 77;
/** A branch GitHub holds two workflow runs on, the newer still going, with a macOS job in the older (contract 1.22). */
export const CI_BRANCH = "admin/a11-261-x";

const REFUSED = { status: 1, stdout: "", stderr: "gh: Could not resolve to a PullRequest (HTTP 404)\n" };

/** A successful `gh` answer that prints `stdout`. */
const ok = (stdout: string): GhAnswer => ({ status: 0, stdout, stderr: "" });

/**
 * An open pull request as the snapshot's query answers it: GraphQL's shape, with the fields the plugin reads.
 *
 * @param number the pull request's number
 * @param over the fields that differ from the defaults of an open pull request
 */
const openPull = (number: number, over: Record<string, unknown> = {}) => ({
  number, state: "OPEN", url: `https://github.com/${REPOSITORY}/pull/${number}`, title: "feat: x", body: "", isDraft: false, isCrossRepository: false, headRefName: "admin/x", headRefOid: HEAD, baseRefName: "main",
  author: { login: "worker-bot", __typename: "User" }, reviewDecision: null, mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", mergeQueueEntry: null, autoMergeRequest: null,
  files: { nodes: [{ path: "src/a.ts" }], pageInfo: { hasNextPage: false, endCursor: null } },
  reviews: { nodes: [] }, comments: { nodes: [] }, reviewThreads: { nodes: [] }, commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false }, nodes: [] } } } }] }, ...over,
});

/** The open pull requests of `owner/repo`: pull request 7, the dependency bot's (contract 1.19), and a person's with a bot-like title beside it, as a plain list has them: the suite holds the plugin to the author check of its own. */
const OPEN_PULLS = [
  openPull(7),
  openPull(11, { title: "deps: bump @x/y from 1.4.0 to 2.0.0", headRefName: "dependabot/npm_and_yarn/x/y-2.0.0", body: "Release notes", author: { login: "dependabot", __typename: "Bot" } }),
  openPull(12, { title: "deps: bump @x/y from 1.4.0 to 2.0.0", headRefName: "someone/bump", author: { login: "someone", __typename: "User" } }),
];

/** The pull requests that are not open, which the snapshot's list leaves out and a read by number gives: the merged one (contract 1.4) and the one closed with work still on it (contract 1.20). */
const CLOSED_PULLS = [
  openPull(8, { state: "MERGED", title: "feat: replay", body: "What it found" }),
  openPull(13, { state: "CLOSED", headRefName: "admin/a11-229-x", headRefOid: CLOSED_HEAD }),
];

/** What the wrapper is asked about: a host whose tool is installed outside any temporary directory, with the workers' role an App. */
export const WRAPPER_INPUTS: WrapperInputs = {
  place: { binDir: "/opt/host/bin", tool: "/opt/agent-org", checkout: "/opt/project", stateEntry: (name) => `/opt/state/${name}` }, accounts: { workers: "/opt/workers", leads: "/opt/leads" },
  identity: { scheduler: { mode: "user-accounts" }, workers: { mode: "github-apps", appId: "1", keyPath: "/opt/workers.pem" }, managers: { mode: "user-accounts" }, reviewer: { mode: "user-accounts" } },
};

/** Whether `arguments_`, a `gh` call's arguments, put on or take off the board's hold label or the reason label the suite asks for beside it. */
const isHold = (arguments_: readonly string[]) => arguments_.some((argument) => /hold(?::|%3A)board|waits(?: |%20)for(?: |%20)review/.test(argument));

/** A `gh event listen` that prints nothing and never ends, so the suite starts no process. */
const silentSpawn: ListenSpawn = () => ({ stdout: new PassThrough(), stderr: new PassThrough(), once: () => undefined, kill: () => undefined });

/**
 * Plugin deps whose `gh` is the emulator, run either way.
 *
 * @param exec the emulator that answers each `gh` call
 * @param over the plugin deps that replace the defaults
 */
const emulating = (exec: ReturnType<typeof github>, over: Partial<PluginDependencies> = {}) => fakePluginDependencies({ ...over, exec, execAsync: (file, arguments_) => Promise.resolve(exec(file, arguments_)) });

/**
 * What `gh pr view <number> --json state,mergedAt,mergeCommit,closedAt` answers (contract 4.12): pull request 7 is open, pull request 8 merged, and any other is refused.
 * @param number the pull request's number, as the argument names it
 */
const pullMergeAnswer = (number: string) => {
  if (number !== "7" && number !== "8") return REFUSED;
  const ended = { MERGED: { mergedAt: "2026-12-17T11:42:00Z", mergeCommit: { oid: "d".repeat(40) }, closedAt: "2026-12-17T11:42:00Z" }, OPEN: { mergedAt: null, mergeCommit: null, closedAt: null } };
  const state = number === "7" ? "OPEN" : "MERGED";
  return { status: 0, stdout: JSON.stringify({ state, ...ended[state] }), stderr: "" };
};

/**
 * The gh calls the plugin makes, answered from pull request 7: its feedback, its fields, its state and the list it is in.
 * Every other call is refused, as GitHub does a pull request the account cannot see.
 *
 * @param calls the list each call is recorded in, when the caller keeps one
 */
function github(calls: string[][] = []) {
  const statuses: ClaimStatus[] = [];
  const labels: string[] = [];
  const drafts = new Set<string>();
  return (file: string, arguments_: readonly string[]) => {
    calls.push([file, ...arguments_]);
    if (file !== "gh") return { status: null, stdout: "", stderr: `${file} cannot start` };
    const text = arguments_.join(" ");
    if (text === "api user --jq .login") return ok("worker-bot\n");
    const stack = stackCalls(arguments_);
    if (stack !== null) return stack;
    if (text === `api -i repos/${REPOSITORY}/releases?per_page=10`) return ok("HTTP/2.0 200 OK\r\n\r\n[]");
    const standing = workflowCalls(arguments_);
    if (standing !== null) return standing;
    const branch = branchCalls(arguments_);
    if (branch !== null) return branch;
    const runView = runViewCalls(arguments_);
    if (runView !== null) return runView;
    const queued = queueCalls(arguments_, labels);
    if (queued !== null) return queued;
    const drafting = draftCalls(arguments_, drafts);
    if (drafting !== null) return drafting;
    const query = queryCalls(arguments_);
    if (query !== null) return query;
    const pullRead = pullReadCalls(arguments_);
    if (pullRead !== null) return pullRead;
    const compare = compareCalls(arguments_);
    if (compare !== null) return compare;
    const repositoryRead = repositoryReadCalls(arguments_);
    if (repositoryRead !== null) return repositoryRead;
    const check = checkCalls(arguments_, statuses);
    if (check !== null) return check;
    return REFUSED;
  };
}

/**
 * The stack merge's reads (contract 1.16), or null for any other: pull request 7 is in no stack and pull request 9 is in one, with the arm bot's refusal on it.
 * @param arguments_ the gh call's arguments
 */
function stackCalls(arguments_: readonly string[]): GhAnswer | null {
  if (arguments_[0] === "api" && arguments_.includes(`repos/${REPOSITORY}/pulls/7`)) return ok(JSON.stringify({ stack: null, merged: false, base: { ref: "main", repo: { default_branch: "main" } }, head: { sha: HEAD } }));
  if (arguments_[0] === "api" && arguments_.includes(`repos/${REPOSITORY}/pulls/9`)) return ok(JSON.stringify({ stack: { number: 12 }, merged: false, base: { ref: "main", repo: { default_branch: "main" } }, head: { sha: STACK_REFUSAL_HEAD } }));
  if (arguments_[0] === "api" && arguments_[1] === "graphql" && arguments_.includes("n=9")) return ok(JSON.stringify({ merged: false, autoMergeRequest: null, mergeQueueEntry: null }));
  if (arguments_[0] === "api" && arguments_.includes(`repos/${REPOSITORY}/issues/9/comments`)) return ok(`${JSON.stringify(`<!-- agent-org:stack-merge head=${STACK_REFUSAL_HEAD} -->\nGitHub refused the stack merge of #9: ${STACK_REFUSAL_REASON}`)}\n`);
  return null;
}

/**
 * The answer to `gh run view` (contract 1.17), or null for any other: the CI run GitHub holds halfway through, and a refusal for any other run.
 * @param arguments_ the gh call's arguments
 */
function runViewCalls(arguments_: readonly string[]): GhAnswer | null {
  if (arguments_[0] === "run" && arguments_[1] === "view") return arguments_[2] === String(CI_RUN_ID) ? ok(JSON.stringify({ status: "in_progress", conclusion: "", url: `https://github.com/${REPOSITORY}/actions/runs/${CI_RUN_ID}`, name: "ci", jobs: [{ status: "completed" }, { status: "in_progress" }] })) : REFUSED;
  return null;
}

/**
 * The change of pull request 7's draft state and its read back (contract 5.17), or null for any other call.
 * @param arguments_ the gh call's arguments
 * @param drafts holds the number while it is a draft
 */
function draftCalls(arguments_: readonly string[], drafts: Set<string>): GhAnswer | null {
  if (arguments_[0] !== "pr" || arguments_[2] !== "7") return null;
  if (arguments_.at(-1) === "isDraft") return ok(JSON.stringify({ isDraft: drafts.has("7") }));
  if (arguments_[1] !== "ready") return null;
  if (arguments_.includes("--undo")) drafts.add("7");
  else drafts.delete("7");
  return ok("");
}

/**
 * The gh calls of the suite's queries, or null for any other: the search of pull requests, the workflow dispatch, and the snapshot's query.
 * @param arguments_ the gh call's arguments
 */
function queryCalls(arguments_: readonly string[]): GhAnswer | null {
  if (arguments_[0] === "search" && arguments_[1] === "prs") return searchAnswer(arguments_);
  if (arguments_[0] === "workflow" && arguments_[1] === "run") return arguments_.includes(REPOSITORY) ? ok("") : REFUSED;
  if (arguments_[0] === "api" && arguments_[1] === "graphql") return snapshotAnswer(arguments_);
  return null;
}

/**
 * The reads of a pull request's own record, or null for any other: the merge fields' view, the closed pull request's (contract 1.20), and the open one's work (contract 4.4).
 * @param arguments_ the gh call's arguments
 */
function pullReadCalls(arguments_: readonly string[]): GhAnswer | null {
  if (arguments_[0] === "pr" && arguments_[1] === "view" && arguments_.includes(PULL_MERGE_FIELDS)) return pullMergeAnswer(arguments_[2]);
  if (arguments_[0] === "pr" && arguments_[1] === "view" && arguments_[2] === CLOSED) return ok(JSON.stringify({ number: 13, state: "CLOSED", baseRefName: "main", headRefName: "admin/a11-229-x", headRefOid: CLOSED_HEAD }));
  if (arguments_[0] === "pr" && arguments_[1] === "view" && arguments_[2] === PULL) return ok(JSON.stringify({ number: 7, state: "OPEN", baseRefName: "main", headRefName: "admin/x", headRefOid: HEAD }));
  return null;
}

/**
 * The reads that compare a pull request's base with a head commit, one line per commit and file as the plugin's jq prints them, or null for any other (contracts 1.20 and 4.4).
 * @param arguments_ the gh call's arguments
 */
function compareCalls(arguments_: readonly string[]): GhAnswer | null {
  if (arguments_[0] === "api" && arguments_.includes(`repos/${REPOSITORY}/compare/main...${HEAD}?per_page=100`)) return ok(["T 1", `C ${JSON.stringify({ sha: HEAD, subject: "feat: x" })}`, `F ${JSON.stringify("src/a.ts")}`, ""].join("\n"));
  if (arguments_[0] === "api" && arguments_.includes(`repos/${REPOSITORY}/compare/main...${CLOSED_HEAD}?per_page=100`)) {
    return ok([`T ${CLOSED_COMMITS.length}`, ...CLOSED_COMMITS.map((commit) => `C ${JSON.stringify(commit)}`), `F ${JSON.stringify("src/check-report.ts")}`, ""].join("\n"));
  }
  return null;
}

/**
 * The reads of the repository's own files and list, or null for any other: the README's text and the tree's entries, the merged pull request's diff (contract 1.4, the REST read asked for a diff), and the open pull requests' list.
 * @param arguments_ the gh call's arguments
 */
function repositoryReadCalls(arguments_: readonly string[]): GhAnswer | null {
  const text = arguments_.join(" ");
  if (text === `api -H Accept: application/vnd.github.object repos/${REPOSITORY}/contents/README.md`) return ok(JSON.stringify({ type: "file", name: "README.md", path: "README.md", sha: "1".repeat(40), size: 6, encoding: "base64", content: Buffer.from("# repo").toString("base64") }));
  if (text === `api -H Accept: application/vnd.github.object repos/${REPOSITORY}/contents`) return ok(JSON.stringify([{ type: "file", name: "README.md", path: "README.md", size: 6, sha: "1".repeat(40) }, { type: "dir", name: "src", path: "src", size: 0, sha: "2".repeat(40) }]));
  if (arguments_[0] === "api" && arguments_.includes(`repos/${REPOSITORY}/pulls/8`)) return ok("diff --git a/docs/spike.md b/docs/spike.md\n--- a/docs/spike.md\n+++ b/docs/spike.md\n@@ -1 +1,3 @@\n+### Scripted replay\n+Cookie dialogs drop pages.\n");
  if (arguments_[0] === "pr" && arguments_[1] === "list") return ok(JSON.stringify([{ number: 7, body: "" }]));
  return null;
}

/**
 * The reads and the one write of the checks on the claim head, or null for any other: the job's log, the statuses' list, and the POST that adds one.
 * @param arguments_ the gh call's arguments
 * @param statuses the statuses on the claim head, as GitHub keeps them
 */
function checkCalls(arguments_: readonly string[], statuses: ClaimStatus[]): GhAnswer | null {
  const text = arguments_.join(" ");
  if (text === `api repos/${REPOSITORY}/actions/jobs/32/logs --allow-escape-sequences`) return ok(`2026-10-22T10:00:00Z ${CHECK_LOG}\n`);
  if (arguments_[0] === "api" && arguments_.includes(`repos/${REPOSITORY}/commits/${CLAIM_HEAD}/statuses?per_page=100`)) {
    return ok(statuses.map((status) => [status.id, status.created_at, status.description].join("\t")).join("\n") + (statuses.length > 0 ? "\n" : ""));
  }
  if (arguments_[0] === "api" && arguments_.includes("POST") && arguments_.includes(`repos/${REPOSITORY}/statuses/${CLAIM_HEAD}`)) {
    recordStatus(arguments_, statuses);
    return ok("");
  }
  return null;
}

/**
 * The answer to a search of pull requests asked with `arguments_`: the merged one the named ticket is in, for the repository, else a refusal.
 *
 * @param arguments_ the arguments of the search call
 */
function searchAnswer(arguments_: readonly string[]): GhAnswer {
  const repositories = arguments_.flatMap((argument, at) => (arguments_[at - 1] === "--repo" ? [argument] : []));
  if (repositories.some((repository) => repository !== REPOSITORY)) return REFUSED;
  return { status: 0, stdout: JSON.stringify([{ url: NAMED, repository: { name: "repo", nameWithOwner: REPOSITORY }, state: "merged", title: "feat: step one", body: `Refs ${NAMED_KEY}` }]), stderr: "" };
}

/**
 * The answer to the snapshot's query asked with `arguments_`: every open pull request of the repository in one answer; or the same selection for the one pull request by number, which is how a merged or closed one is read.
 *
 * @param arguments_ the arguments of the GraphQL call
 */
function snapshotAnswer(arguments_: readonly string[]): GhAnswer {
  if (!arguments_.includes(`owner=owner`) || !arguments_.includes(`repo=repo`)) return REFUSED;
  const query = arguments_.find((argument) => argument.startsWith("query=")) ?? "";
  const number = Number(arguments_.find((argument) => argument.startsWith("number="))?.slice("number=".length));
  const repository = query.includes("pullRequests(states: OPEN")
    ? { isPrivate: false, bot: null, pullRequests: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: OPEN_PULLS } }
    : { isPrivate: false, bot: null, pullRequest: [...OPEN_PULLS, ...CLOSED_PULLS].find((pull) => pull.number === number) ?? null };
  return { status: 0, stdout: JSON.stringify({ data: { repository } }), stderr: "" };
}

/**
 * Adds the status the POST asked with `arguments_` makes to `statuses`, numbered after the ones there.
 *
 * @param arguments_ the arguments of the POST, with its `context` and `description` fields
 * @param statuses the statuses on the claim head, which the new one is added to
 */
function recordStatus(arguments_: readonly string[], statuses: ClaimStatus[]): void {
  const field = (name: string) => arguments_.find((argument) => argument.startsWith(`${name}=`))?.slice(name.length + 1) ?? "";
  statuses.push({ id: statuses.length + 1, context: field("context"), created_at: "2026-10-22T10:00:00Z", description: field("description") });
}

/**
 * The gh calls of the merge queue's failure read and the hold (contract 1.21), or null for any other: the `merge_group` run on the group's commit, its jobs, and the labels of pull request 7, which `labels` keeps.
 *
 * @param arguments_ the gh call's arguments
 * @param labels the labels on pull request 7, as GitHub keeps them
 */
function queueCalls(arguments_: readonly string[], labels: string[]): GhAnswer | null {
  const runs = queueRunCalls(arguments_);
  if (runs !== null) return runs;
  return holdLabelCalls(arguments_, labels);
}

/**
 * The gh calls of the merge queue's failing run read (contract 1.21), or null for any other: the `merge_group` runs on the group's commit, and the jobs of the queue's run.
 * @param arguments_ the gh call's arguments
 */
function queueRunCalls(arguments_: readonly string[]): GhAnswer | null {
  if (arguments_[0] === "api" && arguments_.includes(`repos/${REPOSITORY}/actions/runs?event=merge_group&head_sha=${QUEUE_GROUP}&per_page=100`)) {
    return ok(JSON.stringify({ workflow_runs: [{ id: QUEUE_RUN_ID, html_url: `https://github.com/${REPOSITORY}/actions/runs/${QUEUE_RUN_ID}`, conclusion: "failure" }] }));
  }
  if (arguments_[0] === "api" && arguments_.some((argument) => argument.startsWith(`repos/${REPOSITORY}/actions/runs?event=merge_group`))) return ok(JSON.stringify({ workflow_runs: [] }));
  if (arguments_[0] === "api" && arguments_.includes(`repos/${REPOSITORY}/actions/runs/${QUEUE_RUN_ID}/jobs?filter=latest&per_page=100`)) {
    return ok(JSON.stringify({ jobs: [
      { id: 56, name: QUEUE_JOB, conclusion: "failure", steps: [{ name: "Set up job", number: 1, conclusion: "success" }, { name: "The Dependabot config is what the toolchain generates", number: 2, conclusion: "failure" }] },
      { id: 57, name: "lint", conclusion: "success", steps: [] },
    ] }));
  }
  return null;
}

/**
 * The gh calls of the hold's labels on pull request 7 (contract 1.21), or null for any other: the label's making, its list, which `labels` keeps, the POST that puts the hold on, and the DELETE that takes it off.
 * @param arguments_ the gh call's arguments
 * @param labels the labels on pull request 7, as GitHub keeps them
 */
function holdLabelCalls(arguments_: readonly string[], labels: string[]): GhAnswer | null {
  if (arguments_[0] === "label" && arguments_[1] === "create") return arguments_.includes(REPOSITORY) ? ok("") : { status: 1, stdout: "", stderr: "gh: Not Found (HTTP 404)\n" };
  if (isArmStateRead(arguments_)) return ok(JSON.stringify({ id: "PR_7", autoMergeRequest: null, mergeQueueEntry: null }));
  const labelPath = `repos/${REPOSITORY}/issues/7/labels`;
  if (arguments_[0] === "api" && arguments_.includes(`${labelPath}?per_page=100`)) return ok(JSON.stringify(labels.map((name) => ({ name }))));
  if (arguments_[0] === "api" && arguments_.includes("POST") && arguments_.includes(labelPath)) {
    labels.push(...arguments_.filter((argument) => argument.startsWith("labels[]=")).map((argument) => argument.slice("labels[]=".length)));
    return ok("[]");
  }
  const lifted = arguments_.find((argument) => argument.startsWith(`${labelPath}/`));
  if (lifted !== undefined && arguments_[0] === "api" && arguments_.includes("DELETE")) return liftAnswer(labels, lifted, labelPath);
  return null;
}

/**
 * Whether `arguments_` are the hold's read of whether pull request 7 is armed or queued.
 *
 * @param arguments_ the gh call's arguments
 */
const isArmStateRead = (arguments_: readonly string[]): boolean => arguments_.includes("n=7") && arguments_.some((argument) => argument.includes("{id autoMergeRequest"));

/**
 * The answer to the DELETE of the label at `lifted`, a path under `labelPath`: the label is taken out of `labels`, or the answer is that it does not exist.
 *
 * @param labels the labels on pull request 7, as GitHub keeps them
 * @param lifted the path of the label the DELETE names
 * @param labelPath the path of the labels of pull request 7
 */
function liftAnswer(labels: string[], lifted: string, labelPath: string): GhAnswer {
  const at = labels.indexOf(decodeURIComponent(lifted.slice(labelPath.length + 1)));
  if (at === -1) return { status: 1, stdout: "", stderr: "gh: Label does not exist (HTTP 404)\n" };
  labels.splice(at, 1);
  return { status: 0, stdout: "[]", stderr: "" };
}

/**
 * The gh calls of a workflow's standing (contract 4.16) asked with `arguments_`, or null for any other: the repository's default branch, and the 404 of a workflow it has none of.
 *
 * @param arguments_ the gh call's arguments
 */
function workflowCalls(arguments_: readonly string[]): GhAnswer | null {
  const path = arguments_.at(-1) ?? "";
  if (path === `repos/${REPOSITORY}`) return { status: 0, stdout: JSON.stringify({ default_branch: "main" }), stderr: "" };
  return path.startsWith(`repos/${REPOSITORY}/actions/workflows/`) ? { status: 1, stdout: "", stderr: "gh: Not Found (HTTP 404)\n" } : null;
}

/**
 * The gh calls of the runs on a branch and their jobs (contract 1.22), or null for any other: two runs, the newer still going, each with one job.
 *
 * @param arguments_ the gh call's arguments
 */
function branchCalls(arguments_: readonly string[]): GhAnswer | null {
  if (arguments_[0] !== "api") return null;
  if (arguments_.includes(`repos/${REPOSITORY}/actions/runs?branch=${encodeURIComponent(CI_BRANCH)}&per_page=100&page=1`)) {
    return ok(JSON.stringify({ total_count: 2, workflow_runs: [
      { id: 91, head_sha: "a".repeat(40), head_branch: CI_BRANCH, created_at: "2026-10-25T10:00:00Z", status: "in_progress", run_attempt: 1 },
      { id: 90, head_sha: "9".repeat(40), head_branch: CI_BRANCH, created_at: "2026-10-25T09:00:00Z", status: "completed", run_attempt: 2 },
    ] }));
  }
  if (arguments_.includes(`repos/${REPOSITORY}/actions/runs/91/jobs?filter=all&per_page=100&page=1`)) return ok(JSON.stringify({ total_count: 1, jobs: [{ labels: ["ubuntu-latest"], started_at: "2026-10-25T10:00:05Z", completed_at: null }] }));
  if (arguments_.includes(`repos/${REPOSITORY}/actions/runs/90/jobs?filter=all&per_page=100&page=1`)) return ok(JSON.stringify({ total_count: 1, jobs: [{ labels: ["macos-latest"], started_at: "2026-10-25T09:00:05Z", completed_at: "2026-10-25T09:03:00Z" }] }));
  return null;
}

/** The policy a host with a loaded reviewer gate gives: the author is the org's own, and the checks have settled. */
const policy = corePolicy(() => ({ fields: "headRefOid,reviews,author,isCrossRepository", trustOf: () => "inside", settledOf: () => true, unrequiredRedOf: () => [] }));

test("the GitHub plugin passes the code host contract suite, and the checks that ran are the ones asserted", async () => {
  const host = createCodeHost(emulating(github(), { policy, readFile: (path) => readFileSync(path, "utf8"), env: { A11Y_APP_NODE: "false" } }), { listenSpawn: silentSpawn });
  const { passed, skipped } = await runCodeHostConformance(host, {
    pull: PULL, repository: REPOSITORY, missing: MISSING, self: "worker-bot", wrapper: WRAPPER_INPUTS, merged: MERGED, closed: CLOSED, queueFailure: { groupCommit: QUEUE_GROUP, job: QUEUE_JOB },
    stackRefusal: { pull: STACKED, head: STACK_REFUSAL_HEAD, reason: STACK_REFUSAL_REASON }, stackRequestRefused: NO_ARM_BOT, ciRun: { repository: REPOSITORY, runId: CI_RUN_ID }, branchCi: { repository: REPOSITORY, branch: CI_BRANCH },
    named: { key: NAMED_KEY, repository: REPOSITORY, url: NAMED, state: "merged" }, dependency: { repository: REPOSITORY, url: DEPENDENCY_PULLS.bot, foreign: DEPENDENCY_PULLS.foreign },
    remote: { urls: [`https://github.com/${REPOSITORY}.git`, `git@github.com:${REPOSITORY}.git`], repository: { name: "repo", fullName: REPOSITORY } },
    repoFile: { repository: REPOSITORY, path: "README.md" }, repoDirectory: { repository: REPOSITORY, path: "" },
    check: { detailsUrl: CHECK_URL, log: CHECK_LOG }, claim: { repository: REPOSITORY, head: CLAIM_HEAD, environment: { GH_CONFIG_DIR: "/opt/reviewer/gh" } },
  });
  assert.deepEqual(passed, [
    "shape", "readOwnLogin names the account or answers null", "repoViewArgs and repoCloneArgs name the repository they are asked about", "readPullFeedback reads a pull request", "readPullFeedback answers null for a pull request it cannot read", "readReplies answers a list of replies, and null for a pull request it cannot read",
    "readPullState names the state or answers null", "readReviewState reads the head, the reviews and whether the checks settled", "openPullUrlsOf lists a repository's open pull requests",
    "sweepRetargets keeps the note of a pull request it cannot read", "sweepRetargets with no pull requests has no notes",
    "readCheckLog answers null for an address that names no job", "rerunFailedChecks of no checks reruns nothing and says so", "readReviewClaims answers the entries of a head, or why it could not", "subscribe returns the function that cancels it",
    "the rows are the operations row mode asks of the code host", "a read the rows could not make answers null or throws, never an empty answer", "a write the rows could not make throws, so no caller reads it as done",
    "the rows' pure helpers answer as the callers that sweep approvals and fold pages expect",
    "a read the rows could not make for arming, the merge guard and the queue throws, never an empty answer", "a write the rows could not make for arming, the merge and the queue throws, so no caller reads it as done",
    "a read the rows could not make for the work gate throws or answers null, never an empty answer", "a write the rows could not make for the work gate throws, so no caller reads it as done",
    "a read the rows could not make for wake throws or answers null, never an empty answer", "a write the rows could not make for wake throws, so no caller reads it as done",
    "a read the rows could not make for the claim throws or answers null, never an empty answer", "a write the rows could not make for the claim throws, so no caller reads it as done",
    "a read the rows could not make for the filing of rows throws or answers null, never an empty answer", "a write the rows could not make for the filing of rows throws, so no caller reads it as done",
    "a read the rows could not make for the claim's rules throws or answers null, never an empty answer", "a write the rows could not make for the claim's rules throws, so no caller reads it as done",
    "a read the rows could not make for the other claim and row files throws or answers null, never an empty answer", "a write the rows could not make for the other claim and row files throws, so no caller reads it as done",
    "a read the rows could not make for the board, the health and retro readings, the DORA reader and the trace throws, never an empty answer", "a write the rows could not make for the board throws, so no caller reads it as done",
    "an async read or write the rows could not make rejects, so no caller reads it as done",
    "a read the rows could not make for opening a pull request throws, never an empty answer", "a read the rows could not make for a hold answers null, never nobody holds it", "a read the rows could not make for the branch tools and the Stop hook throws, never an empty listing", "a write the rows could not make for a hold, the sweep and the daily post throws, so no caller reads it as done", "a read the rows could not make for the audit, the retro's stock count and the un-park throws, never an empty answer", "a write the rows could not make for the tick's heartbeat throws, so no caller reads it as done", "a read the rows could not make for the close of a merged pull request throws, never an empty answer", "a read the rows could not make for the checks on a row's claim throws, never an empty answer", "a write the rows could not make for the close of a merged pull request throws, so no caller reads it as done", "a read the rows could not make for the classes section throws, never an empty answer", "a write the rows could not make for the classes section throws, so no caller reads it as done", "an answer that is JSON and not a comment is never a comment's body", "the repository and job a check's details address names are read without asking the code host", "a read the rows could not make for the trunk, the queue table and the red-trunk reading throws, never an empty answer", "a write the rows could not make for the trunk sweep throws, so no caller reads it as done", "a read the rows could not make for the read-only reporters throws, never an empty answer", "a read the rows could not make for the tool-version agreement, the host check and the review eval throws, never an empty answer", "the GraphQL pool's probe is a list of arguments the caller sends through a runner of its own",
    "the rows' rules for arming answer as the callers that arm and guard expect",
    "readCheckLog reads the log behind a failing check", "a claim written on a head is read back from it", "the verdict door is a file the plugin ships, with the program that installs it",
    "readMergedFindings reads what a merged pull request found, and answers null for one it cannot read or that has not merged", "readMergedDescription reads a merged pull request's title, number and body, and answers null for one it cannot read or that has not merged", "readPullMerge answers null for a pull request it cannot read, and how a pull request ended otherwise", "readClosedWork answers null for a pull request it cannot read or that is open, and reads what a closed one still held",
    "readDefaultBranchRed answers the checks failing on a default branch's head, and null for a repository it cannot read", "readQueueFailure answers null for what it cannot read, and reads the failing job behind a removal", "holdFromQueue puts the hold on a pull request and takes it off, and throws for one it cannot read", "labelHoldReason puts a label on a pull request and takes it off, and throws for one it cannot read", "setDraft makes a pull request a draft and ready again, and throws for one it cannot read", "updateBranch refuses an address that is no pull request, and never throws", "closePull throws for an address that is no pull request, so no caller reads a refusal as a close", "commentOnPull throws for an address that is no pull request, so no caller reads a refusal as a post", "setPullNotice throws for an address that is no pull request, so no caller reads a refusal as written", "stackMergeFactsOf answers null for a pull request it cannot read, and says a pull request in no stack is not stacked", "stackMergeFactsOf reads the refusal of the stack merge that the arm bot left on a stacked pull request", "requestStackMerge throws when the request is refused, so no caller reads it as made", "readEqualPatchApproval answers an approval, \"none\" or null, and null for a pull request it cannot read", "readPullRecord answers null for a pull request it cannot read, and a record with every field for one it holds", "readPullRecord's labels, when given, are the names of the pull request's labels", "readArchiveState answers null for a repository it cannot read, never 'not archived'", "readRepoPath answers missing for a path the host has none of, a file's text, and a directory's entries", "readApprovedUnqueued answers each repository on its own, and says one it cannot read, never an empty list", "readMergedPulls answers each repository on its own, and says one it cannot read, never an empty list", "readQueuedHead answers null for a pull request and a merge group it cannot read", "readOpenWork answers null for what it cannot read and for a pull request that is not open, and reads what an open one holds", "readCiRun answers null for a run it cannot read", "readCiRun reads a workflow run's status, conclusion, address, name and jobs", "readRunArtifacts answers null for a run it cannot read", "readWorkflowStanding answers null for a repository it cannot read, and none for a workflow it has none of", "readReleasesHolding answers null for a repository it cannot read, and says only of the commits asked what it holds", "readUsualDurations answers null for an address that names no job", "readCheckProgress answers null for an address that names no job", "readJobLine answers null for an organisation it cannot read", "cancelRuns of no runs cancels nothing and says so", "listenToPull answers the function that stops it, and tells nothing once stopped", "readBranchCi answers null for a repository it cannot read", "readBranchCi reads a branch's workflow runs with each job's runner labels and times", "readBranchCi reads again a run whose listed attempt is newer than the one the caller holds", "pullsNaming answers null for a repository it cannot read", "pullsNaming lists the pull requests that name a key, with their state", "openDependencyPulls answers null for a repository it cannot read", "openDependencyPulls lists the pull requests the dependency bot opened, and no one else's", "readOwners lists the account first, and readRepositories answers null for an owner it cannot ask about", "repositoryOfRemote names the repository of its own remote URLs, and of no other host's",
    "the wrapper is an owned file its own text agrees with", "the wrapper keeps its own text, and writes it", "the wrapper answers whether each declared role mints",
  ]);
  assert.deepEqual(skipped.map(({ check }) => check), ["readChange reads a change, and answers null for one it cannot", "armMerge arms the merge and says it is armed"],
    "the plugin makes no change reads and arms no merge yet, so the checks that need a change are skipped with their reason and not passed");
  assert.ok(skipped.every(({ reason }) => /the probe names no change/.test(reason)));
});

test("every call the plugin makes is to gh, and the contract's reads make no write", async () => {
  const calls: string[][] = [];
  const host = createCodeHost(emulating(github(calls), { policy }), { listenSpawn: silentSpawn });
  await runCodeHostConformance(host, { pull: PULL, repository: REPOSITORY, missing: MISSING, self: "worker-bot" });
  assert.ok(calls.length > 0, "POSITIVE CONTROL: the suite asked GitHub something");
  assert.deepEqual([...new Set(calls.map(([file]) => file))], ["gh"]);
  const readsOnly = calls.filter(([, ...rest]) => !isHold(rest));
  for (const [, ...rest] of readsOnly) assert.equal(rest.some((argument) => ["--method", "-X", "edit", "merge", "close", "create"].includes(argument)), false, `a read of a pull request wrote: gh ${rest.join(" ")}`);
  assert.ok(calls.some(([, ...rest]) => isHold(rest) && rest.includes("POST")), "POSITIVE CONTROL: the hold was put on, so the filter above leaves a real write out");
});

test("a rows whose refused read answers an empty list, or whose refused write is swallowed, fails the suite by name", async () => {
  const probe = { pull: PULL, repository: REPOSITORY, missing: MISSING, self: "worker-bot" };
  const host = createCodeHost(emulating(github(), { policy }), { listenSpawn: silentSpawn });
  const emptyForRefused = { ...host, rows: { ...host.rows, openIncidentsOf: () => [] as never } };
  await assert.rejects(runCodeHostConformance(emptyForRefused, probe), (error: unknown) => error instanceof ContractError && error.failures.map(({ check }) => check).join(',') === "a read the rows could not make answers null or throws, never an empty answer");
  const swallowed = { ...host, rows: { ...host.rows, closeRowWithComment: () => undefined } };
  await assert.rejects(runCodeHostConformance(swallowed, probe), (error: unknown) => error instanceof ContractError && error.failures.map(({ check }) => check).join(',') === "a write the rows could not make throws, so no caller reads it as done");
  const noOperation = { ...host, rows: { ...host.rows, readRowsSince: undefined as never } };
  await assert.rejects(runCodeHostConformance(noOperation, probe), (error: unknown) => error instanceof ContractError && error.failures.some(({ check }) => check === "the rows are the operations row mode asks of the code host"));
});
