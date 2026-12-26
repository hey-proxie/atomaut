// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every row read and write here is the fake code host's rows (A11-160, steps 6 and 9); `git`, `herdr` and `row-claim` are injected seams, and the one `gh` stub left is the executor's call census, which answers `[]`; nothing imported reaches the real one
/**
 * Every case calls the gate's own decision for a claimed row (`closedClaimsNow`, and `claimStallsNow` for the open-row control), never a copy of it.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { watchedRows } from "../../plugins/fakes/watched-rows.test.support.ts";
import { claimStallsNow, claimStallTick, closedClaimsNow } from "../../work-gate/claim-stall-tick.ts";
import { closedClaimsWhenWorkerListed } from "../../work-gate/tick.ts";
import { readOpenRowFollowUps } from "../../work-gate-program.ts";
import { GH_READS } from "../../work-gate/reads/read-memo-and-exit.ts";
import { performRelease } from "../../wake/ci-class-and-spares.ts";
import { claimRecordComment } from "../../row-claim-program.ts";
import { REPO as TRACKER } from "../../project/project-identity.ts";
import { workGateSource } from "../../lib/source-reading/work-gate-source.ts";
import type { Agent } from "../../claims/idle-claimant.types.ts";
import { noGh, org } from "./closed-row-ends-instance-fixture.ts";
import type { ClosedClaimLabelsRead, ClosedClaimOrder, FollowUpsRead, IssueFixture, PerformerOptions, RecordedCall, SpareCycle } from "./closed-row-ends-instance.types.ts";
import { declaredTrackerRepos } from "../../work-gate/causes/rows-claims-closed.ts";

const REPO = "/home/agent/repos/a11y-witness";
const BRANCH = "agent/a-closed-row-ends-3535";
const NOW = Date.parse("2026-10-04T19:33:00Z");


const record = (session: string) => ({ body: claimRecordComment({ session, branch: BRANCH, worktree: "../wt-3535" }),
  createdAt: "2026-10-04T19:32:06Z", author: { login: "a11ign-ai-workers" } });

/**
 * A CLOSED row as the closed `in-progress` read gives it, for the pure decision (the rows a tick reads are the fake code host's: `holdingClosedRows`).
 * @param session the holder's session name, as its claim label and claim record give it
 * @param extra the row's fields to add to or override
 */
const closedRow = (session: string, extra: object = {}) => ({ number: 3535, title: "a closed row ends its instance",
  labels: ["in-progress", "started", `session:${session}`].map((name) => ({ name })), comments: [record(session)], closedByPullRequestsReferences: [], ...extra });

/**
 * The gate's decision for the closed rows of one tick, as `closedClaimsWhenWorkerListed` hands it over: the rows read, and herdr's listing they were decided with.
 * @param rows the closed rows the tick read, or null when they could not be read
 * @param agents herdr's listing they were decided with, or null when herdr could not be asked
 */
function closedTick(rows: unknown[] | null, agents: Agent[] | null) {
  const log: string[] = [];
  const orders = closedClaimsNow({ rows: rows as never, agents }, { repo: REPO, log: (line) => { log.push(line); } }) as ClosedClaimOrder[];
  return { orders, log };
}

test("#3535 (2, 3) a row CLOSED while its worker-<n> is mid-turn yields the release AND the interrupt, in the one decision", () => {
  const { orders } = closedTick([closedRow("worker-3535")], [{ label: "worker-3535", status: "working" }]);
  assert.equal(orders.length, 1, "ONE order per row: the interrupt rides the release, so both happen on the first tick that sees the close");
  const [order] = orders;
  assert.equal(order.session, "worker-3535");
  assert.equal(order.cause, "claim-stalled");
  assert.deepEqual([order.release?.row, order.release?.why, order.release?.interrupt], [3535, "closed", true]);
  assert.equal(order.release?.branch, BRANCH, "the claim record's branch, so the worktree can be KEPT");
  assert.equal(order.release?.worktree, `/home/agent/repos/wt-3535`);
});

