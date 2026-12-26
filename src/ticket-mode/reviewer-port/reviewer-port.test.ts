// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- herdr, git and the clock are all injected; the one process spawned is a node that loads the gate over a host file of the test's own
import { createSettledPool } from "../pool-settle/pool-settled-fixture.ts";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { reviewerOver } from "../../plugins/fakes/reviewer.ts";
import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import { REPO } from "../../project/project-identity.ts";
import { runActions, runStatus } from "../board-view/pull-status-and-notes.ts";
import { herdrName, ticketDirectory } from "../pool/pool.ts";
import { REVIEWER_LOGIN, isReviewerAuthor, replyAuthorsOf, reviewerLogin, takeReviewerApp, takeWorkersLogin, answerableReview, decisionVerdict, reviewVerdict, standingBlock, earlierBlock, earlierReviewWord, gateReviewJudge, loadReviewerGate, noReviewerMemory, readReviewerMemory, cloneKeyForRepository, reviewedRepositoriesOf, warmOrigins, reviewWordAt, writeReviewerMemory, realOriginRun, isReviewPostedAt } from "./reviewer-port.ts";
import type { ReviewerPort, ReviewerRef } from "./reviewer-port.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { enqueue } from "../queue/queue-entries-and-outcomes.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { resumeQueue } from "../queue/queue-transitions.ts";
import { parseTicketSettings } from "../settings/settings.ts";
import type { Ticket, TicketSource } from "../ticket-source/source.ts";
import { programStandIns } from "../pool/fixtures/program-stand-ins.test.support.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import type { Look, StartRefusal } from "./reviewer-memory-file.types.ts";
import type { CheckResult, CheckRunStub, Clock, CommitStatus, PullFixture, ReviewedEntry, ReviewInput, ReviewStub } from "./reviewer-port.types.ts";
import assert from "node:assert/strict";

const PR_URL = `https://github.com/${REPO}/pull/7`;
const ticket = (key: string) => ({ key, title: key, description: "", url: `https://linear.app/x/${key}`, branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "NBF", project: null, priority: 0 }) as Ticket;
/** The tracker a pool is built over by default: the tracker contract's in-memory fake, holding no ticket (A11-159). */
const source: TicketSource = createFakeTracker();
const at = (ms: number) => new Date(ms).toISOString();
const review = ({ login, state }: ReviewInput) => ({ author: { login }, state, commit: { oid: "h1" }, submittedAt: at(200) });

const GREEN = [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS" }];

/** A commit status as GitHub keeps it on a head: its id, its context, when it was written, and its description. */

/** The claim entries among a pull request's head `statuses`, in the order they were written. */
const claimEntriesOf = (statuses: readonly CommitStatus[]) =>
  statuses.filter((status) => status.context === "agent-org/review").map((status) => ({ id: status.id, description: status.description, created: Date.parse(status.created_at) }));

type Made = ReturnType<typeof setup>;

async function watchVerdictRun(reviews: unknown[]): Promise<Made> {
  const reviewer = fakePort();
  const gh = ghFor({ head: "h1", reviews });
  const made = await readyPrRun(gh, reviewer.port);
  made.fakeHerdr.calls.length = 0;
  await made.pool.watchFeedback();
  await roundStarted();
  return made;
}

/** A reviewer port that records each start and reports none live, so only the pool's own once-per-head memory stops a second start. */
function fakePort() {
  const starts: ReviewerRef[] = [];
  const port: ReviewerPort = {
    async start(ref) { starts.push(ref); return { label: "reviewer-7" }; },
    live: async () => false,
    close: async () => ({ state: "gone" }), retire: async () => ({ retired: true, report: null }), listedPulls: async () => [],
    settled: async () => "working", verdictFileOf: () => null, repostVerdict: async () => ({ posted: true }), reprompt: async () => ({ prompted: true }),
  };
  return { port, starts };
}

/**
 * NBF-1 run to a ready pull request: its worker wrote a `ready-pr` outcome and ended, with its transcript where a round would resume it.
 * @param github the fake code host the run's pull request is on
 * @param port the reviewer port the run is given
 */
async function readyPrRun(github: ReturnType<typeof ghFor>, port: ReviewerPort) {
  await loadReviewerGate();
  const made = setup(github, port);
  mkdirSync(join(made.root, "transcripts", "-Users-me-work"), { recursive: true });
  writeFileSync(join(made.root, "transcripts", "-Users-me-work", "session-t-nbf-1.jsonl"), "{}\n");
  await made.pool.tick();
  made.status.set(herdrName("NBF-1"), "idle");
  writeFileSync(join(ticketDirectory(made.settings, "NBF-1"), "outcome.json"), JSON.stringify({ kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url: PR_URL }] }));
  await made.pool.tick();
  made.status.delete(herdrName("NBF-1"));
  return made;
}

/**
 * GitHub as the reviewer's tests see it: the pull request `pr` describes, held by the code host (the fake) for every read of a pull request, and its head's commit statuses, which its claim
 * operations read and write (a write adds one written now, so a claim written through one port is read back through another). `head` is its commit, `reviews` its reviews as GitHub lists them, `outside` whether its author is outside the org, `checks` its checks (green by default), `state` its
 * state (open by default), `statuses` its head's commit statuses at the start, which the claims then add to. A test moves the pull request by changing `pr`'s other fields: each read holds it as it is then.
 */
