// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- pure: `withWaitingEdges` and `perPullRequestOrders` over in-memory pull requests and rows, the memory in a temp directory; nothing reaches `gh`, `git` or herdr
/**
 * The idle nudge for a red pull request waits where the order does: an open `blockedBy` edge is data the org already reads, and a nudge that told the holder to fix what its row is blocked on would contradict it.
 */
import { test } from "node:test";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { perPullRequestOrders } from "../../work-gate/pr-orders.ts";
import { claimStallTick } from "../../work-gate/claim-stall-tick.ts";
import { claimRecordComment } from "../../row-claim-program.ts";
import { withWaitingEdges, PR_WAITS_FILE } from "../../work-gate/pr-waits.ts";
import { isWaitingRed } from "../../pulls/red-pr.ts";
import { endedRuns } from "../../wake/session-endings.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { BlockerNode, InDirectory, LabPrOptions, Order, Pr, PromptedOrder } from "./work-gate-red-pr-waiting.types.ts";
import assert from "node:assert/strict";

const HOME_REPO = "a11ign/a11ign";
const RED = [{ name: "gate", status: "COMPLETED", conclusion: "FAILURE", startedAt: "2026-10-09T16:00:00Z" }];
const ORDERED = "pr-checks-failing";

/**
 * A lab pull request, as `codeReadings` stamps it: its own `repoKey` and `repo`, and the row it closes named in `closingIssuesReferences`.
 *
 * @param number the lab pull request's number
 * @param head the commit sha the pull request is at
 * @param options the row it closes
 * @param options.row the number of the row it closes
 */
const labPr = (number: number, head: string, { row }: LabPrOptions): Pr => ({
  number, repoKey: "lab", repo: "a11ign/lab", headRefOid: head, isDraft: false, statusCheckRollup: RED, headRefName: `agent/some-slug-${row}`,
  labels: [{ name: `session:worker-${row}` }], closingIssuesReferences: [{ number: row, repository: { nameWithOwner: HOME_REPO } }],
});
const row = (number: number, blockers: BlockerNode[]) => ({
  number, labels: [{ name: "in-progress" }, { name: `session:worker-${number}` }], blockedBy: { nodes: blockers, totalCount: blockers.length },
});

const HEAD_A = "a5b63eaf00000000000000000000000000000000";
const HEAD_B = "b6c74fb000000000000000000000000000000000";
const OPEN_EDGE = row(4278, [{ number: 4525, state: "OPEN" }]);
const CLOSED_EDGE = row(4278, [{ number: 4525, state: "CLOSED" }]);
const NO_EDGE = row(4278, []);

/**
 * One tick of the gate over `prs`: the stamp, then the orders. A wait that is never emitted as an order cannot escalate to a STUCK line, so the tests assert that no order is emitted.
 *
 * @param directory the directory that remembers the waits between ticks
 * @param prs the pull requests of the tick
 * @param rows the rows the gate reads on the tick
 */
const ordersOf = (directory: string, prs: Pr[], rows: unknown[]): Order[] =>
  (perPullRequestOrders(withWaitingEdges(prs, rows as never, { directory, rowsRepository: HOME_REPO }), null, { baseTip: null }) as Order[]).filter((o) => o.cause === ORDERED);