test("#3535 (4) CONTROL: the SAME row still OPEN yields neither the release nor the interrupt", () => {
  const open = { number: 3535, title: "t", labels: [{ name: "in-progress" }, { name: "session:worker-3535" }], body: "", blockedBy: { nodes: [] } };
  const git = (_directory: string, commandArguments: string[]) => {
    if (commandArguments[0] === "log") return { status: 0, out: `${Math.floor((NOW - 30_000) / 1000)}\n` };
    if (commandArguments[0] === "rev-list") return { status: 0, out: "0\n" };
    return { status: 0, out: "" };
  };
  const openTick = (now: number) => claimStallsNow([open], [{ number: 3535, comments: [record("worker-3535")] }], { prs: [],
    tick: (inputs: object) => claimStallTick({ ...inputs, io: { git, exists: () => true, mtime: () => NOW - 30_000 }, repo: REPO, now, stateDir: "/nonexistent",
      agents: [{ label: "worker-3535", status: "working" }], restartAt: null, ledger: () => "", log: () => {}, read: () => ({}), write: () => {} } as never),
    merged: () => [], elsewhere: () => ({ open: [], merged: [] }), log: () => {} }) as ClosedClaimOrder[];
  assert.deepEqual(openTick(NOW), [], "an open row, claimed a minute ago and moving, is released and interrupted by nothing");
  const stalled = openTick(NOW + 3 * 60 * 60_000);
  assert.deepEqual(stalled.map((o) => [o.session, o.release?.why]), [["worker-3535", undefined]], "a nudge to the holder: an order, and not a closed release");
  assert.equal(closedTick([closedRow("worker-3535")], [{ label: "worker-3535", status: "working" }]).orders[0].release?.interrupt, true);
});

test("#3535 (4) closed while the instance is IDLE: the release, and no interrupt", () => {
  const { orders } = closedTick([closedRow("worker-3535")], [{ label: "worker-3535", status: "idle" }]);
  assert.equal(orders.length, 1);
  assert.deepEqual([orders[0].release?.why, orders[0].release?.interrupt], ["closed", undefined], "nothing to stop between turns, and `spareDecision` ends it");
});

test("#3535 (4) closed with the row's state UNREADABLE (null): nothing is done, and it is reported as UNREAD", () => {
  const { orders, log } = closedTick(null, [{ label: "worker-3535", status: "working" }]);
  assert.deepEqual(orders, []);
  assert.match(log.join(""), /NOT read.*NOT evaluated/s, "said as unread: not as open, and not as closed");
  const none = closedTick([], [{ label: "worker-3535", status: "working" }]);
  assert.deepEqual([none.orders, none.log], [[], []], "CONTROL: an EMPTY read is a read -- nothing closed holds a claim, and nothing is said");
  const herdrDown = closedTick(null, null);
  assert.deepEqual(herdrDown.orders, []);
  assert.match(herdrDown.log.join(""), /herdr could not be asked/, "an unreadable herdr is said as such, not as an unread row list");
});

test("#3535 (4) closed with a STANDING SEAT as the holder: the release, and no interrupt", () => {
  const { orders } = closedTick([closedRow("worker-capture")], [{ label: "worker-capture", status: "working" }]);
  assert.equal(orders.length, 1);
  assert.deepEqual([orders[0].release?.session, orders[0].release?.why, orders[0].release?.interrupt], ["worker-capture", "closed", undefined]);
});

test("#3535 (5) NOT ASKED (herdr listed no worker-<n>) is null and orders nothing, and says nothing", () => {
  assert.deepEqual(closedClaimsNow(null), []);
});

