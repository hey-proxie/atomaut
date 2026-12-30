import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../src/lib/present.ts";
import { temporaryDirectory } from "../../src/lib/temporary-fixture.ts";
import type { TicketSource } from "../../src/plugins/contracts/tracker.types.ts";
import { createFakeCodeHost } from "../../src/plugins/fakes/code-host.ts";
import { reviewerOver } from "../../src/plugins/fakes/reviewer.ts";
import { createFakeTracker } from "../../src/plugins/fakes/tracker.ts";
import { reviewingHelpers } from "../../src/plugins/handed-to-plugins/reviewing-helpers.ts";
import { REPO } from "../../src/project/project-identity.ts";
import { pullReviewText } from "../../src/ticket-mode/board-view/pull-reviews/pull-review-state.ts";
import { programStandIns } from "../../src/ticket-mode/pool/fixtures/program-stand-ins.test.support.ts";
import { newPoolContext } from "../../src/ticket-mode/pool/pool-context.ts";
import type { PoolContext } from "../../src/ticket-mode/pool/pool-context.types.ts";
import { claimWarningOf } from "../../src/ticket-mode/pool-reviewers/pool-reviewers/board-lines.ts";
import { reviewNewHeads } from "../../src/ticket-mode/pool-reviewers/pool-reviewers/new-head-sweep.ts";
import { emptyQueue } from "../../src/ticket-mode/queue-store/queue.ts";
import { reviewOnDemand } from "../../src/ticket-mode/review-command.ts";
import { loadReviewerGate, readReviewerMemory, reviewerMemoryPath, writeReviewerMemory } from "../../src/ticket-mode/reviewer-port/reviewer-port.ts";
import { parseTicketSettings } from "../../src/ticket-mode/settings/settings-parse.ts";
import { claimDescriptionOf, REVIEW_LEASE_MINUTES } from "../../src/ticket-port/review-claim.ts";
import type { LogAct } from "./index.types.ts";
import { atomicReviewerPort as portOver } from "./port.ts";
import { answeredReviewDiff } from "./review-diff.test.support.ts";
import type { ClockTime, GithubOptions, GithubStatus, LaggingPoolOptions, RefusedPoolOptions, RestoreLog, TwoPoolsPortOptions } from "./two-pools.types.ts";

const PR_URL = `https://github.com/${REPO}/pull/7`;
const HEAD = "h1";
/** The head of the pull request a second instance, `RIVAL`, holds in the tests of a refused claim (A11-172). */
const OTHER_HEAD = "h8";
const RIVAL = "pool-rival";
const FORBIDDEN = "Resource not accessible by integration";
const LEASE = REVIEW_LEASE_MINUTES * 60_000;
/** The tracker a pool is built over by default: the tracker contract's in-memory fake, holding no ticket (A11-159). */
const source: TicketSource = createFakeTracker();
const store = { get: () => emptyQueue(1), set: () => {} };

/**
 * Two instances' pools on one GitHub, one herdr, and one clock that starts at a fixed time, with the spawns each pool's reviewer makes.
 * @param root the directory each instance keeps its state under
 */
function twoPoolsOf(root: string) {
  const clock = { now: Date.UTC(2026, 9, 20, 12) };
  const github = githubOf(clock);
  const status = new Map<string, string>();
  const spawns: string[] = [];
  const pool = (instance: string) => poolOf({ instance, github, status, spawns, clock, root });
  return { clock, github, status, spawns, poolA: pool("pool-a"), poolB: pool("pool-b") };
}

/**
 * One fake GitHub for every pool: a pull request on `REPO` at `HEAD` with green checks, as the code host holds it (the fake), and the statuses on each head, which its claim operations read and write.
 * A status is written at the clock's time, and read back among the entries under the claim's context, except by the first `hideForReads` reads after it, as GitHub answers a read made a moment after a write (HEY-337). `refuse` makes the write of a status fail as
 * GitHub's 403 does for an App with no "Commit statuses" permission (A11-172); `rival` puts a second pull request first in the sweep, at head `OTHER_HEAD`, with a live claim of `RIVAL`. The rival's claim is stamped at the clock's time, so it expires with the lease like any claim.
 * @param clock the clock whose time stamps each status
 * @param clock.now the time each status is stamped with, in ms
 * @param given the options: whether a rival holds a second pull request
 * @param given.rival true for the second pull request, held by `RIVAL`
 */
