import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../src/lib/present.ts";
import { fakePluginDependencies } from "../../../src/plugins/fakes/dependencies.ts";
import { corePolicy } from "../../../src/plugins/handed-to-plugins/policy.ts";
import { createCodeHost } from "../code-host/code-host.ts";
import { GhFailureError } from "../gh.ts";
import type { AsyncGh } from "../index.types.ts";
import { createPullSnapshots } from "./pull-snapshot.ts";
import type { PullSnapshots, ScriptedAnswer } from "./pull-snapshot.types.ts";
import { FAILURE_TTL_MS, SNAPSHOT_TTL_MS, STALE_TTL_MS, TERMINAL_TTL_MS } from "./pull-snapshot/lifetimes.ts";
import { MAX_PAGES } from "./pull-snapshot/reads.ts";
import { rollupOf } from "./pull-snapshot/required-checks.ts";
import { clock } from "./pull-snapshot-fixture.ts";
import { MAX_ROLLUP_PAGES } from "./rollup-pages.ts";

const HEAD = "a".repeat(40);
const at = (minute: number) => `2026-10-28T10:${String(minute).padStart(2, "0")}:00Z`;

/**
 * A pull request as the snapshot's query answers it.
 * @param repository the repository, as `owner/name`
 * @param number the pull request's number
 * @param over the fields that replace the defaults
 */
const pull =(repository: string, number: number, over: Record<string, unknown> = {}) => ({
  number, state: "OPEN", url: `https://github.com/${repository}/pull/${number}`, title: `change ${number}`, body: "", isDraft: false, isCrossRepository: false, headRefName: `admin/x-${number}`, headRefOid: HEAD, baseRefName: "main",
  author: { login: "worker-bot", __typename: "User" }, reviewDecision: null, mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", mergeQueueEntry: null, autoMergeRequest: null,
  files: { nodes: [{ path: "src/a.ts" }], pageInfo: { hasNextPage: false, endCursor: null } }, reviews: { nodes: [] }, comments: { nodes: [] }, reviewThreads: { nodes: [] },
  baseRef: { rules: { nodes: [{ type: "REQUIRED_STATUS_CHECKS", parameters: { requiredStatusChecks: [{ context: "gate" }] } }] }, branchProtectionRule: null },
  commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false }, nodes: [
    { __typename: "CheckRun", name: "gate", status: "IN_PROGRESS", conclusion: null, startedAt: at(1), completedAt: null, detailsUrl: null },
    { __typename: "CheckRun", name: "suite", status: "COMPLETED", conclusion: "FAILURE", startedAt: at(1), completedAt: at(2), detailsUrl: null },
  ] } } } }] }, ...over,
});

type Repository = { pulls: ReturnType<typeof pull>[]; closed?: ReturnType<typeof pull>[]; private?: boolean; bot?: boolean; pages?: ReturnType<typeof pull>[][] };

/** A `gh` over `pulls` that answers a later page of the check list of commit `oid-<n>` from the `pages` of number `n`, or refuses it where `n` is in `refused`, and records each call. */
function longGithub(pulls: ReturnType<typeof pull>[], pages: Record<number, unknown[][]>, refused: number[] = []) {
  const world = github({ "a11ign/long": { pulls } });
  const calls: string[][] = [];
  const gh: AsyncGh = async (arguments_) => {
    calls.push([...arguments_]);
    const value = (name: string) => arguments_.find((argument) => argument.startsWith(`${name}=`))?.slice(name.length + 1);
    const oid = value("oid");
    if (oid === undefined) return world.gh(arguments_);
    const number = Number(oid.slice("oid-".length));
    if (refused.includes(number)) throw new GhFailureError(arguments_, { status: 1, stdout: "", stderr: "gh: HTTP 502" });
    const index = Number(value("cursor"));
    const contexts = { pageInfo: { hasNextPage: index + 1 < pages[number].length, endCursor: String(index + 1) }, nodes: pages[number][index] };
    return JSON.stringify({ data: { repository: { object: { statusCheckRollup: { contexts } } } } });
  };
  return { gh, calls };
}

/** The pull request of `base` the required-check test reads: number 1 on `main`, else 2, with its base's `baseRef` laid on it. */
const own = (base: string, baseRef: unknown) => pull("o/r", base === "main" ? 1 : 2, { baseRefName: base, baseRef });

/**
 * The names of the checks a pull request's rollup marks as required, as the snapshot reads the pull request.
 * @param node the pull request, as the test lays it out
 */