function inTemporary<T>(body: InDirectory<T>): T {
  const directory = mkdtempSync(join(tmpdir(), "pr-waits-"));
  try {
    return body(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("a red PR whose owning row has an open edge emits no pr-checks-failing order, so no delivery count can reach a STUCK line", () => {
  inTemporary((directory) => {
    for (let tick = 0; tick < 3; tick += 1) assert.deepEqual(ordersOf(directory, [labPr(49, HEAD_A, { row: 4278 })], [OPEN_EDGE]), [], `tick ${tick}`);
  });
});

test("the SAME PR with the edge closed emits it", () => {
  inTemporary((directory) => {
    assert.deepEqual(ordersOf(directory, [labPr(49, HEAD_A, { row: 4278 })], [OPEN_EDGE]), [], "waiting first, so the memory holds the head");
    const [order] = ordersOf(directory, [labPr(49, HEAD_A, { row: 4278 })], [CLOSED_EDGE]);
    assert.ok(order, "a closed edge is a wait that has cleared");
    assert.equal(order.causeKey, "worker-4278/pr-checks-failing/pr-lab#49/a5b63eaf");
  });
});

/**
 * Three ticks: a wait recorded at HEAD_A, then the pushed HEAD_B under the same open edge, then HEAD_B again.
 *
 * @param directory the directory the three ticks share
 */
function pushedHeadTicks(directory: string) {
  const waited = ordersOf(directory, [labPr(49, HEAD_A, { row: 4278 })], [OPEN_EDGE]);
  const [order] = ordersOf(directory, [labPr(49, HEAD_B, { row: 4278 })], [OPEN_EDGE]);
  return { waited, order, again: ordersOf(directory, [labPr(49, HEAD_B, { row: 4278 })], [OPEN_EDGE]) };
}

test("the SAME PR with an open edge and a NEW head sha emits it", () => {
  inTemporary((directory) => {
    const { waited, order, again } = pushedHeadTicks(directory);
    assert.deepEqual(waited, [], "the wait is recorded at HEAD_A");
    assert.ok(order, "a push is new work, and a real defect on it still reaches its owner");
    assert.equal(order.causeKey, "worker-4278/pr-checks-failing/pr-lab#49/b6c74fb0");
    assert.ok(again.length === 1, "and it stays emitted at that head: the exemption does not move to the pushed head");
  });
});

test("a PR red with no edge emits it", () => {
  inTemporary((directory) => {
    assert.equal(ordersOf(directory, [labPr(49, HEAD_A, { row: 4278 })], [NO_EDGE]).length, 1);
    assert.equal(ordersOf(directory, [labPr(49, HEAD_A, { row: 4278 })], []).length, 1, "and a row that was not read is not an edge either");
  });
});

test("a PR with no memory to consult is not stamped, so nothing here changes for a caller that names no directory", () => {
  const prs = [labPr(49, HEAD_A, { row: 4278 })];
  assert.deepEqual(withWaitingEdges(prs, [OPEN_EDGE], { rowsRepository: HOME_REPO }), prs);
  assert.equal((perPullRequestOrders(prs, null, { baseTip: null }) as Order[]).filter((o) => o.cause === ORDERED).length, 1);
});

test("the first three keys write RESET when they stop being emitted", () => {
  inTemporary((directory) => {
    const emittedFile = join(directory, "emitted");
    const tick = (pr: Pr, rows: unknown[]) => {
      const keys = ordersOf(directory, [pr], rows).map((o) => o.causeKey);
      return { keys, reset: endedRuns(keys, emittedFile) };
    };
    const KEY_AT_HEAD_A = "worker-4278/pr-checks-failing/pr-lab#49/a5b63eaf";
    const KEY_AT_HEAD_B = "worker-4278/pr-checks-failing/pr-lab#49/b6c74fb0";
    assert.deepEqual(tick(labPr(49, HEAD_A, { row: 4278 }), [NO_EDGE]), { keys: [KEY_AT_HEAD_A], reset: [] });
    assert.deepEqual(tick(labPr(49, HEAD_A, { row: 4278 }), [OPEN_EDGE]), { keys: [], reset: [KEY_AT_HEAD_A] });
    assert.deepEqual(tick(labPr(49, HEAD_A, { row: 4278 }), [CLOSED_EDGE]), { keys: [KEY_AT_HEAD_A], reset: [] });
    assert.deepEqual(tick(labPr(49, HEAD_A, { row: 4278 }), [OPEN_EDGE]), { keys: [], reset: [KEY_AT_HEAD_A] });
    assert.deepEqual(tick(labPr(49, HEAD_B, { row: 4278 }), [OPEN_EDGE]), { keys: [KEY_AT_HEAD_B], reset: [] });
    assert.deepEqual(tick(labPr(49, HEAD_B, { row: 4278 }), [CLOSED_EDGE]), { keys: [KEY_AT_HEAD_B], reset: [] });
  });
});

test("replayed against 2026-10-09 (lab#48, #49, #52 with their edges open) the gate emits no pr-checks-failing order for them", () => {
  inTemporary((directory) => {
    const rows = [row(4525, [{ number: 4569, state: "OPEN" }, { number: 505, state: "OPEN" }]), row(4567, [{ number: 4569, state: "OPEN" }, { number: 505, state: "OPEN" }]), OPEN_EDGE];
    const prs = [labPr(48, "f48145a400000000000000000000000000000000", { row: 4525 }), labPr(52, "ca8f40a400000000000000000000000000000000", { row: 4567 }), labPr(49, HEAD_A, { row: 4278 })];
    for (let tick = 0; tick < 30; tick += 1) assert.deepEqual(ordersOf(directory, prs, rows), [], `tick ${tick}`);
    const cleared = rows.map((r) => ({ ...r, blockedBy: { nodes: [], totalCount: 0 } }));
    assert.deepEqual(ordersOf(directory, prs, cleared).map((o) => o.session).toSorted(compareCodeUnits), ["worker-4278", "worker-4525", "worker-4567"]);
  });
});

test("the memory is forgotten the tick the edge is gone, so a later wait begins at the head it meets", () => {
  inTemporary((directory) => {
    const remembered = () => JSON.parse(readFileSync(join(directory, PR_WAITS_FILE), "utf8"));
    ordersOf(directory, [labPr(49, HEAD_A, { row: 4278 })], [OPEN_EDGE]);
    assert.deepEqual(remembered(), { "lab#49": HEAD_A });
    ordersOf(directory, [labPr(49, HEAD_B, { row: 4278 })], [CLOSED_EDGE]);
    assert.deepEqual(remembered(), {});
    assert.deepEqual(ordersOf(directory, [labPr(49, HEAD_B, { row: 4278 })], [OPEN_EDGE]), [], "the new wait is in force at HEAD_B");
  });
});

test("isWaitingRed: absent is not equal -- no stamp, no edges, no remembered head, or a different head excuses nothing", () => {
  const stamp = { edges: [4525], head: HEAD_A };
  assert.equal(isWaitingRed({ headRefOid: HEAD_A, waitingOn: stamp }), true);
  assert.equal(isWaitingRed({ headRefOid: HEAD_A }), false);
  assert.equal(isWaitingRed({ headRefOid: HEAD_A, waitingOn: { ...stamp, edges: [] } }), false);
  assert.equal(isWaitingRed({ headRefOid: HEAD_A, waitingOn: { edges: [4525] } }), false);
  assert.equal(isWaitingRed({ headRefOid: HEAD_B, waitingOn: stamp }), false);
  assert.equal(isWaitingRed({ waitingOn: { edges: [4525], head: "" } }), false, "two empty heads are not the same head");
});

test("an unwritable memory costs one stderr line and no order: the wait still holds for the tick that made it", () => {
  inTemporary((temporary) => {
    const file = join(temporary, "file");
    writeFileSync(file, "x");
    const stamped = withWaitingEdges([labPr(49, HEAD_A, { row: 4278 })], [OPEN_EDGE] as never, { directory: join(file, "under-a-file"), rowsRepository: HOME_REPO });
    assert.equal(isWaitingRed(stamped[0] as never), true);
  });
});

test("agent-org#743 an idle holder on a red pull request whose row waits on an OPEN edge is not nudged to fix it; with the edge closed it is, naming the check", () => {
  const NOW = Date.parse("2026-10-09T17:00:00Z");
  const BRANCH = "agent/some-slug-4278";
  const claim = { body: claimRecordComment({ session: "worker-9", branch: BRANCH, worktree: "../wt-4278" }), createdAt: new Date(NOW - 600 * 60_000).toISOString(),
    author: { login: "a11ign-ai-workers" } };
  const pr = { number: 49, headRefName: BRANCH, reviewDecision: "REVIEW_REQUIRED", labels: [{ name: "session:worker-9" }], checksPending: false,
    createdAt: new Date(NOW - 300 * 60_000).toISOString(), statusCheckRollup: RED };
  const agents = [{ label: "ceo", status: "done" }, { label: "orchestrator", status: "done" }, { label: "worker-9", status: "idle" }];
  const tick = (edge: "OPEN" | "CLOSED") => claimStallTick({
    rows: [{ number: 4278, title: "row", body: "", labels: [{ name: "in-progress" }, { name: "session:worker-9" }], blockedBy: { nodes: [{ number: 4525, state: edge }] } }],
    claimedComments: [{ number: 4278, comments: [claim] }], openPrs: [pr], mergedPrs: null,
    io: { git: () => ({ status: 0, out: "" }), exists: () => false, mtime: () => null }, repo: "/repo", now: NOW, restartAt: null, agents, stateDir: "/state",
    ledger: () => "", log: () => undefined, read: () => ({ 4278: { session: "worker-9", idleSince: NOW - 50 * 60_000 } }), write: () => undefined } as never) as PromptedOrder[];
  assert.deepEqual(tick("OPEN").filter((o) => o.release === undefined), [], "the edge is a field: the holder is waiting, red or not");
  const [order, ...rest] = tick("CLOSED");
  assert.equal(rest.length, 0);
  assert.match(order.prompt, /ITS PULL REQUEST IS RED: #49 \(`gate`\)/, "CONTROL: the edge gone, the red check is the holder's to fix");
});