function githubOf(clock: ClockTime, { rival = false }: GithubOptions = {}) {
  const statuses: GithubStatus[] = [];
  const state = { refuse: null as string | null, hideForReads: 0, writes: [] as string[] };
  const host = createFakeCodeHost();
  if (rival) {
    host.seedPull(REPO, 8, { head: OTHER_HEAD, settled: true, trust: "inside" });
    statuses.push({ id: 1, sha: OTHER_HEAD, context: "agent-org/review", created_at: new Date(clock.now).toISOString(), description: claimDescriptionOf({ instance: RIVAL, now: clock.now }) });
  }
  host.seedPull(REPO, 7, { head: HEAD, settled: true, trust: "inside" });
  host.readReviewClaims = async (_repository, head) => {
    const listed = statuses.filter((status) => status.sha === head && status.context === "agent-org/review");
    const entries = listed.filter((status) => !status.hiddenReads).map((status) => ({ id: status.id, description: status.description, created: Date.parse(status.created_at) }));
    for (const status of listed) if (status.hiddenReads) status.hiddenReads -= 1;
    return { entries };
  };
  host.writeReviewClaim = async ({ head, description }) => {
    state.writes.push(`${head}: ${description}`);
    if (state.refuse !== null) return `gh: ${state.refuse} (HTTP 403)`;
    statuses.push({ id: statuses.length + 1, sha: head, context: "agent-org/review", created_at: new Date(clock.now).toISOString(), description, hiddenReads: state.hideForReads });
    return null;
  };
  for (const other of ["a11ign/control", "a11ign/plugin", "a11ign/nbl-ui-netbox"]) host.seedRepository(other);
  return { statuses, host, state };
}

/**
 * One instance's pool on the shared GitHub and herdr: its own memory, its own name, and a reviewer port that starts into the shared herdr and counts starts. Each wait the port asks for is put in `waited` and ends at once.
 * The instances seen are one record, shared by the port that records them and the pool that writes them, as the server wires them.
 * @param given the pool's options, named below
 * @param given.instance the instance name the pool claims as
 * @param given.github the fake GitHub every pool shares
 * @param given.status the running agents by label, with their status, which herdr lists
 * @param given.spawns the session of each reviewer started, in order
 * @param given.clock the clock whose time the pool reads
 * @param given.clock.now the time the pool reads, in ms
 * @param given.root the directory each instance's state is kept under
 * @param given.refuseSpawn the refusal the spawn answers with, when the reviewer must not start
 * @param given.waited where each wait the port asks for is recorded, in ms
 */
function poolOf({ instance, github, status, spawns, clock, root, refuseSpawn, waited = [] }: {
  instance: string; github: ReturnType<typeof githubOf>; status: Map<string, string>; spawns: string[]; clock: { now: number }; root: string;
  refuseSpawn?: string;
  waited?: number[];
}): PoolContext {
  const settings = parseTicketSettings({ clones: { "nbl-ui-netbox": "/repos/nbl-ui-netbox" }, stateDir: join(root, instance), tickets: { drafts: false, reviewer: "atomic", instance } });
  const seen = new Map<string, number>();
  const heads = new Map<string, string>();
  const reviewerPort = atomicReviewerPort({ session: "tickets", instance, seen, heads, run: herdrOf(status), codeHost: github.host, mint: async () => null,
    clones: settings.clones, now: () => clock.now, sleep: async (ms) => { waited.push(ms); }, checkout: async () => ({ path: "/work/pr-7", head: HEAD }),
    spawn: async (order) => {
      if (refuseSpawn !== undefined) return { refusal: refuseSpawn };
      spawns.push(order.session);
      status.set(order.session, "working");
      return { label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } };
    } });
  return newPoolContext(store, { settings, source, codeHost: github.host, ...programStandIns(), hook: { node: "/node", bin: "/tool/src/bin.ts" }, herdr: herdrOf(status), now: () => clock.now, reviewer: reviewerOver(reviewerPort), reviewerSeen: seen, reviewerHeads: heads });
}

/**
 * The port a board makes: over the real helpers of core, with the board's collaborators these options name.
 * @param given the board's options, and the collaborators the port takes as seams
 * @param given.session the herdr session the board's agents run in
 * @param given.run runs a herdr command and returns what it prints
 * @param given.codeHost the fake code host the board reads and writes on
 * @param given.clones the checkout path of each repository, by name
 * @param given.instance the name of this instance
 * @param given.seen the record of other instances seen, shared with the pool
 * @param given.heads the record of each reviewer's start, shared with the pool
 * @param given.seams the other collaborators: the clock, the wait, the checkout, the spawn and the mint
 */