async function requiredOf(node: ReturnType<typeof pull>): Promise<string[] | undefined> {
  const read = await createPullSnapshots({ gh: github({ "o/r": { pulls: [node] } }).gh }).pull("o/r", node.number);
  const checks = read?.node.commits?.nodes?.[0].commit?.statusCheckRollup?.contexts?.nodes;
  return checks?.filter((check) => check.isRequired).map((check) => String(check.name));
}

/**
 * A list `gh` answers with `answer`, read as the snapshot of `o/r`, which is the one the test reads.
 * @param answer what `gh` prints
 */
const readListed = (answer: string) => createPullSnapshots({ gh: async () => answer }).snapshot("o/r");

/**
 * The number of pull request 1 as the snapshots read it, or undefined when they hold none.
 * @param snapshots the snapshots that read it
 */
async function numberOfPullOne(snapshots: PullSnapshots): Promise<number | undefined> {
  const read = await snapshots.pull("a/b", 1);
  return read?.node.number;
}

/**
 * How many checks pull request `number` has as the snapshot reads it, through `gh`.
 * @param gh the asynchronous executor the reads go through
 * @param number the pull request's number
 */
async function checkCountOf(gh: AsyncGh, number: number): Promise<number> {
  const read = await checksOf(gh, number);
  return read.checks.length;
}

/**
 * Whether the checks of pull request `number` were cut short, as the snapshot reads it, through `gh`.
 * @param gh the asynchronous executor the reads go through
 * @param number the pull request's number
 */
async function isCheckListCut(gh: AsyncGh, number: number): Promise<boolean> {
  const read = await checksOf(gh, number);
  return read.cut;
}

/**
 * A `gh` that answers the snapshot's query for the repositories in `world`, and a query by number for any pull request it holds, and records each call. A repository in `refused` refuses.
 * @param world the repositories the `gh` holds, by `owner/name`
 * @param refused the repositories whose reads are refused
 */
function github(world: Record<string, Repository>, refused: string[] = []) {
  const calls: string[][] = [];
  const gh: AsyncGh = async (arguments_) => {
    calls.push([...arguments_]);
    if (arguments_[0] !== "api" || arguments_[1] !== "graphql") throw new Error(`unexpected gh ${arguments_.join(" ")}`);
    const value = (name: string) => arguments_.find((argument) => argument.startsWith(`${name}=`))?.slice(name.length + 1);
    const repositoryNamed = () => `${value("owner")}/${value("repo")}`;
    if (refused.includes(repositoryNamed())) throw new GhFailureError(arguments_, { status: 1, stdout: "", stderr: "gh: HTTP 502" });
    const held = world[repositoryNamed()];
    if (held === undefined) return JSON.stringify({ data: { repository: null }, errors: [{ type: "NOT_FOUND" }] });
    const query = value("query") ?? "";
    const head = { isPrivate: held.private === true, bot: held.bot === true ? { __typename: "Blob" } : null };
    if (query.includes("pullRequests(states: OPEN")) return openPullsAnswer(held, head, value("after"));
    const number = Number(value("number"));
    const found = [...held.pulls, ...(held.closed ?? [])].find((each) => each.number === number);
    return JSON.stringify({ data: { repository: { ...head, pullRequest: found ?? null } } });
  };
  return { gh, calls };
}

/** The answer to the open-pull-requests query for the repository `held`, with `head` as its fields and the page that follows the cursor `after` (the first when there is none). */
function openPullsAnswer(held: Repository, head: Record<string, unknown>, after: string | undefined): string {
  const pages = held.pages ?? [held.pulls];
  const index = after === undefined ? 0 : Number(after);
  return JSON.stringify({ data: { repository: { ...head, pullRequests: { pageInfo: { hasNextPage: index + 1 < pages.length, endCursor: String(index + 1) }, nodes: pages[index] } } } });
}