function ghFor(pr: PullFixture) {
  const host = createFakeCodeHost("worker-bot");
  const statuses: CommitStatus[] = pr.statuses ?? [];
  const hold = (url: string): void => {
    const match = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(url);
    if (match === null) return;
    const checks = (pr.checks ?? GREEN) as CheckResult[];
    host.seedPull(match[1], Number(match[2]), {
      head: pr.head, state: (pr.state ?? "OPEN").toLowerCase() as "open" | "merged" | "closed", trust: pr.outside === true ? "outside" : "inside", settled: checks.every(({ conclusion }) => conclusion === "SUCCESS"),
      reviews: ((pr.reviews ?? []) as ReviewedEntry[]).map((r) => ({ author: r.author.login, state: r.state, commit: r.commit.oid, at: Date.parse(r.submittedAt) })),
    });
  };
  const codeHost: CodeHost = {
    ...host,
    readPullFeedback: (url, self, options) => { hold(url); return host.readPullFeedback(url, self, options); },
    readReviewState: (url) => { hold(url); return host.readReviewState(url); },
    readPullState: (url) => { hold(url); return host.readPullState(url); },
    readReviewClaims: async () => ({ entries: claimEntriesOf(statuses) }),
    writeReviewClaim: async ({ description }) => {
      statuses.push({ id: statuses.length + 1, context: "agent-org/review", created_at: new Date().toISOString(), description });
      return null;
    },
  };
  return { pr, codeHost };
}

const DEFAULT_TICKETS: Record<string, unknown> = { drafts: false, reviewer: "atomic" };

function setup(github: ReturnType<typeof ghFor>, port: ReviewerPort, tickets: Record<string, unknown> = DEFAULT_TICKETS) {
  const root = temporaryDirectory("ticket-reviewer-");
  const settings = parseTicketSettings({ clones: { "nbl-ui-netbox": "/repos/nbl-ui-netbox" }, stateDir: join(root, "state"), tickets });
  let queue: Queue = resumeQueue(enqueue(emptyQueue(1), [ticket("NBF-1")], { choice: { model: "sonnet", effort: "high" }, now: 0, planFirst: null }));
  const store = { get: () => queue, set: (next: Queue) => { queue = next; } };
  const status = new Map<string, string>();
  const fakeHerdr = herdr(status);
  const pool = createSettledPool(store, { settings, source, codeHost: github.codeHost, ...programStandIns(), hook: { node: "/node", bin: "/tool/src/bin.ts" }, herdr: fakeHerdr.run, hostFile: "/work/.agent-org/host.json", now: () => 100, load: () => ({ load: 1, cores: 14 }), transcriptsRoot: join(root, "transcripts"), wait: async () => {},
    pluginRecord: join(root, "no-plugin-record.json"), reviewer: reviewerOver(port) });
  const entry = (key: string) => queue.entries.find((queued) => queued.ticket.key === key)!;
  return { settings, pool, status, fakeHerdr, entry, root };
}

/** A herdr that opens workspaces and starts agents, and lists each label in `status` as a workspace. */
function herdr(status: Map<string, string>) {
  const calls: string[][] = [];
  let next = 0;
  const run = (arguments_: string[]) => {
    calls.push(arguments_);
    if (arguments_.includes("create")) {
      next += 1;
      return JSON.stringify({ result: { root_pane: { pane_id: `w${next}:p1` }, workspace: { workspace_id: `w${next}` } } });
    }
    if (arguments_.includes("agent") && arguments_.includes("list")) return JSON.stringify({ result: { agents: [...status].map(([label]) => ({ name: null, workspace_id: `w${label.replaceAll(/\D/g, "")}`, agent_session: { value: `session-${label}` } })) } });
    if (arguments_.includes("list")) return JSON.stringify({ result: { workspaces: [...status].map(([label, s]) => ({ label, workspace_id: `w${label.replaceAll(/\D/g, "")}`, agent_status: s })) } });
    return JSON.stringify({ type: "ok" });
  };
  return { run, calls };
}

