/** HEY-519: for each state a stalled run or its pull request is in, each call the `stalled` item's `act` names is one the board takes. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { testEach } from "../../lib/test-each.ts";
import { KEY, stoppedBoard } from "../plan-stops/stopped-board.test.support.ts";
import type { Board, Holds, Named, State } from "./act-is-accepted.test.types.ts";
import { pullStall, runStall } from "./detect.ts";

const URL = "https://github.com/a11ign/agent-org/pull/7";
const NOW = 100 * 3_600_000;
const LIVE = { workspace: "w1", pane: "w1:p1" };

const WITH_PULL: State["over"] = { pullStates: { [URL]: "open" }, opened: [{ repo: "agent-org", url: URL }] };

const MERGED: State["over"] = { phase: "finished", finishedAt: 1, partial: "pass 2 of step 3 (repeats)", trackerState: "started",
  outcome: { kind: "ready-pr", prs: [{ repo: "agent-org", url: URL }] }, pullStates: { [URL]: "merged" } };

const STATES: readonly State[] = [
  { name: "a queued run", over: {}, calls: ["board_status", "remove"] },
  { name: "a queued run with a pull request open", over: WITH_PULL, calls: ["board_status"] },
  { name: "a starting run", over: { phase: "starting" }, calls: ["stop"] },
  { name: "a running run", over: { phase: "running", idleSince: 0, ...LIVE }, calls: ["pane", "pane_input", "stop"] },
  { name: "a running run at a dialog", over: { phase: "running", waiting: true, ...LIVE }, calls: ["pane", "stop"] },
  { name: "a running run with no workspace", over: { phase: "running", idleSince: 0 }, calls: ["stop"] },
  { name: "a run between passes", over: MERGED, calls: ["queue", "dismiss"] },
  { name: "a run between passes with nothing to queue", over: { ...MERGED, declared: { kind: "closes", urls: [URL] } }, calls: ["dismiss"] },
];

/** The `act` of the `stalled` item of the run `board` holds, as the sweep reads it on a board that is not paused. */
function actOf(board: Board): string {
  const queue = { ...board.store.get(), paused: false };
  const reading = runStall(present(board.entry(), "the queue entry of the test board"), { queue, pulls: new Map([[URL, { at: 0, what: "pull request updated" }]]), now: NOW, timeouts: { run: 3, pull: 3 } });
  assert.ok(reading !== "unknown" && reading.signal !== null, "the run is stalled");
  return reading.signal.act;
}

/** The calls `act` names, in order, each written `name(key: "K", …)`. PURE. */
function callsOf(act: string): Named[] {
  return act.matchAll(/([a-z_]+)\(([^)]*)\)/g)
    .map(([, name, list]) => ({ name, arguments_: JSON.parse(`{${list.replaceAll(/(\w+):/g, '"$1":')}}`) as Record<string, unknown> })).toArray();
}

const isStillHeld: Holds = (board) => board.entry() !== undefined;

/** What the board holds, or did, once `name` was taken. */
const TAKEN: Readonly<Record<string, Holds>> = {
  queue: (board) => board.entry()?.phase === "queued",
  dismiss: (board) => board.entry() === undefined,
  respond: (board) => board.entry()?.phase === "queued",
  board_status: isStillHeld,
  pane: isStillHeld,
  remove: (board) => board.entry() === undefined,
  stop: (board) => board.entry()?.phase === "finished" && board.entry()?.outcome?.kind === "stopped",
  pane_input: (board) => board.herdrCalls.some((arguments_) => arguments_.includes("prompt") && arguments_.includes("continue")),
};

/** Make the call `name` with `arguments_` on a board of its own, whose run holds `over`, and assert that the board takes it. */
async function assertTaken(over: State["over"], { name, arguments_ }: Named): Promise<void> {
  const board = stoppedBoard({ over });
  const answer = await board.tool(name, arguments_);
  assert.ok(answer.isError !== true && TAKEN[name](board), `${name}: ${answer.text}`);
}

testEach("HEY-519: every call a stalled run's act names is taken", STATES, async ({ over, calls }) => {
  const named = callsOf(actOf(stoppedBoard({ over })));
  assert.deepEqual(named.map(({ name }) => name), calls);
  for (const call of named) await assertTaken(over, call);
});

test("HEY-519: the board refuses remove for a queued run with a pull request open, so its act names none", async () => {
  const answer = await stoppedBoard({ over: WITH_PULL }).tool("remove", { key: KEY, confirm: true });
  assert.match(answer.text, /^refused: /);
});

const HOLDERS: readonly State[] = [
  { name: "a finished run", over: { phase: "finished", finishedAt: 1, ...WITH_PULL }, calls: ["respond"] },
  { name: "a parked run, whose workspace Respond closes first", over: { phase: "finished", finishedAt: 1, ...LIVE, ...WITH_PULL }, calls: ["respond"] },
  { name: "a stopped run", over: { phase: "finished", finishedAt: 1, outcome: { kind: "stopped" }, ...WITH_PULL }, calls: [] },
];

testEach("HEY-519: every call a stalled pull request's act names is taken", HOLDERS, async ({ over, calls }) => {
  const last = { at: 0, what: "pull request updated" };
  const queueEntry = present(stoppedBoard({ over }).entry(), "the queue entry of the stopped board");
  const act = present(pullStall({ url: URL, holder: queueEntry, last }, { now: NOW, hours: 3 }), "the pull request stall reading").act;
  const named = callsOf(act);
  assert.deepEqual(named.map(({ name }) => name), calls, act);
  for (const call of named) await assertTaken(over, call);
});