test("A11-365: with 10 open pull requests across 3 repositories, a sweep of every reader makes 3 GitHub calls for pull-request state: one per repository", async () => {
  const world: Record<string, Repository> = {
    "a11ign/one": { pulls: [1, 2, 3, 4].map((number) => pull("a11ign/one", number)) },
    "a11ign/two": { pulls: [5, 6, 7].map((number) => pull("a11ign/two", number)) },
    "a11ign/three": { pulls: [8, 9, 10].map((number) => pull("a11ign/three", number, number === 9 ? { author: { login: "dependabot", __typename: "Bot" } } : {})) },
  };
  const { gh, calls } = github(world);
  const policy = corePolicy(() => ({ fields: "headRefOid,reviews,author,isCrossRepository,statusCheckRollup", trustOf: () => "inside", settledOf: () => false, unrequiredRedOf: () => [] }));
  const host = createCodeHost(fakePluginDependencies({ policy, execAsync: async (_file, arguments_) => ({ status: 0, stdout: await gh([...arguments_]), stderr: "" }) }));
  const everyUrl = Object.entries(world).flatMap(([repository, { pulls }]) => pulls.map(({ number }) => `https://github.com/${repository}/pull/${number}`));
  assert.equal(everyUrl.length, 10);

  const sweep = async () => {
    for (const repository of Object.keys(world)) {
      await host.openPullUrlsOf(repository);
      await host.openDependencyPulls?.(repository);
    }
    for (const url of everyUrl) await readEveryReader(host, url);
  };
  await sweep();
  assert.equal(calls.length, 3, `${calls.map((arguments_) => arguments_.find((argument) => argument.startsWith("repo="))).join(", ")}`);
  assert.deepEqual(calls.map((arguments_) => arguments_.find((argument) => argument.startsWith("repo=")) ?? "").toSorted((a, b) => (a < b ? -1 : Number(a > b))), ["repo=one", "repo=three", "repo=two"]);
  assert.ok(calls.every((arguments_) => arguments_[0] === "api" && arguments_[1] === "graphql"), "each is the one GraphQL query");
  assert.deepEqual(host.readCallCounts?.()?.total, 3, "and the plugin counts three");
  assert.deepEqual(host.readCallCounts?.()?.byKind, { graphql: 3, rest: 0, cli: 0 });
  await sweep();
  assert.equal(calls.length, 3, "a second sweep in the same window is served by the same snapshots: it costs nothing");
});

/** Reads the pull request at `url` with every reader of `host` and asserts each one answered. */
async function readEveryReader(host: ReturnType<typeof createCodeHost>, url: string): Promise<void> {
  assert.notEqual(await host.readReviewState(url), null, url);
  assert.notEqual(await host.readPullFeedback(url, "worker-bot"), null, url);
  assert.equal(await host.readPullState(url), "OPEN", url);
  assert.notEqual(await host.readReplies?.(url, { since: 0, authors: ["worker-bot"] }), null, url);
}

test("A11-365: a snapshot is kept for a sweep, then read again, and a repository is read when it is first asked for and not before", async () => {
  const { gh, calls } = github({ "o/r": { pulls: [pull("o/r", 1)] }, "o/s": { pulls: [pull("o/s", 2)] } });
  const time = clock();
  const snapshots = createPullSnapshots({ gh, now: time.now });
  assert.equal(calls.length, 0, "nothing is read until it is asked");
  await snapshots.pull("o/r", 1);
  await snapshots.pull("o/r", 1);
  assert.equal(calls.length, 1);
  time.advance(SNAPSHOT_TTL_MS - 1);
  await snapshots.snapshot("o/r");
  assert.equal(calls.length, 1, "still the same sweep");
  time.advance(1);
  await snapshots.snapshot("o/r");
  assert.equal(calls.length, 2, "the next sweep reads it again");
  await snapshots.snapshot("o/s");
  assert.equal(calls.length, 3);
});

test("A11-365: the checks the base requires are named by its rulesets and its branch protection, per pull request's own base, and a base that requires none names none", async () => {
  const ruleset = { rules: { nodes: [{ type: "PULL_REQUEST", parameters: {} }, { type: "REQUIRED_STATUS_CHECKS", parameters: { requiredStatusChecks: [{ context: "gate" }, { context: "lint" }] } }] }, branchProtectionRule: null };
  const protection = { rules: { nodes: [] }, branchProtectionRule: { requiredStatusChecks: [{ context: "suite" }] } };
  const none = { rules: { nodes: [] }, branchProtectionRule: null };
  assert.deepEqual(await requiredOf(own("main", ruleset)), ["gate"], "gate is a check of the pull request and required by the ruleset; lint is required and has not reported, so it is not in the rollup");
  assert.deepEqual(await requiredOf(own("release/2", protection)), ["suite"], "a stacked pull request's base has its own protection");
  assert.deepEqual(await requiredOf(own("main", none)), []);
  assert.deepEqual(await requiredOf(own("gone", null)), [], "a base branch that no longer exists requires nothing");
});