/** Let the tick that a feedback round wakes, which `watchFeedback` does not wait for, start the round. */
const roundStarted = async () => { for (let i = 0; i < 50; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

function assertNoRound(made: Made, verdict: string): void {
  const run = made.entry("NBF-1");
  assert.equal(run.phase, "finished", `${verdict}: no round starts`);
  assert.equal(made.fakeHerdr.calls.some((arguments_) => arguments_.includes("start")), false, `${verdict}: no worker starts`);
}

function assertResumedRound(made: Made): void {
  const run = made.entry("NBF-1");
  assert.deepEqual([run.phase, run.rounds], ["running", 1]);
  assert.equal(run.feedback, `${REVIEWER_LOGIN} requested changes on ${PR_URL} at h1: fix what its review found, then push.`);
  const start = made.fakeHerdr.calls.find((arguments_) => arguments_.includes("start"))!;
  const tail = start.slice(start.indexOf("--") + 1);
  assert.deepEqual(tail.slice(tail.indexOf("--resume"), tail.indexOf("--resume") + 2), ["--resume", "session-t-nbf-1"], "the same worker's session");
  const brief = readFileSync(join(ticketDirectory(made.settings, "NBF-1"), "brief.md"), "utf8");
  assert.match(brief, /feedback round for NBF-1/);
}

test("a drafts-off run opens no draft and reaches the reviewer with no Approve", async () => {
  const reviewer = fakePort();
  const gh = ghFor({ head: "h1" });
  const made = await readyPrRun(gh, reviewer.port);
  const directory = ticketDirectory(made.settings, "NBF-1");
  const brief = readFileSync(join(directory, "brief.md"), "utf8");
  assert.ok(brief.includes("open ONE READY pull request"), "the worker is told to open a ready pull request");
  assert.equal(brief.includes("gh pr create --draft"), false, "no draft is named");
  assert.ok(existsSync(join(directory, "ready-run")), "the hook lets the worker open one ready");
  assert.equal(runStatus(made.entry("NBF-1")), "awaiting-review", "the run waits for review");
  assert.deepEqual(runActions(made.entry("NBF-1")), ["respond", "talk", "dismiss"], "there is no Approve; Respond answers its feedback (A11-154)");
  await made.pool.watchFeedback();
  assert.deepEqual(reviewer.starts, [{ pr: PR_URL, head: "h1" }], "the reviewer is started for the ready head");
  assert.deepEqual(runActions(made.entry("NBF-1")), ["respond", "talk", "dismiss"], "still no Approve once the reviewer is started");
});

test("the reviewer is started once per ready head: a second watch on the same head starts nothing, and a new head starts one", async () => {
  const reviewer = fakePort();
  const gh = ghFor({ head: "h1" });
  const made = await readyPrRun(gh, reviewer.port);
  await made.pool.watchFeedback();
  await made.pool.watchFeedback();
  assert.deepEqual(reviewer.starts.map((ref) => ref.head), ["h1"], "the same head is not started again");
  gh.pr.head = "h2";
  await made.pool.watchFeedback();
  assert.deepEqual(reviewer.starts.map((ref) => ref.head), ["h1", "h2"], "a new head is started");
});

test("a not-convinced verdict resumes the same worker for a round with the reviewer's line, and a convinced one starts no round", async () => {
  const cases: [string, unknown[], boolean][] = [
    ["changes requested", [review({ login: REVIEWER_LOGIN, state: "CHANGES_REQUESTED" })], true],
    ["approved", [review({ login: REVIEWER_LOGIN, state: "APPROVED" })], false],
    ["no verdict yet", [], false],
  ];
  for (const [verdict, reviews, resumes] of cases) {
    const made = await watchVerdictRun(reviews);
    if (resumes) assertResumedRound(made);
    else assertNoRound(made, verdict);
  }
});

test("the re-posts a pool remembers are kept on disk, and a memory file from before them reads with none", () => {
  const path = join(temporaryDirectory("reviewer-memory-"), "reviewers.json");
  const memory = { heads: new Map([["reviewer-7", "h1"]]), started: new Set([`${PR_URL}@h1`]), resumed: new Set<string>(),
    reposts: new Map([[`${PR_URL}@h1`, { attempts: 2, reason: "no key" }]]), rereviewed: new Set([`${PR_URL}@h1`]), seen: new Map<string, number>(), unclaimed: new Map<string, string>(), looks: new Map<string, Look>(), refusals: new Map<string, StartRefusal>(), carried: new Map(), starts: [] };
  writeReviewerMemory(path, memory);
  assert.deepEqual(readReviewerMemory(path), { memory, unreadable: false });
  writeFileSync(path, JSON.stringify({ heads: {}, started: [], resumed: [] }));
  assert.deepEqual(readReviewerMemory(path), { memory: { heads: new Map(), started: new Set(), resumed: new Set(), reposts: new Map(), rereviewed: new Set(), seen: new Map(), unclaimed: new Map(), looks: new Map(), refusals: new Map(), carried: new Map(), starts: [] }, unreadable: false });
  writeFileSync(path, JSON.stringify({ heads: {}, started: [], resumed: [], reposts: { k: { attempts: "two" } } }));
  assert.equal(readReviewerMemory(path).unreadable, true, "a malformed count is unreadable, never read as nothing remembered");
});

test("A11-156: the heads a reply earned a re-review of are kept on disk, a file from before them reads with none, and a malformed list is unreadable", () => {
  const path = join(temporaryDirectory("reviewer-memory-"), "reviewers.json");
  const memory = { heads: new Map<string, string>(), started: new Set<string>(), resumed: new Set<string>(), reposts: new Map(), rereviewed: new Set([`${PR_URL}@h1`]), seen: new Map<string, number>(), unclaimed: new Map<string, string>(), looks: new Map<string, Look>(), refusals: new Map<string, StartRefusal>(), carried: new Map(), starts: [] };
  writeReviewerMemory(path, memory);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")).rereviewed, [`${PR_URL}@h1`], "written beside started and resumed");
  assert.deepEqual(readReviewerMemory(path), { memory, unreadable: false }, "and read back");
  writeReviewerMemory(path, { ...memory, rereviewed: new Set() });
  assert.equal("rereviewed" in JSON.parse(readFileSync(path, "utf8")), false, "a pool that re-reviewed nothing writes the file it always wrote");
  writeFileSync(path, JSON.stringify({ heads: {}, started: [], resumed: [] }));
  assert.deepEqual([...readReviewerMemory(path).memory.rereviewed], [], "a file without the key reads as an empty set");
  writeFileSync(path, JSON.stringify({ heads: {}, started: [], resumed: [], rereviewed: "h1" }));
  assert.equal(readReviewerMemory(path).unreadable, true, "a list that is not strings is unreadable, never read as nothing remembered");
});

test("A11-172: the instances seen and the starts made without a claim are kept on disk, written only when there are some, and a bad entry is left out without forgetting the started heads", () => {
  const path = join(temporaryDirectory("reviewer-memory-"), "reviewers.json");
  const memory = { heads: new Map<string, string>(), started: new Set([`${PR_URL}@h1`]), resumed: new Set<string>(), reposts: new Map(), rereviewed: new Set<string>(),
    seen: new Map([["laptop", 1_800_000_000_000]]), unclaimed: new Map([[`${PR_URL}@h1`, "gh: Resource not accessible by integration (HTTP 403)"]]), looks: new Map<string, Look>(), refusals: new Map<string, StartRefusal>(), carried: new Map(), starts: [] };
  writeReviewerMemory(path, memory);
  assert.deepEqual(readReviewerMemory(path), { memory, unreadable: false }, "written and read back");
  writeReviewerMemory(path, { ...memory, seen: new Map(), unclaimed: new Map(), looks: new Map() });
  const bare = JSON.parse(readFileSync(path, "utf8"));
  assert.equal("seen" in bare || "unclaimed" in bare, false, "a pool that saw no other instance and started every reviewer with its claim writes the file it always wrote");
  writeFileSync(path, JSON.stringify({ heads: {}, started: [`${PR_URL}@h1`], resumed: [], seen: { laptop: 5, tablet: "soon", phone: null }, unclaimed: { a: "why", b: 3 } }));
  const lenient = readReviewerMemory(path);
  assert.equal(lenient.unreadable, false, "a bad entry is not a reason to forget every started head, which is what keeps one from starting twice");
  assert.deepEqual([[...lenient.memory.started], [...lenient.memory.seen], [...lenient.memory.unclaimed]], [[`${PR_URL}@h1`], [["laptop", 5]], [["a", "why"]]]);
  writeFileSync(path, JSON.stringify({ heads: {}, started: [], resumed: [], seen: ["laptop"], unclaimed: "x" }));
  assert.deepEqual([...readReviewerMemory(path).memory.seen, ...readReviewerMemory(path).memory.unclaimed], [], "and a field that is not an object is left out whole");
});

test("A11-235: the look each head's newest start had is kept on disk, written only when there are some, a file from before it reads with none, and a bad look is left out without forgetting the started heads", () => {
  const path = join(temporaryDirectory("reviewer-memory-"), "reviewers.json");
  const memory = { heads: new Map<string, string>(), started: new Set([`${PR_URL}@h1`]), resumed: new Set<string>(), reposts: new Map(), rereviewed: new Set<string>(), seen: new Map<string, number>(), unclaimed: new Map<string, string>(),
    looks: new Map<string, Look>([[`${PR_URL}@h1`, { at: 1_800_000_000_000, body: "## Region\n\nplugins/github" }]]), refusals: new Map<string, StartRefusal>(), carried: new Map(), starts: [] };
  writeReviewerMemory(path, memory);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")).looks, { [`${PR_URL}@h1`]: { at: 1_800_000_000_000, body: "## Region\n\nplugins/github" } }, "written beside started");
  assert.deepEqual(readReviewerMemory(path), { memory, unreadable: false }, "and read back");
  writeReviewerMemory(path, { ...memory, looks: new Map() });
  assert.equal("looks" in JSON.parse(readFileSync(path, "utf8")), false, "a pool that started nothing writes the file it always wrote");
  writeFileSync(path, JSON.stringify({ heads: {}, started: [`${PR_URL}@h1`], resumed: [] }));
  assert.deepEqual([...readReviewerMemory(path).memory.looks], [], "a file from before looks reads as none");
  writeFileSync(path, JSON.stringify({ heads: {}, started: [`${PR_URL}@h1`], resumed: [], looks: { a: { at: 5, body: "b" }, b: { at: "soon", body: "b" }, c: { at: 6 }, d: null } }));
  const lenient = readReviewerMemory(path);
  assert.equal(lenient.unreadable, false, "a bad look is not a reason to forget every started head");
  assert.deepEqual([[...lenient.memory.started], [...lenient.memory.looks]], [[`${PR_URL}@h1`], [["a", { at: 5, body: "b" }]]]);
  writeFileSync(path, JSON.stringify({ heads: {}, started: [], resumed: [], looks: ["x"] }));
  assert.deepEqual([...readReviewerMemory(path).memory.looks], [], "and a field that is not an object is left out whole");
});

const reviewOf = (review: ReviewStub) => ({ author: review.author ?? REVIEWER_LOGIN, state: review.state, commit: review.commit, at: review.at });

test("A11-119: the reviewer's word on a head, and the newest word on an earlier one, read off its reviews only", () => {
  const reviews = [reviewOf({ state: "CHANGES_REQUESTED", commit: "68bd2e8d", at: 1 }), reviewOf({ state: "APPROVED", commit: "68bd2e8d", at: 3, author: "a-person" }), reviewOf({ state: "COMMENTED", commit: "91bf0677", at: 4 }), reviewOf({ state: "DISMISSED", commit: "91bf0677", at: 2 })];
  assert.equal(reviewWordAt(reviews, "91bf0677"), "dismissed", "a comment is no verdict, the dismissal is the newest verdict on that head");
  assert.equal(reviewWordAt(reviews, "68bd2e8d"), "changes requested", "a person's approval is not the reviewer's");
  assert.equal(reviewWordAt(reviews, "abcdef12"), null);
  assert.deepEqual(earlierReviewWord(reviews, "91bf0677"), { head: "68bd2e8d", word: "changes requested" });
  assert.deepEqual(earlierReviewWord(reviews, "68bd2e8d"), { head: "91bf0677", word: "dismissed" }, "the newest on any other head");
  assert.equal(earlierReviewWord([reviewOf({ state: "CHANGES_REQUESTED", commit: "68bd2e8d", at: 1 })], "68bd2e8d"), null, "a head is never earlier than itself");
});

test("A11-160: the gate judges a pull request for the code host plugin: the fields the reviewer reads by, who is the org's own, and whether the checks settled, as the gate decides each", async () => {
  await loadReviewerGate();
  const judge = gateReviewJudge();
  assert.equal(judge.fields, "headRefOid,reviews,author,isCrossRepository,isDraft,statusCheckRollup,body", "the fields the gate's own reader asks for");
  assert.equal(judge.trustOf({ isCrossRepository: true, author: { login: "worker-bot" } }), "outside", "a fork is outside whoever its author is");
  assert.equal(judge.trustOf({ isCrossRepository: false, author: { login: "a-stranger-nobody-declared" } }), "outside", "an author the host does not declare is outside");
  assert.equal(judge.trustOf({ isCrossRepository: false, author: { login: "dependabot[bot]" } }), "inside", "a login the gate trusts by name is inside");
  assert.equal(judge.settledOf({ statusCheckRollup: GREEN }, null), true);
  assert.equal(judge.settledOf({ statusCheckRollup: [{ name: "gate", status: "IN_PROGRESS", conclusion: null }] }, null), false, "a pending check has not settled");
  assert.equal(judge.settledOf({ statusCheckRollup: [] }, null), false, "no check at all is not settled green");
});

const checkRun = (check: CheckRunStub) =>
  ({ name: check.name, status: check.conclusion === null ? "IN_PROGRESS" : "COMPLETED", conclusion: check.conclusion, startedAt: `2026-10-27T02:${check.minute}:00Z`, completedAt: check.conclusion === null ? null : `2026-10-27T02:${check.minute}:30Z`, detailsUrl: `https://github.com/o/r/actions/runs/${check.runId}/job/1` });

test("A11-340: a cancelled run of a check is a duplicate while the check has another run, and decides nothing then; a check with only cancelled runs, or another run still going or red, is not settled", async () => {
  await loadReviewerGate();
  const judge = gateReviewJudge();
  const settled = (...rollup: unknown[]) => judge.settledOf({ statusCheckRollup: rollup }, null);
  assert.equal(settled(checkRun({ name: "gate", conclusion: "SUCCESS", runId: 200, minute: 26 }), checkRun({ name: "gate", conclusion: "CANCELLED", runId: 201, minute: 27 })), true, "a cancelled duplicate that is newer by run id and by time");
  assert.equal(settled(checkRun({ name: "gate", conclusion: "CANCELLED", runId: 201, minute: 27 }), checkRun({ name: "gate", conclusion: "SUCCESS", runId: 200, minute: 26 })), true, "whatever the order the rollup lists them in");
  assert.equal(settled(checkRun({ name: "gate", conclusion: "SUCCESS", runId: 200, minute: 26 }), checkRun({ name: "gate", conclusion: "CANCELLED", runId: 199, minute: 27 })), true, "and one from the superseded push");
  assert.equal(settled(checkRun({ name: "gate", conclusion: "CANCELLED", runId: 201, minute: 27 })), false, "a check whose only run was cancelled has not passed");
  assert.equal(settled(checkRun({ name: "gate", conclusion: "CANCELLED", runId: 199, minute: 25 }), checkRun({ name: "gate", conclusion: null, runId: 200, minute: 26 })), false, "the run that replaced the cancelled one is still going");
  assert.equal(settled(checkRun({ name: "gate", conclusion: "CANCELLED", runId: 199, minute: 25 }), checkRun({ name: "gate", conclusion: "FAILURE", runId: 200, minute: 26 })), false, "or it failed");
  assert.equal(settled(checkRun({ name: "gate", conclusion: "SUCCESS", runId: 200, minute: 26 }), checkRun({ name: "python", conclusion: "CANCELLED", runId: 201, minute: 27 })), false, "a cancelled run of one check is no pass for another");
  assert.equal(settled(checkRun({ name: "gate", conclusion: "CANCELLED", runId: 201, minute: 27 }), { context: "gate", state: "SUCCESS" }), false, "a commit status is known by its context, and is no other run of a check run's name");
  assert.equal(judge.settledOf({ statusCheckRollup: [checkRun({ name: "gate", conclusion: "SUCCESS", runId: 200, minute: 26 }), checkRun({ name: "gate", conclusion: "CANCELLED", runId: 201, minute: 27 }), checkRun({ name: "python", conclusion: "CANCELLED", runId: 202, minute: 27 })] }, ["gate"]), true, "only the required checks count, with the duplicate set aside");
});

test("A11-360: the repositories the pool sweeps are the clones' real repositories, so a clone behind an alias key sweeps `.github` and never `a11ign/github`", async () => {
  await loadReviewerGate();
  const remotes: Record<string, string> = { "/c/dotgithub": "https://github.com/a11ign/.github.git", "/c/site": "git@github.com:a11ign/a11ign.github.io.git" };
  const listed = reviewedRepositoriesOf({ lab: "/c/lab", github: "/c/dotgithub", site: "/c/site", gone: "/c/gone" }, (path) => remotes[path]);
  assert.ok(listed.includes("a11ign/.github"), "the alias's clone is swept under its remote's repository");
  assert.ok(listed.includes("a11ign/a11ign.github.io"), "a dotted name behind a plain alias too");
  assert.ok(listed.includes("a11ign/lab"), "a declared key keeps its declared repository");
  assert.deepEqual(listed.filter((repository) => ["a11ign/github", "a11ign/site"].includes(repository)), [], "no repository is made from an alias key whose clone says what it is");
  assert.ok(listed.includes("a11ign/gone"), "a clone whose remote cannot be read is listed under its key, as a repository name");
});

test("A11-360: cloneKeyForRepository names the key a repository's clone is listed under, and the reader warmOrigins answers keeps a read origin for a while and says nothing for a path that is no clone", async () => {
  await loadReviewerGate();
  const remotes: Record<string, string> = { "/c/dotgithub": "https://github.com/a11ign/.github.git" };
  assert.equal(cloneKeyForRepository({ lab: "/c/lab", github: "/c/dotgithub" }, "a11ign/.github", (path) => remotes[path]), "github");
  assert.equal(cloneKeyForRepository({ lab: "/c/lab", github: "/c/dotgithub" }, "a11ign/missing", (path) => remotes[path]), undefined);
  const clone = temporaryDirectory("origin-of-");
  const git = (...arguments_: string[]) => execFileSync("git", ["-C", clone, ...arguments_], { encoding: "utf8", env: sandboxGitEnvironment() });
  git("init", "-q");
  git("remote", "add", "origin", "git@github.com:a11ign/.github.git");
  let clock = 1_000;
  let origin = await warmOrigins({ github: clone }, realOriginRun, () => clock);
  assert.equal(origin(clone), "git@github.com:a11ign/.github.git", "a warmed clone's origin is read");
  assert.equal(origin(join(clone, "never-warmed")), undefined, "a clone no warming asked about has no origin: the reader spawns nothing (A11-433)");
  git("remote", "set-url", "origin", "git@github.com:a11ign/lab.git");
  origin = await warmOrigins({ github: clone }, realOriginRun, () => clock);
  assert.equal(origin(clone), "git@github.com:a11ign/.github.git", "the answer is kept, so the sweeps do not spawn git every time");
  clock += 400_000;
  assert.equal(origin(clone), "git@github.com:a11ign/.github.git", "an old answer is still the last one read until the clones are warmed again");
  origin = await warmOrigins({ github: clone }, realOriginRun, () => clock);
  assert.equal(origin(clone), "git@github.com:a11ign/lab.git", "and read again once it is old");
  const gone = join(clone, "no-such-clone");
  origin = await warmOrigins({ gone }, realOriginRun, () => clock);
  assert.equal(origin(gone), undefined, "a path that is no clone has no origin");
});

async function warmCutOff(clone: string, now: Clock, path: string | undefined) {
  try {
    return await warmOrigins({ lab: clone }, realOriginRun, now);
  } finally {
    process.env.PATH = path;
  }
}

test("HEY-303: a git that is cut off reading a clone's origin leaves the origin read before, so the repository is still served", async () => {
  const clone = temporaryDirectory("origin-cut-off-");
  execFileSync("git", ["-C", clone, "init", "-q"], { env: sandboxGitEnvironment() });
  execFileSync("git", ["-C", clone, "remote", "add", "origin", "git@github.com:a11ign/lab.git"], { env: sandboxGitEnvironment() });
  let clock = 1_000;
  await warmOrigins({ lab: clone }, realOriginRun, () => clock);
  const shim = temporaryDirectory("git-cut-off-");
  writeFileSync(join(shim, "git"), "#!/bin/sh\nkill -9 $$\n", { mode: 0o755 });
  const path = process.env.PATH;
  process.env.PATH = `${shim}:${path}`;
  clock += 400_000;
  const origin = await warmCutOff(clone, () => clock, path);
  assert.equal(origin(clone), "git@github.com:a11ign/lab.git");
});

test("A11-482: an approval carried to a head is kept on disk with when the arm bot was asked, and a carried entry of the wrong shape is left out", () => {
  const path = join(temporaryDirectory("reviewer-memory-carried-"), "reviewers.json");
  const memory = noReviewerMemory();
  memory.carried.set(`${PR_URL}@h2`, { from: "h1", review: `${PR_URL}#review-1`, at: 5, asked: 6 });
  writeReviewerMemory(path, memory);
  assert.deepEqual(readReviewerMemory(path).memory.carried, memory.carried);
  writeFileSync(path, JSON.stringify({ heads: {}, started: [], resumed: [], carried: { [`${PR_URL}@h3`]: { from: 7 } } }));
  const read = readReviewerMemory(path);
  assert.equal(read.unreadable, false, "a malformed carry does not cost the started heads");
  assert.equal(read.memory.carried.size, 0);
});

test("HEY-82: the reviewer's `needs a decision` comment is its posted verdict on the head, until a later approval or block takes its place", () => {
  const review = (state: string, at: number, body = "") => ({ author: REVIEWER_LOGIN, state, commit: "h1", at, body });
  const asks = review("COMMENTED", 2, "**Review of #7 at `a1b2c3d4`, by r: needs a decision**");
  assert.equal(decisionVerdict([asks], "h1"), asks);
  assert.equal(reviewVerdict([asks, review("COMMENTED", 3, "a note")], "h1"), "needs-decision", "a later comment that is no verdict does not take its place");
  assert.equal(isReviewPostedAt([asks], "h1"), true);
  assert.equal(reviewWordAt([asks], "h1"), "needs a decision");
  assert.deepEqual(earlierReviewWord([asks], "h2"), { head: "h1", word: "needs a decision" });
  assert.equal(decisionVerdict([asks, review("APPROVED", 3)], "h1"), null);
  assert.equal(reviewVerdict([asks, review("CHANGES_REQUESTED", 3)], "h1"), "not-convinced");
  assert.equal(standingBlock([asks], "h1"), null, "it blocks nothing");
  assert.equal(answerableReview([asks], "h1"), asks, "and is still something a reply may answer");
  assert.equal(isReviewPostedAt([review("COMMENTED", 1, "a note")], "h1"), false);
  assert.equal(reviewVerdict([{ author: REVIEWER_LOGIN, state: "COMMENTED", commit: "h1", at: 1 }], "h1"), null, "a host that gives no text reads no such verdict");
});

const APP = { appId: "1", keyPath: "/scratch/reviewer.pem", slug: "atomaut-reviewer" };

test("HEY-100: the declared reviewer App's account is the reviewer, in every spelling GitHub gives it, and no other account is", async () => {
  await loadReviewerGate();
  takeReviewerApp({ app: APP });
  for (const login of ["atomaut-reviewer", "atomaut-reviewer[bot]", "app/atomaut-reviewer", "Atomaut-Reviewer"]) assert.equal(isReviewerAuthor(login), true, login);
  for (const login of ["a11ign-reviewer", "atomaut-reviewer-2", "atomaut-workers", ""]) assert.equal(isReviewerAuthor(login), false, login);

  const asks = { author: APP.slug, state: "COMMENTED", commit: "h1", at: 2, body: "**Review of #7 at `a1b2c3d4`, by r: needs a decision**" };
  assert.equal(isReviewPostedAt([asks], "h1"), true);
  assert.equal(decisionVerdict([asks], "h1"), asks);
  assert.equal(reviewWordAt([asks], "h1"), "needs a decision");
  assert.equal(replyAuthorsOf(APP.slug).includes(APP.slug), false, "the reviewer's own comment is never a reply to its review");
  takeReviewerApp({ app: null });
});

for (const [which, app] of [["no App", { app: null }], ["an App with no slug", { app: { appId: "1", keyPath: "/k" } }], ["a declaration that cannot be read", { unknown: "gone" }]] as const) {
  test(`HEY-100: with ${which}, the reviewer is still ${REVIEWER_LOGIN}`, async () => {
    await loadReviewerGate();
    takeReviewerApp({ app: APP });
    takeReviewerApp(app);
    assert.equal(reviewerLogin(), REVIEWER_LOGIN);
    assert.equal(isReviewerAuthor(REVIEWER_LOGIN), true);
    assert.equal(isReviewerAuthor(APP.slug), false);
  });
}

test("HEY-100: loading the gate takes the reviewer's login from the App the host declares", () => {
  const host = JSON.parse(readFileSync(process.env.ATOMAUT_HOST ?? "", "utf8")) as Record<string, unknown>;
  const path = join(temporaryDirectory("reviewer-app-host-"), "host.json");
  writeFileSync(path, JSON.stringify({ ...host, github: { identity: { reviewer: { mode: "github-apps", ...APP } } } }));
  const script = `const port = await import(${JSON.stringify(new URL("./reviewer-port.ts", import.meta.url).href)}); await port.loadReviewerGate(); process.stdout.write(port.reviewerLogin());`;
  const printed = execFileSync(process.execPath, ["--input-type=module", "-e", script], { env: { ...process.env, ATOMAUT_HOST: path }, encoding: "utf8" });
  assert.equal(printed, APP.slug);
});

test("HEY-245: the workers' App counts as a reply author, beside the board's own account and not the reviewer", async () => {
  await loadReviewerGate();
  takeReviewerApp({ app: APP });
  takeWorkersLogin("x-workers[bot]");
  const authors = replyAuthorsOf("x-scheduler[bot]");
  assert.equal(authors.includes("x-workers[bot]"), true);
  assert.equal(authors.includes("x-scheduler[bot]"), true);
  assert.equal(authors.includes(APP.slug), false);
  takeWorkersLogin(null);
  assert.equal(replyAuthorsOf("x-scheduler[bot]").includes("x-workers[bot]"), false);
  takeReviewerApp({ app: null });
});

/** A GitHub App the host declares under `slug`, as its identity block holds one. */
const declaredApp = (slug: string) => ({ mode: "github-apps", appId: "1", keyPath: `/scratch/${slug}.pem`, slug });

test("HEY-245: loading the gate takes the workers' login from the App the host declares, with a scheduler, workers and reviewer that are three Apps", () => {
  const host = JSON.parse(readFileSync(process.env.ATOMAUT_HOST ?? "", "utf8")) as Record<string, unknown>;
  const path = join(temporaryDirectory("workers-app-host-"), "host.json");
  writeFileSync(path, JSON.stringify({ ...host, github: { identity: { scheduler: declaredApp("x-scheduler"), workers: declaredApp("x-workers"), reviewer: declaredApp("x-reviewer") } } }));
  const script = `const port = await import(${JSON.stringify(new URL("./reviewer-port.ts", import.meta.url).href)}); await port.loadReviewerGate(); process.stdout.write(JSON.stringify(port.replyAuthorsOf("x-scheduler[bot]")));`;
  const printed = JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", script], { env: { ...process.env, ATOMAUT_HOST: path }, encoding: "utf8" })) as string[];
  assert.equal(printed.includes("x-workers[bot]"), true, printed.join(","));
  assert.equal(printed.includes("x-reviewer[bot]"), false);
});

const reviewAs = (state: string, commit: string, minute: number) => ({ author: REVIEWER_LOGIN, state, commit, at: minute, body: "" });

test("HEY-250: the block at an earlier commit is the reviewer's newest review that is not a comment, when it asked for changes and the head has none of its own", () => {
  const block = reviewAs("CHANGES_REQUESTED", "h1", 1);
  assert.equal(earlierBlock([block], "h2"), block);
  assert.equal(earlierBlock([block, reviewAs("COMMENTED", "h2", 2)], "h2"), block, "a comment rules nothing");
  assert.equal(earlierBlock([block, { ...reviewAs("APPROVED", "h2", 2), author: "someone" }], "h2"), block, "another account is no reviewer");
  assert.equal(earlierBlock([block], "h1"), null, "a review is posted at the head");
  for (const state of ["APPROVED", "DISMISSED"]) assert.equal(earlierBlock([block, reviewAs(state, "h1b", 2)], "h2"), null, state);
  assert.equal(earlierBlock([], "h2"), null);
});

test("HEY-250: a look keeps the commit its verdict was refused over, and one where that is no text is left out", () => {
  const path = join(temporaryDirectory("refused-over-"), "reviewers.json");
  const memory = noReviewerMemory();
  memory.looks.set("u@h2", { at: 1, body: "", refusedOver: "h1" });
  writeReviewerMemory(path, memory);
  assert.equal(readReviewerMemory(path).memory.looks.get("u@h2")?.refusedOver, "h1");
  memory.looks.set("u@h2", { at: 1, body: "", refusedOver: 1 as unknown as string });
  writeReviewerMemory(path, memory);
  assert.equal(readReviewerMemory(path).memory.looks.get("u@h2"), undefined);
});

test("HEY-275: a blocked review is kept on disk with what it says, and a malformed one is unreadable", () => {
  const path = join(temporaryDirectory("reviewer-memory-"), "reviewers.json");
  const blocked = { fault: "acceptance", command: "pnpm test", reason: "It needs a server.", at: 5, asked: 6 } as const;
  const memory = { ...noReviewerMemory(), reposts: new Map([[`${PR_URL}@h1`, { attempts: 0, blocked }]]) };
  writeReviewerMemory(path, memory);
  assert.deepEqual(readReviewerMemory(path), { memory, unreadable: false });
  for (const broken of [{ fault: "worker" }, { reason: 7 }, { at: "5" }, { asked: "6" }]) {
    writeFileSync(path, JSON.stringify({ heads: {}, started: [], resumed: [], reposts: { k: { attempts: 0, blocked: { ...blocked, ...broken } } } }));
    assert.equal(readReviewerMemory(path).unreadable, true, JSON.stringify(broken));
  }
});