test("#3535 herdr that cannot be asked is NOT idle: the release still happens, no interrupt, and it is said", () => {
  const { orders, log } = closedTick([closedRow("worker-3535")], null);
  assert.deepEqual([orders.length, orders[0].release?.interrupt], [1, undefined]);
  assert.match(log.join(""), /herdr's state of worker-3535 was not read/);
});

test("#1463 a row closed by its OWN merged pull request is released here, and it is said: the merge settle does not exist for agent-org", () => {
  const byPr = closedRow("worker-3535", { closedByPullRequestsReferences: [{ number: 313, headRefName: BRANCH, title: "A closed row ends its instance (a11ign/a11ign#3535)" }] });
  const { orders, log } = closedTick([byPr], [{ label: "worker-3535", status: "working" }]);
  assert.deepEqual([orders.length, orders[0]?.release?.why], [1, "closed"]);
  assert.match(log.join(""), /closed by its own pull request \(#313\)/);
});

test("#3535 (review of #313) a row closed by SOMEBODY ELSE'S pull request still releases, and interrupts the working instance", () => {
  const elsewhere = { number: 3709, headRefName: "agent/some-other-work-3600", title: "Another row's work (a11ign/a11ign#3600)" };
  const byOther = closedRow("worker-3535", { closedByPullRequestsReferences: [elsewhere] });
  const { orders, log } = closedTick([byOther], [{ label: "worker-3535", status: "working" }]);
  assert.deepEqual([orders.length, orders[0]?.release?.why, orders[0]?.release?.interrupt], [1, "closed", true]);
  assert.doesNotMatch(log.join(""), /closed by its own pull request/);
});

test("#3535 (review of #313) the claimant's pull request among several closing references is still its own: the merged release keeps it", () => {
  const refs = [{ number: 3709, headRefName: "agent/some-other-work-3600", title: "x" }, { number: 313, headRefName: BRANCH, title: "y" }];
  assert.deepEqual(closedTick([closedRow("worker-3535", { closedByPullRequestsReferences: refs })], [{ label: "worker-3535", status: "working" }]).orders.map((o) => o.release?.why), ["closed"]);
  const bySuffix = [{ number: 5, headRefName: "agent/renamed-branch-3535", title: "z" }];
  assert.deepEqual(closedTick([closedRow("worker-3535", { closedByPullRequestsReferences: bySuffix })], null).orders.map((o) => o.release?.why), ["closed"], "the row-suffix rung, as the merged release reads it");
});

test("#3535 (review of #313) a closing reference that names no head and no title cannot be called the claimant's: the release happens", () => {
  const bare = closedRow("worker-3535", { closedByPullRequestsReferences: [{ number: 3709 }] });
  assert.equal(closedTick([bare], [{ label: "worker-3535", status: "working" }]).orders.length, 1);
});

function performer(request: object, { spare = true, interruptFails = false }: PerformerOptions = {}) {
  const runs: string[][] = [];
  const execs: string[][] = [];
  const cycles: SpareCycle[] = [];
  const kept: string[] = [];
  const dropped: string[] = [];
  const warns: string[] = [];
  const host = createFakeCodeHost();
  const { rowsWorld: world } = host;
  world.repo = TRACKER;
  world.rows.set(3535, fakeRow(world, 3535, { state: "CLOSED", labels: ["in-progress", "started", "session:worker-3535"] }));
  substituteCodeHost(host);
  const dependencies = {
    run: (commandArguments: string[]) => { runs.push(commandArguments); if (interruptFails && commandArguments.includes("send-keys")) throw new Error("herdr: refused"); return ""; },
    exec: (_command: string, commandArguments: string[]) => { execs.push(commandArguments); return { status: 0, output: "DECLINED -- #3535 is unclaimed again (closed: nothing restored)\n" }; },
    io: { git: (_d: string, commandArguments: string[]) => (commandArguments[0] === "rev-list" ? { status: 0, out: "2\n" } : { status: 0, out: commandArguments[0] === "status" ? " M a.mjs\n" : "" }), exists: () => true, mtime: () => NOW - 60_000, cloneOf: () => ({ clone: REPO }) },
    now: NOW, agents: [{ label: "worker-3535", status: "working" }], isSpare: () => spare,
    host: { worktreesDir: "/home/agent/repos", primary: REPO, exists: () => true }, env: {}, warn: (line: string) => { warns.push(line); },
    gh: noGh,
    cycle: (c: SpareCycle) => { cycles.push(c); }, dropInstance: (r: string) => { dropped.push(r); return { spawnedAt: 1, rows: [3535] }; },
    keepInstance: (r: string, row: number) => { kept.push(r); return { spawnedAt: 1, rows: [row] }; },
    remember: () => {},
  };
  const got = performRelease({ row: 3535, session: "worker-3535", why: "closed", branch: BRANCH, worktree: "/home/agent/repos/wt-3535", idleMinutes: null,
    nudgedAt: null, ...request } as never, dependencies as never);
  return { got, runs, execs, comments: world.rows.get(3535)!.comments.map((comment) => comment.body), cycles, kept, dropped, warns };
}

test("#3535 (2) the performer STOPS a working instance with Escape and no prompt, releases the claim KEEPING the work, and does not close the workspace", () => {
  const performed = performer({ interrupt: true });
  assert.equal(performed.got.released, true, JSON.stringify(performed.got));
  assert.deepEqual(performed.runs.filter((a) => a.includes("send-keys")), [["--session", "org", "agent", "send-keys", "worker-3535", "esc"]]);
  assert.equal(performed.runs.some((a) => a.includes("prompt")), false, "no prompt: a prompt is a wake");
  assert.equal(performed.runs.some((a) => a.includes("close")), false, "the workspace is left for `spareDecision`, which ends an instance holding no open row");
  const decline = performed.execs.find((a) => a[1] === "decline")!;
  assert.deepEqual(decline.slice(1), ["decline", "3535", "--session=worker-3535", "--keep-worktree"], "the work in the tree is kept: a closed row's holder is not refused for holding some");
  assert.match(performed.comments[0], /Claim released by the gate.*CLOSED.*interrupted.*NOT back in the pool/s);
  assert.deepEqual(performed.cycles.map((c) => [c.role, c.released]), [["worker-3535", "closed"]], "ONE spare-ledger line, with the release reason `closed`");
  assert.deepEqual([performed.kept, performed.dropped], [["worker-3535"], []], "the registry entry STAYS (with the row), so the instance is ended as a finished one and not as one that never claimed");
});

test("#3535 CONTROL: an idle instance's release sends no interrupt; a standing seat's order is never interrupted even if it asks", () => {
  const idle = performer({});
  assert.equal(idle.got.released, true);
  assert.equal(idle.runs.some((a) => a.includes("send-keys")), false);
  const seat = performer({ interrupt: true }, { spare: false });
  assert.equal(seat.got.released, true);
  assert.equal(seat.runs.some((a) => a.includes("send-keys")), false, "`isSpare` is the performer's own check, so a seat is never interrupted by this cause");
  assert.deepEqual(seat.cycles, [], "and a standing seat has no spare-ledger line");
});

test("#3535 an interrupt herdr refuses is NOT a release: nothing is changed and the next tick asks again", () => {
  const performed = performer({ interrupt: true }, { interruptFails: true });
  assert.equal(performed.got.released, false);
  assert.match(performed.got.why, /could not be interrupted -- nothing was changed/);
  assert.deepEqual(performed.execs, [], "the claim was not declined");
  assert.match(performed.warns.join(""), /could not be interrupted/);
});

const OPEN_ROWS = [{ number: 41, title: "open row", labels: [{ name: "ready" }], body: "", blockedBy: { nodes: [] }, updatedAt: "2026-10-06T05:00:00Z" }];

/**
 * One listed worker's row as the code host holds it: `state` and `labels` decide which come back as a closed claim; `pulls` are its cross-referencing pull requests.
 * @param given the row and the pull requests that cross-reference it
 * @param given.number the row's number
 * @param given.state the row's state, as the code host gives it
 * @param given.labels the names of the row's labels
 * @param given.pulls the pull requests that cross-reference the row
 */
const issue = ({ number, state, labels, pulls = [] }: IssueFixture) => ({ number, state, labels,
  comments: [record(`worker-${number}`)], pulls });
const CLAIM = ["in-progress", "started", "session:worker-3535"];

/**
 * `readOpenRowFollowUps` over whatever code host is installed, with herdr's listing handed in; the `run` it is given is one that throws, since the code host answers.
 * @param agents herdr's listing handed in, or null when herdr could not be read
 */
const followUpsOn = (agents: Agent[] | null) => readOpenRowFollowUps(OPEN_ROWS, { run: noGh as never, listWorkspaces: () => agents }) as FollowUpsRead;

const callKey = (call: RecordedCall) => JSON.stringify([call.args, call.repo]);

/**
 * The calls herdr's listing ADDS to what a tick asks with no listing at all (`null`: herdr could not be read): the follow-ups that depend on it.
 * @param agents herdr's listing the follow-ups are decided with
 */
function addedBy(agents: Agent[]) {
  const without = census(null);
  const known = new Set([...without.batched, ...without.solo].map(callKey));
  const listed = census(agents);
  return { batched: listed.batched.filter((call) => !known.has(callKey(call))), solo: listed.solo.filter((call) => !known.has(callKey(call))), listings: listed.listings };
}
/**
 * THE EXECUTOR'S CENSUS (rule: core's executor policy, not GitHub's answers): every `gh` call one `readOpenRowFollowUps` makes with herdr's listing `agents`, as the executor saw them. `batched` went out together in
 * the first wave's batch, `solo` ran on its own, and `listings` is how many times herdr was asked. Every call is answered `[]`: the census counts which calls were made and how, and reads no answer.
 * @param agents herdr's listing, or null when herdr could not be read
 */
function census(agents: Agent[] | null) {
  const batched: RecordedCall[] = [];
  const solo: RecordedCall[] = [];
  let listings = 0;
  const batch = (calls: RecordedCall[]) => { batched.push(...calls); return calls.map(() => ({ stdout: "[]" })); };
  const run = (commandArguments: string[], repository?: string) => { solo.push({ args: commandArguments, repo: repository }); return "[]"; };
  readOpenRowFollowUps(OPEN_ROWS, { run: run as never, batch: batch as never, listWorkspaces: () => { listings += 1; return agents; } });
  return { batched, solo, listings };
}

afterEach(() => forgetActivation());

/**
 * The fake code host in place, holding `rows` as a listed worker's rows would be found (the code host's `closedClaimedRowsOf`); a row's pulls are the pull requests that cross-reference it. `asked(op)` are the requests it was given.
 * @param rows the rows the fake holds, each with its number, state, labels, comments and pulls
 */
function codeHostHolding(...rows: ReturnType<typeof issue>[]) {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  for (const row of rows) {
    world.rows.set(row.number, fakeRow(world, row.number, { state: row.state === "CLOSED" ? "CLOSED" : "OPEN", labels: row.labels, closedAt: row.state === "CLOSED" ? "2026-10-04T19:31:00Z" : null,
      comments: row.comments.map((c, at) => ({ id: at + 1, body: c.body, createdAt: c.createdAt, author: c.author.login })) }));
    world.gate.crossReferences.set(row.number, row.pulls.map((p) => ({ number: p.number, headRefName: p.head, title: "t" })));
  }
  const watched = watchedRows(host);
  substituteCodeHost(watched.host);
  return { world, asked: (op: string) => watched.calls.filter((call) => call.op === op).map((call) => call.request) };
}

test("#3535 (5) herdr lists NO worker-<n> (only standing seats): the closed-claim read is NOT made, and the result is null (not asked)", () => {
  const { asked } = codeHostHolding(issue({ number: 3535, state: "CLOSED", labels: CLAIM }));
  const got = followUpsOn([{ label: "ceo", status: "working" }, { label: "orchestrator", status: "idle" }, { label: "worker-3", status: "idle" }]);
  assert.deepEqual(asked("closedClaimedRowsOf"), [], "no read of the closed claims (`worker-3` is below the family's first number, so it is no instance)");
  assert.equal(got.closedClaims, null);
  assert.equal(closedClaimsWhenWorkerListed([], () => { throw new Error("must not be asked"); }), null);
});

test("#3535 (5) CONTROL: herdr lists worker-<n>: the SAME read IS made, ONCE, for THOSE rows' numbers only", () => {
  const agents = [{ label: "ceo", status: "idle" }, { label: "worker-3535", status: "working" }, { label: "worker-3600", status: "idle" }];
  const { asked } = codeHostHolding(issue({ number: 3535, state: "CLOSED", labels: CLAIM }), issue({ number: 3600, state: "OPEN", labels: CLAIM }), issue({ number: 3700, state: "CLOSED", labels: CLAIM }));
  const got = followUpsOn(agents);
  assert.equal(asked("closedClaimedRowsOf").length, 1, "one read for the home tracker's listed instances");
  assert.deepEqual([asked("closedClaimedRowsOf")[0].numbers, asked("closedClaimedRowsOf")[0].claimLabel], [[3535, 3600], "in-progress"], "every listed instance's row, and no other row (#3700 is closed and claimed, but nothing lists it)");
  assert.deepEqual(got.closedClaims?.rows?.map((r) => r.number), [3535], "only the CLOSED row that still carries the claim: worker-3600's row is open");
  assert.deepEqual(got.closedClaims?.agents, agents, "with the listing the interrupt is decided from");
});

test("#3535 (5) the executor asks the closed-claim reads of a listed worker TOGETHER with the other follow-ups, once per listed instance's row, never after them", () => {
  const { batched, solo } = addedBy([{ label: "ceo", status: "idle" }, { label: "worker-3535", status: "working" }, { label: "worker-3600", status: "idle" }]);
  assert.equal(batched.length, 2, "one read per listed instance's row, in the follow-ups' own batch (the listing has no orchestrator, so no label read is added)");
  assert.deepEqual(solo, [], "asked together with the other follow-ups, not after them");
});

test("#3535 (5) a listed worker's row that is closed WITHOUT the claim label, or does not exist, is not a closed claim", () => {
  const agents = [{ label: "worker-3535", status: "working" }, { label: "worker-3600", status: "working" }];
  codeHostHolding(issue({ number: 3535, state: "CLOSED", labels: ["started"] }), issue({ number: 3600, state: "CLOSED", labels: ["in-progress", "session:worker-3600"] }));
  assert.deepEqual(closedClaimsWhenWorkerListed(agents)?.rows?.map((r) => r.number), [3600]);
  codeHostHolding();
  assert.deepEqual(closedClaimsWhenWorkerListed(agents)?.rows, [], "an absent row is no claim");
});

test("#3535 (5) the shape the decision reads: labels, the claim record's comments and the closing pull requests", () => {
  codeHostHolding(issue({ number: 3535, state: "CLOSED", labels: CLAIM }));
  const [row] = closedClaimsWhenWorkerListed([{ label: "worker-3535", status: "working" }])!.rows!;
  const { orders } = closedTick([row], [{ label: "worker-3535", status: "working" }]);
  assert.deepEqual([orders[0].release?.branch, orders[0].release?.interrupt], [BRANCH, true], "the claim record is found in the comments as the read returns them");
  codeHostHolding(issue({ number: 3535, state: "CLOSED", labels: CLAIM, pulls: [{ number: 313, head: BRANCH }] }));
  const [merged] = closedClaimsWhenWorkerListed([{ label: "worker-3535", status: "working" }])!.rows!;
  assert.deepEqual(closedTick([merged], [{ label: "worker-3535", status: "working" }]).orders.map((o) => o.release?.why), ["closed"], "a row closed by its own pull request is released here (#1463): no merge settle clears atomaut labels");
});

test("#3535 (5) the call is refused, or herdr is unreadable: UNREAD (rows null), never an empty list and never 'not asked'", () => {
  const agents = [{ label: "worker-9", status: "working" }];
  codeHostHolding().world.failures.set("closedClaimedRowsOf", Object.assign(new Error("Command failed: gh"), { status: 1, stderr: "HTTP 502", stdout: "" }));
  assert.deepEqual(closedClaimsWhenWorkerListed(agents, undefined, () => {}), { rows: null, agents });
  assert.deepEqual(closedClaimsWhenWorkerListed(null), { rows: null, agents: null });
});

test("#3535 (5) the read is counted in GH_READS as conditional on a listed worker, and is NOT one of the unconditional reads", () => {
  assert.match(GH_READS.conditionalOnListedWorker, /readClosedClaimedRows/);
  assert.match(GH_READS.conditionalOnListedWorker, /worker-<n>/);
  assert.ok(GH_READS.unconditional.every((r: string) => !r.includes("readClosedClaimedRows")));
});

test("#3535 the gate's `main` hands the follow-ups' closed claims to the orders: the read is not dropped between the wave and `decide`", () => {
  const main = workGateSource();
  assert.match(main, /const \{[^}]*\bclosedClaims\b[^}]*\} = readOpenRowFollowUps\(allOpen\)/, "read in the follow-ups' wave");
  assert.match(main, /withClosedClaims\(claimStallsWithFacts\(lanes\.openRowsRead, lanes\.claimedComments, \{ prs: lanes\.prs, otherScopes: lanes\.otherScopes, seams: \{ openRowsPaced: !lanes\.primaryRead \}, waitFacts: lanes\.waitReads\?\.facts \?\? undefined \}\), lanes\.closedClaims\)/, "and handed to the orders");
  assert.match(main, /\.\.\.closedClaimsNow\(closedClaims, \{ trackerRepo: repositoryNow\(\), stateDir: REVIEWER_STATE_DIR \}\)/, "which turns them into orders beside the open claims' own");
});

test("#745 (8) the follow-ups' wave reads each declared tracker once, from the one listing", () => {
  const trackers = declaredTrackerRepos();
  assert.equal(trackers[0], undefined, "the home tracker leads, unaimed");
  const { batched, solo } = addedBy(org());
  assert.deepEqual(batched.map((c) => c.repo), trackers, "one read per tracker the project declares, and no tracker twice");
  assert.deepEqual(solo, [], "all of them in the first wave's batch");
});

test("#3883 (7) the follow-ups' wave makes the read once, from the SAME listing it hands #3535 (a second herdr read would be a second answer)", () => {
  const { batched, listings } = addedBy(org("worker-3535"));
  assert.equal(listings, 1, "herdr is listed ONCE for the claims and the labels together");
  assert.equal(batched.filter((c) => c.repo !== undefined).length, declaredTrackerRepos().length - 1, "once per declared tracker (agent-org#745), never twice for one");
  const got = readOpenRowFollowUps(OPEN_ROWS, { run: (() => "[]") as never }) as ClosedClaimLabelsRead;
  assert.equal(got.closedClaimLabels, null, "a test's `gh` stub carries no herdr listing: not asked, so not 'unlisted'");
});