test("A11-365: a pull request the open list does not hold is read by its number once: a merged one is remembered, and an open one opened since is kept until the next sweep", async () => {
  const world = { "o/r": { pulls: [pull("o/r", 1), pull("o/r", 3)], closed: [pull("o/r", 2, { state: "MERGED" })] } };
  const { gh, calls } = github(world);
  const time = clock();
  const snapshots = createPullSnapshots({ gh, now: time.now });
  const merged = await snapshots.pull("o/r", 2);
  assert.equal(merged?.node.state, "MERGED");
  assert.equal(calls.length, 2, "the list, then the pull request by its number");
  await snapshots.pull("o/r", 2);
  await snapshots.pull("o/r", 2);
  assert.equal(calls.length, 2, "a merged pull request is remembered");
  snapshots.invalidate("o/r");
  await snapshots.pull("o/r", 2);
  assert.equal(calls.length, 3, "a write drops the repository's list, and not what a pull request that is no longer open once was: only the list is read again");
  time.advance(TERMINAL_TTL_MS);
  await snapshots.pull("o/r", 2);
  assert.equal(calls.length, 5, "and what was remembered of it lasts only so long: it is read again, a reopened pull request is then seen as open");
  world["o/r"].pulls.push(pull("o/r", 4));
  await snapshots.pull("o/r", 4);
  await snapshots.pull("o/r", 4);
  assert.equal(calls.length, 6, "a pull request opened after the list was read is read by its number, once");
  assert.equal(await snapshots.pull("o/r", 99), null, "a pull request that is none is null");
});

test("A11-365: a repository that cannot be read is null and is not asked again for a while, and its pull requests are never read one by one instead", async () => {
  const { gh, calls } = github({ "o/r": { pulls: [pull("o/r", 1)] } }, ["o/r"]);
  const time = clock();
  const snapshots = createPullSnapshots({ gh, now: time.now });
  assert.equal(await snapshots.pull("o/r", 1), null);
  assert.equal(await snapshots.snapshot("o/r"), null);
  assert.equal(await snapshots.pull("o/r", 2), null);
  assert.equal(calls.length, 1, "an outage costs one call, not one for each reader");
  assert.ok(calls[0].some((argument) => argument.includes("pullRequests(states: OPEN")), "and that one is the list");
  time.advance(FAILURE_TTL_MS);
  await snapshots.snapshot("o/r");
  assert.equal(calls.length, 2, "it is asked again once the wait is over");
  assert.equal(await createPullSnapshots({ gh: async () => "not json" }).snapshot("o/r"), null);
  assert.equal(await createPullSnapshots({ gh: async () => JSON.stringify({ data: { repository: { pullRequests: { nodes: [] } } } }) }).snapshot("o/r"), null, "an answer without the repository's privacy is no reading");
  assert.equal(await createPullSnapshots({ gh }).snapshot("not a repository"), null);
});

test("A11-365: a repository with more open pull requests than a page holds is read page by page, up to a cap, and says when the list is cut", async () => {
  const page = (offset: number) => Array.from({ length: 2 }, (_, at) => pull("o/r", offset + at));
  const paged = github({ "o/r": { pulls: [], pages: [page(1), page(3)] } });
  const whole = await createPullSnapshots({ gh: paged.gh }).snapshot("o/r");
  assert.deepEqual(present(whole, "the snapshot of the o/r repository").pulls.keys().toArray(), [1, 2, 3, 4]);
  assert.equal(present(whole, "the snapshot of the o/r repository").complete, true);
  assert.equal(paged.calls.length, 2);
  assert.ok(paged.calls[1].includes("after=1"), "the second page is asked after the first's cursor");
  const endless = github({ "o/r": { pulls: [], pages: Array.from({ length: MAX_PAGES + 3 }, (_, index) => page(index * 2 + 1)) } });
  const cut = await createPullSnapshots({ gh: endless.gh }).snapshot("o/r");
  assert.deepEqual([present(cut, "the snapshot of the endless repository").complete, endless.calls.length, present(cut, "the snapshot of the endless repository").pulls.size], [false, MAX_PAGES, MAX_PAGES * 2]);
});