function atomicReviewerPort({ session, run, codeHost, clones, instance, seen = new Map<string, number>(), heads = new Map<string, string>(), ...seams }: TwoPoolsPortOptions) {
  return portOver(reviewingHelpers({ session, run, runAsync: async (arguments_) => run(arguments_), codeHost: () => codeHost, clones, instance, heads, seen }), { reviewDiff: answeredReviewDiff().reviewDiff, ...seams });
}

/** A herdr that lists each label in `status` as a running agent, and answers the workspace calls a close makes. */
function herdrOf(status: Map<string, string>) {
  const run = (arguments_: string[]) => {
    if (arguments_.includes("agent") && arguments_.includes("list")) return JSON.stringify({ result: { agents: [...status].map(([label]) => ({ name: null, workspace_id: `w${label.replaceAll(/\D/g, "")}`, agent_session: { value: `session-${label}` } })) } });
    if (arguments_.includes("list")) return JSON.stringify({ result: { workspaces: [...status].map(([label, s]) => ({ label, workspace_id: `w${label.replaceAll(/\D/g, "")}`, agent_status: s })) } });
    return JSON.stringify({ type: "ok" });
  };
  return run;
}

test("A11-149: two pools against one fake pull request start one reviewer, and the second says which instance holds the head", async () => {
  await loadReviewerGate();
  const { github, spawns, poolA, poolB } = twoPoolsOf(temporaryDirectory("review-claim-pools-"));
  await reviewNewHeads(poolA);
  await reviewNewHeads(poolB);
  await reviewNewHeads(poolB);
  await reviewNewHeads(poolA);
  assert.deepEqual(spawns, ["reviewer-7"], "one reviewer is started across both pools, however often each sweeps");
  assert.equal(github.statuses.length, 1, "one claim is on the head");
  const pullRequest = present(poolB.pullReads.get(PR_URL), "the pull request read by the second pool");
  assert.match(pullReviewText(pullRequest), /^not reviewed: another instance \(`pool-a`\) holds the review of .* at h1 since /, "the second pool says who holds it");
  const holdingPoolRead = present(poolA.pullReads.get(PR_URL), "the pull request read by the first pool");
  assert.equal(pullReviewText(holdingPoolRead), "reviewing", "the first pool shows its own reviewer");
});

test("A11-149: a claim its instance never finished is held until the lease ends, then taken over, and the board says so", async () => {
  await loadReviewerGate();
  const { clock, status, spawns, poolA, poolB } = twoPoolsOf(temporaryDirectory("review-claim-takeover-"));
  await reviewNewHeads(poolA);
  status.delete("reviewer-7");
  clock.now += LEASE - 60_000;
  await reviewNewHeads(poolB);
  assert.deepEqual(spawns, ["reviewer-7"], "a live claim holds the head a minute before its lease ends");
  clock.now += 60_000;
  await reviewNewHeads(poolB);
  assert.deepEqual(spawns, ["reviewer-7", "reviewer-7"], "at the lease the claim is taken over, and pool-b starts its reviewer");
  const takeoverRead = present(poolB.pullReads.get(PR_URL), "the pull request read by the second pool");
  assert.equal(pullReviewText(takeoverRead), "reviewing (took over the claim of pool-a, 60 min old with no verdict)");
  await reviewNewHeads(poolB);
  const laterSweepRead = present(poolB.pullReads.get(PR_URL), "the pull request read by the second pool");
  assert.equal(pullReviewText(laterSweepRead), "reviewing (took over the claim of pool-a, 60 min old with no verdict)", "the board keeps saying so while the head is the same");
  assert.equal(spawns.length, 2, "and nothing else is started");
});

