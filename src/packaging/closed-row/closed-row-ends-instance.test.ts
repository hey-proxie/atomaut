/**
 * Every case calls the gate's own decision for a claimed row (`closedClaimsNow`, and `claimStallsNow` for the open-row control), never a copy of it.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { watchedRows } from "../../plugins/fakes/watched-rows.test.support.ts";
import { closedClaimsWhenWorkerListed } from "../../work-gate/tick.ts";
import { GH_READS } from "../../work-gate/reads/read-memo-and-exit.ts";
import { performRelease } from "../../wake/ci-class-and-spares.ts";
import { claimRecordComment } from "../../row-claim-program.ts";
import { REPO as TRACKER } from "../../project/project-identity.ts";
import { noGh } from "./closed-row-ends-instance-fixture.ts";
import type { IssueFixture, PerformerOptions, SpareCycle } from "./closed-row-ends-instance.types.ts";

const REPO = "/home/agent/repos/a11y-witness";
const BRANCH = "agent/a-closed-row-ends-3535";
const NOW = Date.parse("2026-10-04T19:33:00Z");

const record = (session: string) => ({ body: claimRecordComment({ session, branch: BRANCH, worktree: "../wt-3535" }),
  createdAt: "2026-10-04T19:32:06Z", author: { login: "a11ign-ai-workers" } });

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
  assert.equal(performed.runs.some((a) => a.includes("close")), false, "the workspace is left open");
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

test("#3535 (5) a listed worker's row that is closed WITHOUT the claim label, or does not exist, is not a closed claim", () => {
  const agents = [{ label: "worker-3535", status: "working" }, { label: "worker-3600", status: "working" }];
  codeHostHolding(issue({ number: 3535, state: "CLOSED", labels: ["started"] }), issue({ number: 3600, state: "CLOSED", labels: ["in-progress", "session:worker-3600"] }));
  assert.deepEqual(closedClaimsWhenWorkerListed(agents)?.rows?.map((r) => r.number), [3600]);
  codeHostHolding();
  assert.deepEqual(closedClaimsWhenWorkerListed(agents)?.rows, [], "an absent row is no claim");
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