test("A11-365: a write the plugin makes to a pull request drops its repository's snapshot, so the next read is a fresh one", async () => {
  const { gh, calls } = github({ "a11ign/agent-org": { pulls: [pull("a11ign/agent-org", 7)] } });
  const host = createCodeHost(fakePluginDependencies({ execAsync: async (_file, arguments_) => ({ status: 0, stdout: arguments_[0] === "api" && arguments_[1] === "graphql" ? await gh([...arguments_]) : "", stderr: "" }), exec: () => ({ status: 0, stdout: "", stderr: "" }) }));
  const url = "https://github.com/a11ign/agent-org/pull/7";
  await host.readPullState(url);
  await host.readPullState(url);
  assert.equal(calls.length, 1);
  await host.commentOnPull?.(url, "a comment");
  await host.readPullState(url);
  assert.equal(calls.length, 2, "a comment changes the pull request: the next read asks");
  await host.closePull?.(url, "closing");
  await host.readPullState(url);
  assert.equal(calls.length, 3);
  await host.updateBranch?.(url, HEAD);
  await host.readPullState(url);
  assert.equal(calls.length, 4);
});

test("A11-365: the head's merge-bot file is read once for a head that holds it, and again after a sweep for one that does not", async () => {
  const asked: string[] = [];
  const holding = new Set<string>();
  const gh: AsyncGh = async (arguments_) => {
    const query = arguments_.find((argument) => argument.startsWith("query=")) ?? "";
    asked.push(query);
    return JSON.stringify({ data: { r0: { headBot: holding.has(query.match(/refs\/pull\/(\d+)\/head/)?.[1] ?? "") ? { __typename: "Blob" } : null } } });
  };
  const time = clock();
  const snapshots = createPullSnapshots({ gh, now: time.now });
  holding.add("5");
  assert.equal(await snapshots.headHoldsMergeBot("o/r", 5, HEAD), true);
  assert.equal(await snapshots.headHoldsMergeBot("o/r", 5, HEAD), true);
  assert.equal(await snapshots.headHoldsMergeBot("o/r", 6, HEAD), false);
  assert.equal(await snapshots.headHoldsMergeBot("o/r", 6, HEAD), false);
  assert.equal(asked.length, 2);
  time.advance(SNAPSHOT_TTL_MS);
  assert.equal(await snapshots.headHoldsMergeBot("o/r", 5, HEAD), true);
  assert.equal(await snapshots.headHoldsMergeBot("o/r", 6, HEAD), false);
  assert.equal(asked.length, 3, "a head that holds the bot always does; one that does not is asked again");
  assert.equal(await snapshots.headHoldsMergeBot("o/r", 5, "b".repeat(40)), true);
  assert.equal(asked.length, 4, "and a new head is a new question");
});

test("A11-365: the query asks for everything the readers read, so no reader needs a call of its own", async () => {
  const { gh, calls } = github({ "o/r": { pulls: [pull("o/r", 1)] } });
  await createPullSnapshots({ gh }).snapshot("o/r");
  const query = present(calls[0].find((argument) => argument.startsWith("query=")), "the GraphQL query argument of the first call");
  for (const wanted of ["headRefOid", "reviewDecision", "reviews(last: 50)", "statusCheckRollup", "contexts(first: 100)", "mergeable", "mergeStateStatus", "mergeQueueEntry { state position }", "autoMergeRequest { enabledAt }",
    "itemTypes: [REMOVED_FROM_MERGE_QUEUE_EVENT, PULL_REQUEST_COMMIT, HEAD_REF_FORCE_PUSHED_EVENT]", "on RemovedFromMergeQueueEvent { createdAt reason actor { login } beforeCommit { oid } }",
    "files(first: 100)", "comments(last: 50)", "reviewThreads(last: 50)", "isResolved comments(last: 20) { nodes { createdAt body url path line", "isCrossRepository", "isDraft", "updatedAt", "baseRef", "AUTO_MERGE_ENABLED_EVENT", "AUTO_SQUASH_ENABLED_EVENT", "AUTO_REBASE_ENABLED_EVENT", "AUTO_MERGE_DISABLED_EVENT",
    "on AutoMergeEnabledEvent { createdAt actor { login } }", "on AutoSquashEnabledEvent { createdAt actor { login } }", "on AutoRebaseEnabledEvent { createdAt actor { login } }", "on AutoMergeDisabledEvent { createdAt actor { login } }", "RequiredStatusChecksParameters", "requiredStatusChecks", "branchProtectionRule", "merge-bot.yml"]) {
    assert.ok(query.includes(wanted), `the query asks ${wanted}`);
  }
  assert.ok(!query.includes("isRequired("), "which checks are required comes from the base, so the query does not repeat the pull request's number for each check");
});