test("A11-149: a reviewer that cannot start gives its claim up, so another instance starts the head at once, not at the lease", async () => {
  await loadReviewerGate();
  const { clock, github, spawns, poolB } = twoPoolsOf(temporaryDirectory("review-claim-release-"));
  const refusing = poolOf({ instance: "pool-a", github, status: new Map(), spawns, clock, root: temporaryDirectory("review-claim-refusing-"), refuseSpawn: "herdr refused to start the reviewer" });
  await reviewNewHeads(refusing);
  const refusingPoolRead = present(refusing.pullReads.get(PR_URL), "the pull request read by the refusing pool");
  assert.match(pullReviewText(refusingPoolRead), /herdr refused to start the reviewer/, "the refusal is said on the board");
  assert.equal(github.statuses.at(-1)?.description.startsWith("released by pool-a at "), true, "its claim is released on GitHub");
  await reviewNewHeads(poolB);
  assert.deepEqual(spawns, ["reviewer-7"], "the other instance starts its reviewer without waiting for the lease");
  const releasedHeadRead = present(poolB.pullReads.get(PR_URL), "the pull request read by the second pool");
  assert.equal(pullReviewText(releasedHeadRead), "reviewing");
});

/** One pool on its own GitHub, whose statuses the first `hideForReads` reads after each write do not show, with the waits its port asks for; the gate is loaded first. */
async function laggingPoolOf({ hideForReads }: LaggingPoolOptions) {
  await loadReviewerGate();
  const clock = { now: Date.UTC(2026, 11, 23, 9) };
  const github = githubOf(clock);
  github.state.hideForReads = hideForReads;
  const spawns: string[] = [];
  const waited: number[] = [];
  const pool = poolOf({ instance: "pool-a", github, status: new Map(), spawns, clock, waited, root: temporaryDirectory("review-claim-lagging-") });
  return { clock, github, spawns, waited, pool };
}

test("HEY-337: a claim the first read back does not show and a later one does starts one reviewer, and releases nothing", async () => {
  const { github, spawns, waited, pool } = await laggingPoolOf({ hideForReads: 1 });
  await reviewNewHeads(pool);
  assert.deepEqual(spawns, ["reviewer-7"]);
  assert.equal(github.state.writes.length, 1, "the claim alone is written");
  assert.deepEqual(waited, [500]);
  const startedRead = present(pool.pullReads.get(PR_URL), "the pull request read by the pool");
  assert.equal(pullReviewText(startedRead), "reviewing");
});

test("HEY-337: another board's claim on the read back starts none, at once, although this board's own is not showing", async () => {
  const { clock, github, spawns, waited, pool } = await laggingPoolOf({ hideForReads: 1 });
  const write = github.host.writeReviewClaim;
  github.host.writeReviewClaim = async (claim) => {
    github.statuses.push({ id: 0, sha: HEAD, context: "agent-org/review", created_at: new Date(clock.now).toISOString(), description: claimDescriptionOf({ instance: RIVAL, now: clock.now }) });
    return write(claim);
  };
  await reviewNewHeads(pool);
  assert.deepEqual(spawns, []);
  assert.deepEqual(waited, []);
  const rivalHeldRead = present(pool.pullReads.get(PR_URL), "the pull request read by the pool");
  assert.match(pullReviewText(rivalHeldRead), /^not reviewed: another instance \(`pool-rival`\) holds the review/);
});

test("HEY-337: a claim that never shows starts none, is released and logged, and the next sweep starts one once a claim shows", async () => {
  const { github, spawns, waited, pool } = await laggingPoolOf({ hideForReads: Infinity });
  const lines = await logged(() => reviewNewHeads(pool));
  assert.deepEqual(spawns, []);
  assert.deepEqual(waited, [500, 1000, 2000, 2000]);
  assert.match(present(github.statuses.at(-1), "the last claim status written on GitHub").description, /^released by pool-a at /);
  assert.ok(lines.some((line) => line.includes("the claim was not on the head after it was written, read back 5 times")), lines.join(""));
  github.state.hideForReads = 0;
  for (const written of github.statuses) written.hiddenReads = 0;
  await reviewNewHeads(pool);
  assert.deepEqual(spawns, ["reviewer-7"]);
});

/**
 * One pool alone on its GitHub, over a pull request whose claim GitHub refuses to write, with a second pull request held by `RIVAL` when `rival`; the gate is loaded first.
 * @param given the options: whether a rival holds a second pull request, and the state directory
 * @param given.rival true when a second pull request is held by `RIVAL`
 */
async function refusedPoolOf({ rival }: RefusedPoolOptions) {
  await loadReviewerGate();
  const root = temporaryDirectory("review-claim-refused-");
  const clock = { now: Date.UTC(2026, 9, 22, 12) };
  const github = githubOf(clock, { rival });
  github.state.refuse = FORBIDDEN;
  const status = new Map<string, string>();
  const spawns: string[] = [];
  const pool = poolOf({ instance: "pool-a", github, status, spawns, clock, root });
  return { clock, github, status, spawns, pool, root };
}

