/** HEY-519: for a queued, a starting and a running run, each call the `stalled` item's `act` names is one the board takes. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { testEach } from "../../lib/test-each.ts";
import { KEY, stoppedBoard } from "../plan-stops/stopped-board.test.support.ts";
import { runStall } from "./detect.ts";
import type { Board, Holds, Named, State } from "./act-is-accepted.test.types.ts";

const URL = "https://github.com/a11ign/agent-org/pull/7";
const NOW = 100 * 3_600_000;
const LIVE = { workspace: "w1", pane: "w1:p1" };

const WITH_PULL: State["over"] = { pullStates: { [URL]: "open" }, opened: [{ repo: "agent-org", url: URL }] };

const STATES: readonly State[] = [
  { name: "a queued run", over: {}, calls: ["board_status", "remove"] },
  { name: "a queued run with a pull request open", over: WITH_PULL, calls: ["board_status"] },
  { name: "a starting run", over: { phase: "starting" }, calls: ["stop"] },
  { name: "a running run", over: { phase: "running", idleSince: 0, ...LIVE }, calls: ["pane", "pane_input", "stop"] },
  { name: "a running run with no workspace", over: { phase: "running", idleSince: 0 }, calls: ["stop"] },
];

/** The `act` of the `stalled` item of the run `board` holds, as the sweep reads it on a board that is not paused. */
function actOf(board: Board): string {
  const queue = { ...board.store.get(), paused: false };
  const reading = runStall(board.entry()!, { queue, pulls: new Map([[URL, { at: 0, what: "pull request updated" }]]), now: NOW, timeouts: { run: 3, pull: 3 } });
  assert.ok(reading !== "unknown" && reading.signal !== null, "the run is stalled");
  return reading.signal.act;
}

/** The calls `act` names, in order: `name(key: "K", …)`, with `board_status` read as it is written. PURE. */
function callsOf(act: string): Named[] {
  return act.matchAll(/([a-z_]+)\(([^)]*)\)/g)
    .map(([, name, list]) => ({ name, arguments_: JSON.parse(`{${list.replaceAll(/(\w+):/g, '"$1":')}}`) as Record<string, unknown> })).toArray();
}

const isRead: Holds = (board) => board.entry() !== undefined;

/** What the board holds, or did, once `name` was taken. */
const TAKEN: Readonly<Record<string, Holds>> = {
  board_status: isRead,
  pane: isRead,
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