test("A11-365: the pages of changed files after the first are read by the pull request's number, through the snapshots", async () => {
  const seen: string[][] = [];
  const snapshots = createPullSnapshots({ gh: async (arguments_) => { seen.push([...arguments_]); return JSON.stringify({ data: { repository: { pullRequest: { files: { nodes: [{ path: "b.ts" }], pageInfo: { hasNextPage: false, endCursor: null } } } } } }); } });
  assert.deepEqual(await snapshots.moreFiles("o/r", 5, "c1"), { nodes: [{ path: "b.ts" }], pageInfo: { hasNextPage: false, endCursor: null } });
  assert.ok(seen[0].includes("number=5") && seen[0].includes("cursor=c1") && seen[0].includes("owner=o") && seen[0].includes("repo=r"));
  await assert.rejects(() => snapshots.moreFiles("not a repository", 5, "c1"), /owner\/name/);
});

test("A11-365: a caller that records what it read to compare it later refreshes the repository first, and the next read is a fresh one", async () => {
  const { gh, calls } = github({ "a11ign/agent-org": { pulls: [pull("a11ign/agent-org", 7)] } });
  const host = createCodeHost(fakePluginDependencies({ execAsync: async (_file, arguments_) => ({ status: 0, stdout: await gh([...arguments_]), stderr: "" }) }));
  const url = "https://github.com/a11ign/agent-org/pull/7";
  await host.readPullState(url);
  host.refreshPull?.(url);
  await host.readPullState(url);
  await host.readPullState(url);
  assert.equal(calls.length, 2);
  host.refreshPull?.("https://example.com/not-a-pull");
  assert.equal(calls.length, 2, "an address that is no pull request drops nothing");
});

test("A11-365: the account gh acts as is read once, and asked again only after a read that failed", async () => {
  let asks = 0;
  let answer: ScriptedAnswer = { status: 1, stdout: "" };
  const host = createCodeHost(fakePluginDependencies({ execAsync: async () => { asks += 1; return { ...answer, stderr: "" }; } }));
  assert.equal(await host.readOwnLogin(), null);
  assert.equal(await host.readOwnLogin(), null);
  answer = { status: 0, stdout: "worker-bot\n" };
  assert.equal(await host.readOwnLogin(), "worker-bot");
  assert.equal(await host.readOwnLogin(), "worker-bot");
  assert.equal(asks, 3, "two refused reads and one that answered; the fourth was kept");
});

test("A11-365: the REST reads the host repeats are conditional: the second is sent with the ETag the first was given, and a 304 costs nothing", async () => {
  const calls: string[][] = [];
  const body = JSON.stringify({ total_count: 0, workflow_runs: [] });
  const host = createCodeHost(fakePluginDependencies({ execAsync: async (_file, arguments_) => {
    calls.push([...arguments_]);
    if (arguments_.some((argument) => argument.startsWith("If-None-Match: "))) return { status: 1, stdout: "HTTP/2.0 304 Not Modified\r\nEtag: \"runs\"\r\n\r\n", stderr: "gh: HTTP 304\n" };
    return { status: 0, stdout: `HTTP/2.0 200 OK\r\nEtag: "runs"\r\n\r\n${body}`, stderr: "" };
  } }));
  const first = await host.readBranchCi?.("a11ign/agent-org", "admin/a11-365", new Map());
  const second = await host.readBranchCi?.("a11ign/agent-org", "admin/a11-365", new Map());
  assert.deepEqual([first, second], [[], []]);
  assert.equal(calls.length, 2);
  assert.ok(calls[1].includes("If-None-Match: \"runs\"") && calls[1].includes("-i"));
  assert.deepEqual(host.readCallCounts?.()?.notModified, 1, "the count says how many were answered as unchanged");
});