const claimAttempts = (github: ReturnType<typeof githubOf>) => github.state.writes.filter((write) => write.startsWith(`${HEAD}: claimed by pool-a`)).length;

test("A11-172: a claim GitHub refuses is not recorded as started: the head is tried again on the next sweep", async () => {
  const { github, spawns, pool, root } = await refusedPoolOf({ rival: true });
  const key = `${PR_URL}@${HEAD}`;
  await reviewNewHeads(pool);
  assert.deepEqual(spawns, [], "a second instance is in sight, so no reviewer starts without a claim");
  assert.equal(pool.reviewerStarted.has(key), false, "the head is not in the pool's started set");
  const onDisk = readReviewerMemory(reviewerMemoryPath(join(root, "pool-a"))).memory.started;
  assert.equal(onDisk.has(key), false, "and not on disk, where a restart or `ticket:review` reads it");
  assert.equal(claimAttempts(github), 1);
  await reviewNewHeads(pool);
  assert.equal(claimAttempts(github), 2, "the next sweep writes the claim again");
  github.state.refuse = null;
  await reviewNewHeads(pool);
  assert.deepEqual(spawns, ["reviewer-7"], "and once GitHub takes the claim the reviewer starts");
  assert.equal(pool.reviewerStarted.has(key), true);
  const claimedRead = present(pool.pullReads.get(PR_URL), "the pull request read by the pool");
  assert.equal(pullReviewText(claimedRead), "reviewing");
  assert.equal(claimWarningOf(pool), null, "and the warning is gone with the problem");
});

test("A11-172: ticket:review starts a head the pool could not claim, once the claim succeeds, and does not call it already started", async () => {
  const { github, spawns, pool, root } = await refusedPoolOf({ rival: true });
  await reviewNewHeads(pool);
  const path = reviewerMemoryPath(join(root, "pool-a"));
  const command = async () => {
    const read = await github.host.readReviewState(PR_URL);
    return await reviewOnDemand({ url: PR_URL, port: present(pool.reviewer, "the reviewer seat of the pool"), readState: () => read, started: readReviewerMemory(path).memory.started, record: () => {} });
  };
  const refused = await command();
  assert.equal(refused.code, 1);
  assert.match(refused.out, /its claim at h1 could not be made \(gh: Resource not accessible by integration \(HTTP 403\)\), so none is started/, "it says why, in GitHub's words");
  assert.doesNotMatch(refused.out, /already started/);
  github.state.refuse = null;
  const started = await command();
  assert.equal(started.code, 0, started.out);
  assert.match(started.out, /started reviewer-7 for /);
  assert.deepEqual(spawns, ["reviewer-7"]);
});

test("A11-172: ticket:review says so when it starts a lone instance's reviewer without a claim", async () => {
  const { github, spawns, pool } = await refusedPoolOf({ rival: false });
  const read = await github.host.readReviewState(PR_URL);
  const started = await reviewOnDemand({ url: PR_URL, port: present(pool.reviewer, "the reviewer seat of the pool"), readState: () => read, started: new Set(), record: () => {} });
  assert.equal(started.code, 0, started.out);
  assert.match(started.out, /started reviewer-7 for .* at h1; started without a claim on GitHub, because no other instance is seen: gh: Resource not accessible by integration \(HTTP 403\); its verdict posts/);
  assert.deepEqual(spawns, ["reviewer-7"]);
});

test("A11-172: a head that cannot be claimed shows on its pull request's line, and once as a board warning for every such pull request", async () => {
  const { pool } = await refusedPoolOf({ rival: true });
  await reviewNewHeads(pool);
  const unclaimableRead = present(pool.pullReads.get(PR_URL), "the pull request read by the pool");
  assert.equal(pullReviewText(unclaimableRead), "cannot claim for review: gh: Resource not accessible by integration (HTTP 403)");
  assert.equal(claimWarningOf(pool), "Reviews cannot be claimed on GitHub: gh: Resource not accessible by integration (HTTP 403) (1 pull request). Run atomaut doctor.");
  const rivalHeldRead = present(pool.pullReads.get(`https://github.com/${REPO}/pull/8`), "the pool's read of pull request 8");
  assert.match(pullReviewText(rivalHeldRead), /^not reviewed: another instance \(`pool-rival`\) holds the review/, "a head another instance holds is not a claim problem");
});