test("A11-365: a hiccup of GitHub serves the snapshot the repository had for a while, then says nothing, and a write ends the grace", async () => {
  const refused = ["a/b"];
  const { gh, calls } = github({ "a/b": { pulls: [pull("a/b", 1)] } }, refused);
  const time = clock();
  refused.length = 0;
  const snapshots = createPullSnapshots({ gh, now: time.now });
  assert.equal(await numberOfPullOne(snapshots), 1);
  refused.push("a/b");
  time.advance(SNAPSHOT_TTL_MS);
  assert.equal(await numberOfPullOne(snapshots), 1, "the list could not be read again: the one it had is served");
  assert.equal(await numberOfPullOne(snapshots), 1);
  assert.equal(calls.length, 2, "and it was not asked again meanwhile");
  time.advance(STALE_TTL_MS);
  assert.equal(await snapshots.pull("a/b", 1), null, "a repository that stays unreadable is no reading");
  refused.length = 0;
  time.advance(FAILURE_TTL_MS);
  assert.equal(await numberOfPullOne(snapshots), 1, "and it is read again once it answers");
  refused.push("a/b");
  snapshots.invalidate("a/b");
  time.advance(SNAPSHOT_TTL_MS);
  assert.equal(await snapshots.pull("a/b", 1), null, "a snapshot dropped by a write is not served in its place");
});

test("A11-365: a list that cannot be read whole is no snapshot: a page with no pageInfo, a cursor that is missing, a pull request that cannot be read, never a list read as complete", async () => {
  const listed = (pageInfo: unknown, nodes: unknown[] = [pull("o/r", 1)]) => JSON.stringify({ data: { repository: { isPrivate: false, bot: null, pullRequests: { ...(pageInfo !== undefined && { pageInfo }), nodes } } } });
  const whole = await readListed(listed({ hasNextPage: false, endCursor: null }));
  assert.equal(whole?.complete, true, "POSITIVE CONTROL: a whole page says it is the last");
  assert.equal(await readListed(listed(undefined)), null, "no pageInfo does not say the page is the last");
  assert.equal(await readListed(listed({})), null, "a pageInfo that does not say if another page follows");
  assert.equal(await readListed(listed({ hasNextPage: "no" })), null);
  assert.equal(await readListed(listed({ hasNextPage: true })), null, "another page with no cursor to read it by");
  assert.equal(await readListed(listed({ hasNextPage: true, endCursor: 7 })), null);
  const withoutState = listed({ hasNextPage: false }, [pull("o/r", 1), { number: 2 }]);
  assert.equal(await readListed(withoutState), null, "a pull request that has no state is not left out of the list");
  const withNull = listed({ hasNextPage: false }, [pull("o/r", 1), null]);
  assert.equal(await readListed(withNull), null);
  const second = (page: string) => { let isOnFirstPage = true; return createPullSnapshots({ gh: async () => { const now = isOnFirstPage ? listed({ hasNextPage: true, endCursor: "c1" }) : page; isOnFirstPage = false; return now; } }).snapshot("o/r"); };
  const twoPages = await second(listed({ hasNextPage: false }));
  assert.equal(twoPages?.pulls.size, 1, "POSITIVE CONTROL: two whole pages are one list");
  assert.equal(await second(listed(undefined)), null, "a later page that cannot be read makes the whole list unknown, not the part read");
});

const checkRun = (name: string, minute: number) => ({ __typename: "CheckRun", name, status: "COMPLETED", conclusion: "SUCCESS", startedAt: at(minute), completedAt: at(minute), detailsUrl: null });
const fill = (count: number, from = 0) => Array.from({ length: count }, (_, index) => checkRun(`job-${from + index}`, 1));

/** A pull request `number` whose check list is `pages`, the first in the pull request and the rest asked by commit, each page's cursor its index. */
function paged(number: number, pages: unknown[][]) {
  const contexts = { pageInfo: { hasNextPage: pages.length > 1, endCursor: "1" }, nodes: pages[0] };
  return pull("a11ign/long", number, { commits: { nodes: [{ commit: { oid: `oid-${number}`, statusCheckRollup: { contexts } } }] } });
}

const checksOf = async (gh: AsyncGh, number: number) => {
  const read = await createPullSnapshots({ gh }).pull("a11ign/long", number);
  return { ...rollupOf(present(read, "the pull request read from the long repository").node), why: present(read, "the pull request read from the long repository").node.rollupCut };
};

test("HEY-329: a one-page pull request costs one call, and one of 128 checks two, whose second page's gate is marked required", async () => {
  const one = longGithub([paged(1, [fill(3)])], {});
  assert.equal(await checkCountOf(one.gh, 1), 3);
  assert.equal(one.calls.length, 1);

  const pages = [fill(100), [...fill(27, 100), checkRun("gate", 5)]];
  const two = longGithub([paged(1, pages)], { 1: pages });
  const read = await checksOf(two.gh, 1);
  assert.deepEqual([read.checks.length, read.cut], [128, false]);
  assert.equal(read.checks.at(-1)?.isRequired, true);
  assert.equal(two.calls.length, 2);
  assert.ok(two.calls[1].includes("oid=oid-1") && two.calls[1].includes("cursor=1"), "the later page is asked by commit and cursor");
});

test("HEY-329: a pull request read by its number has every page of its checks too", async () => {
  const pages = [fill(100), fill(100, 100), fill(5, 200)];
  const closed = { ...paged(9, pages), state: "MERGED" };
  const { gh } = longGithub([], { 9: pages });
  const world = github({ "a11ign/long": { pulls: [], closed: [closed] } });
  const both: AsyncGh = (arguments_) => (arguments_.some((argument) => argument.startsWith("oid=")) ? gh(arguments_) : world.gh(arguments_));
  const firstCount = await checkCountOf(both, 9);
  const secondCut = await isCheckListCut(both, 9);
  assert.deepEqual([firstCount, secondCut], [205, false]);
});

test("HEY-329: a list longer than the pages read stays cut and says so", async () => {
  const pages = Array.from({ length: MAX_ROLLUP_PAGES + 1 }, (_, index) => fill(100, index * 100));
  const { gh, calls } = longGithub([paged(1, pages)], { 1: pages });
  const read = await checksOf(gh, 1);
  assert.deepEqual([read.checks.length, read.cut], [MAX_ROLLUP_PAGES * 100, true]);
  assert.equal(read.why, "the check list could not be read whole: it is longer than the 10 pages read");
  assert.equal(calls.length, MAX_ROLLUP_PAGES);
});

test("HEY-329: a later page that fails cuts that pull request only, keeps what was read, and the others are still read", async () => {
  const pages = [fill(100), fill(2, 100)];
  const { gh } = longGithub([paged(1, pages), paged(2, pages)], { 1: pages, 2: pages }, [1]);
  const snapshot = await createPullSnapshots({ gh }).snapshot("a11ign/long");
  const [first, second] = [1, 2].map((number) => rollupOf(present(present(snapshot, "the snapshot of the a11ign/long repository").pulls.get(number), "the pull request snapshot for this number")));
  assert.deepEqual([first.checks.length, first.cut, second.checks.length, second.cut], [100, true, 102, false]);
  assert.equal(present(present(snapshot, "the snapshot of the a11ign/long repository").pulls.get(1), "the pull request numbered 1 in the snapshot").rollupCut, "the check list could not be read whole: gh: HTTP 502");
});

test("HEY-530: a forgotten merged pull request is read anew, a read in flight is not kept, and another merged one is not asked for again", async () => {
  const asked: string[] = [];
  let body = "first";
  let held: PromiseWithResolvers<void> | null = null;
  const gh = async (arguments_: readonly string[]) => {
    const number = arguments_.find((argument) => argument.startsWith("number="))?.slice("number=".length);
    if (number === undefined) return JSON.stringify({ data: { repository: { isPrivate: false, bot: null, pullRequests: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } } } });
    asked.push(number);
    const answered = body;
    if (held !== null) await held.promise;
    return JSON.stringify({ data: { repository: { isPrivate: false, bot: null, pullRequest: { number: Number(number), state: "MERGED", body: answered } } } });
  };
  const snapshots = createPullSnapshots({ gh });
  const bodyOf = async (number: number) => {
    const read = await snapshots.pull("o/r", number);
    return read?.node.body;
  };
  await bodyOf(1);
  await bodyOf(2);
  body = "second";
  snapshots.invalidate("o/r");
  assert.equal(await bodyOf(1), "first", "a dropped repository keeps its merged pull requests");
  snapshots.forget("o/r", 1);
  assert.deepEqual([await bodyOf(1), await bodyOf(2), asked], ["second", "first", ["1", "2", "1"]]);
  await bodyOf(1);
  assert.equal(asked.length, 3, "the one read anew is remembered again");
  snapshots.forget("o/r", 1);
  const holding: PromiseWithResolvers<void> = Promise.withResolvers();
  held = holding;
  const inFlight = bodyOf(1);
  await new Promise<void>((resolve) => setImmediate(resolve));
  snapshots.forget("o/r", 1);
  holding.resolve();
  await inFlight;
  held = null;
  body = "third";
  assert.equal(await bodyOf(1), "third");
});