/** Runs `act` with the board's log (stderr) captured, and returns the lines it wrote. */
async function logged(act: LogAct): Promise<string[]> {
  const written: string[] = [];
  const restore = captureStderrInto(written);
  await actThenRestore(act, restore);
  return written;
}

/** Swaps the board's log (stderr) for one that pushes each chunk to `written`, and returns the function that puts it back. */
function captureStderrInto(written: string[]): RestoreLog {
  const write = process.stderr.write;
  process.stderr.write = ((chunk: string) => { written.push(chunk); return true; }) as typeof process.stderr.write;
  return () => { process.stderr.write = write; };
}

/** Runs `act`, then `restore`, whether `act` returned or threw. */
async function actThenRestore(act: LogAct, restore: RestoreLog): Promise<void> {
  try {
    await act();
  } finally {
    restore();
  }
}

test("A11-172: the claim problem is said once in the log for all its pull requests, however many sweeps meet it, and again when it comes back", async () => {
  const { github, pool } = await refusedPoolOf({ rival: true });
  const problem = `ticket:serve: reviews cannot be claimed on GitHub: gh: ${FORBIDDEN} (HTTP 403)\n`;
  github.host.seedPull(REPO, 9, { head: "h9", settled: true, trust: "inside" });
  const first = await logged(async () => { await reviewNewHeads(pool); await reviewNewHeads(pool); });
  assert.equal(first.filter((line) => line === problem).length, 1, "once, for two pull requests and two sweeps");
  github.state.refuse = null;
  await logged(() => reviewNewHeads(pool));
  github.state.refuse = FORBIDDEN;
  github.host.seedPull(REPO, 7, { head: "h1b", settled: true, trust: "inside" });
  const lines = await logged(() => reviewNewHeads(pool));
  assert.equal(lines.filter((line) => line === problem).length, 1, "mended, then broken again on a new head: said again");
});

test("A11-172: a lone instance whose claim cannot be written starts the reviewer anyway, and the board says so", async () => {
  const { github, spawns, pool, root } = await refusedPoolOf({ rival: false });
  const key = `${PR_URL}@${HEAD}`;
  await reviewNewHeads(pool);
  assert.deepEqual(spawns, ["reviewer-7"], "no other instance is seen, so nobody else can review the head twice");
  assert.equal(pool.reviewerStarted.has(key), true, "it is recorded as started, as any started reviewer is");
  const onDisk = readReviewerMemory(reviewerMemoryPath(join(root, "pool-a"))).memory.started;
  assert.equal(onDisk.has(key), true);
  const readAfterFirstSweep = present(pool.pullReads.get(PR_URL), "the pull request read by the pool");
  assert.equal(pullReviewText(readAfterFirstSweep), "reviewing without a claim: gh: Resource not accessible by integration (HTTP 403)");
  assert.equal(claimWarningOf(pool), "Reviews start without a claim on GitHub: gh: Resource not accessible by integration (HTTP 403) (1 pull request); no other instance is seen. Run atomaut doctor.");
  assert.equal(github.statuses.length, 0, "nothing was written, so nothing is released");
  assert.equal(github.state.writes.every((write) => !write.includes("released by")), true);
  await reviewNewHeads(pool);
  const readAfterSecondSweep = present(pool.pullReads.get(PR_URL), "the pull request read by the pool");
  assert.equal(pullReviewText(readAfterSecondSweep), "reviewing without a claim: gh: Resource not accessible by integration (HTTP 403)", "later sweeps find it running and keep saying so");
  assert.deepEqual(spawns, ["reviewer-7"], "and start nothing more");
});

test("A11-172: with a second instance present the reviewer does not start without a claim; one that goes quiet for the lease no longer counts", async () => {
  const { clock, spawns, pool } = await refusedPoolOf({ rival: true });
  await reviewNewHeads(pool);
  assert.deepEqual(spawns, [], "the rival's claim on the other head was seen within the lease");
  clock.now += LEASE - 60_000;
  await reviewNewHeads(pool);
  assert.deepEqual(spawns, [], "a minute short of the lease it still counts");
  clock.now += 60_000;
  await reviewNewHeads(pool);
  assert.deepEqual(spawns, ["reviewer-8", "reviewer-7"], "at the lease the rival is past: this instance is the only one seen, and starts both heads (the rival's own expired claim included)");
});

test("A11-172: an instance seen before a restart is still seen after it: the record is on disk", async () => {
  const first = await refusedPoolOf({ rival: true });
  await reviewNewHeads(first.pool);
  const path = reviewerMemoryPath(join(first.root, "pool-a"));
  assert.deepEqual([...readReviewerMemory(path).memory.seen], [[RIVAL, first.clock.now]], "the second instance is written down");
  const clock = { now: first.clock.now + 60_000 };
  const github = githubOf(clock);
  github.state.refuse = FORBIDDEN;
  const spawns: string[] = [];
  const restarted = poolOf({ instance: "pool-a", github, status: new Map(), spawns, clock, root: first.root });
  await reviewNewHeads(restarted);
  assert.deepEqual(spawns, [], "the restarted instance remembers a second instance and starts no reviewer without a claim");
  const restartedRead = present(restarted.pullReads.get(PR_URL), "the pull request read by the restarted pool");
  assert.equal(pullReviewText(restartedRead), "cannot claim for review: gh: Resource not accessible by integration (HTTP 403)");
});

test("A11-172: a reviewer started without a claim is still said to be, after a restart, because why it has none is kept on disk", async () => {
  const first = await refusedPoolOf({ rival: false });
  await reviewNewHeads(first.pool);
  const path = reviewerMemoryPath(join(first.root, "pool-a"));
  assert.deepEqual([...readReviewerMemory(path).memory.unclaimed], [[`${PR_URL}@${HEAD}`, `gh: ${FORBIDDEN} (HTTP 403)`]]);
  const github = githubOf(first.clock);
  github.state.refuse = FORBIDDEN;
  const restarted = poolOf({ instance: "pool-a", github, status: first.status, spawns: first.spawns, clock: first.clock, root: first.root });
  await reviewNewHeads(restarted);
  assert.deepEqual(first.spawns, ["reviewer-7"], "nothing new is started");
  const restartedRead = present(restarted.pullReads.get(PR_URL), "the pull request read by the restarted pool");
  assert.equal(pullReviewText(restartedRead), `reviewing without a claim: gh: ${FORBIDDEN} (HTTP 403)`);
  assert.match(claimWarningOf(restarted) ?? "", /^Reviews start without a claim on GitHub: /);
});

test("A11-172: a head ticket:review started without a claim is said so on the board by the pool that adopts it, and a claim that was written clears the note", async () => {
  const { clock, github, status, spawns, pool, root } = await refusedPoolOf({ rival: false });
  const path = reviewerMemoryPath(join(root, "pool-a"));
  const other = poolOf({ instance: "pool-a", github, status, spawns, clock, root: temporaryDirectory("review-claim-hand-") });
  const read = await github.host.readReviewState(PR_URL);
  const started = await reviewOnDemand({ url: PR_URL, port: present(other.reviewer, "the reviewer seat of the other pool"), readState: () => read, started: new Set(), record: (label, key, { head: at, unclaimed }) => {
    const latest = readReviewerMemory(path).memory;
    latest.started.add(key);
    latest.heads.set(label, at);
    if (unclaimed !== undefined) latest.unclaimed.set(key, unclaimed);
    writeReviewerMemory(path, latest);
  } });
  assert.equal(started.code, 0, started.out);
  await reviewNewHeads(pool);
  assert.deepEqual(spawns, ["reviewer-7"], "the pool adopts the start and starts no second reviewer");
  const adoptedRead = present(pool.pullReads.get(PR_URL), "the pull request read by the pool");
  assert.equal(pullReviewText(adoptedRead), `reviewing without a claim: gh: ${FORBIDDEN} (HTTP 403)`);
  assert.match(claimWarningOf(pool) ?? "", /^Reviews start without a claim on GitHub: /);
});

test("A11-172: a sighting of another instance older than the lease is neither adopted from the file nor written back", async () => {
  const { clock, pool, root } = await refusedPoolOf({ rival: true });
  await reviewNewHeads(pool);
  const path = reviewerMemoryPath(join(root, "pool-a"));
  assert.deepEqual(readReviewerMemory(path).memory.seen.keys().toArray(), [RIVAL]);
  clock.now += LEASE;
  await reviewNewHeads(pool);
  assert.deepEqual([...readReviewerMemory(path).memory.seen], [], "the old sighting is not kept");
  assert.equal(pool.reviewerMemory.seen.size, 0);
});
