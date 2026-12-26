// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the tracker is the fake and the board a fake over fixture reads; nothing is sent
/** HEY-324: the `blankComments` chain replayed. HEY-257's finds are queued as before; the later ones go to the backlog, and the managing agent sees one line for them. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { attentionItems } from "../../../mcp/needs-attention.ts";
import { fakeBoard } from "../../../mcp/board/fake-board.test.support.ts";
import { filedUnqueued } from "../../operator/filed.ts";
import { filingsRoute } from "../route.ts";
import type { FilingsView } from "../route.types.ts";
import { compareCodeUnits } from "../../../lib/code-unit-order.ts";
import { chainBoard, IN_HEAD, WRONG_NAME, BEFORE_PAREN, UNBALANCED, LAST_TWO } from "./chain.test.support.ts";
import type { BetweenStep } from "./replay.test.types.ts";

const found = (key: string) => [{ key, title: key, status: "Todo", statusType: "unstarted", project: null }];

/** What the operator is offered of the tickets `made` filed that are not in `onBoard`. */
async function offered(made: ReturnType<typeof chainBoard>, onBoard: ReadonlySet<string> = new Set()): Promise<string[]> {
  const keys = ["FAKE-1", "FAKE-2", "FAKE-3", "FAKE-4", "FAKE-5", "FAKE-6"];
  const board = fakeBoard(Object.fromEntries(keys.map((key) => [`GET /api/search?q=${key}`, found(key)])));
  const { items } = await filedUnqueued({ board, stateDir: made.stateDir, onBoard, now: made.now(), notOpen: new Map() });
  return items.map((item) => item.key!).toSorted(compareCodeUnits);
}

/**
 * The chain as it ran: HEY-257 found HEY-269 and HEY-270, they found HEY-307 and HEY-309, and HEY-309 found two more.
 * @param between what happens to the board's `made` before each later generation runs
 */
async function replay(between: BetweenStep = () => {}) {
  const made = chainBoard();
  const first = await made.run("HEY-257", [IN_HEAD, WRONG_NAME]);
  between(made);
  const later = [...(await made.run(first[0], [BEFORE_PAREN])), ...(await made.run(first[1], [UNBALANCED]))];
  between(made);
  const beforeLast = chainLines(made);
  const last = await made.run(later[1], LAST_TWO);
  return { made, first, later, last, beforeLast };
}

test("HEY-324: HEY-257's finds are offered to be queued, and the later ones of the chain are filed, left in the backlog and listed as one line", async () => {
  const { made, first, later, last, beforeLast } = await replay();
  assert.deepEqual([first.length, later.length, last.length], [2, 2, 2], made.said.join("\n"));
  assert.deepEqual(await offered(made), [...first].toSorted(compareCodeUnits));
  assert.deepEqual(made.descentOf(last[0])?.line, [later[1], first[1], "HEY-257"]);
  assert.match(made.tracker.ticketOf(later[0])!.description, new RegExp(String.raw`Found by ${first[0]}'s worker outside its ticket's Region\.\n\nLine of descent: ${first[0]}, HEY-257\n`));
  assert.equal(beforeLast.length, 1, "one line for both of HEY-269's and HEY-270's finds");
  assert.match(beforeLast[0].reason, new RegExp(String.raw`2 generations deep on one subject; 2 wait in the backlog and are not queued: ${later.join(", ")}\.`));
  const lines = chainLines(made);
  const waiting = [later[0], ...last];
  assert.deepEqual(lines.map(({ kind, lane, target, reason, act }) => ({ kind, lane, target, reason, act })), [{ kind: "findings-backlog", lane: "watching", target: "chain:HEY-257",
    reason: `HEY-257's findings are 3 generations deep on one subject; 3 wait in the backlog and are not queued: ${waiting.join(", ")}. Newest: "${LAST_TWO[1].title.slice(0, 99)}${LAST_TWO[1].title.length > 100 ? "…" : LAST_TWO[1].title.slice(99)}"`,
    act: `queue(keys: [${waiting.map((key) => `"${key}"`).join(", ")}]) starts the ones you want; leave the rest` }]);
});

test("HEY-324: with no line in the ledger, the line is read from the descriptions, and the chain parks the same", async () => {
  const { made, first, later, last } = await replay((board) => board.forgetLines());
  assert.deepEqual(made.descentOf(last[0])?.line, [later[1], first[1], "HEY-257"]);
  assert.equal(made.descentOf(last[0])?.parked, true);
});

test("HEY-324: a parked ticket somebody queued leaves the chain's line, and stays parked", async () => {
  const { made, later } = await replay();
  assert.match(chainLines(made, new Set([later[0]]))[0].reason, /; 2 wait in the backlog/);
  made.entries.push({ ticket: { key: later[0] }, phase: "queued" } as never);
  await made.run("HEY-257", [IN_HEAD, WRONG_NAME]);
  made.entries.splice(made.entries.findIndex(({ ticket }) => ticket.key === later[0]), 1);
  assert.match(chainLines(made)[0].reason, /; 2 wait in the backlog/, "the pass recorded that it left");
  assert.equal(made.descentOf(later[0])?.parked, true);
});

test("HEY-324: a parked ticket that ended in the tracker leaves the line at the next hourly read", async () => {
  const { made, later } = await replay();
  await made.tracker.setState!(later[0], "Canceled");
  await made.run("HEY-999", []);
  assert.match(chainLines(made)[0].reason, /; 3 wait/, "asked a moment ago");
  for (let minute = 0; minute < 61; minute += 1) await made.run("HEY-999", []);
  assert.match(chainLines(made)[0].reason, /; 2 wait/);
});

/** The chain lines `needs_attention` lists, of `made`, with the board's keys as `onBoard`. */
function chainLines(made: ReturnType<typeof chainBoard>, onBoard: ReadonlySet<string> = new Set()) {
  const [, view] = filingsRoute({ stateDir: made.stateDir, now: made.now, onBoard: () => onBoard }, { method: "GET", path: "/api/filings" })!;
  return attentionItems({ asks: [], queue: { entries: [], paused: false, max: 3 }, health: null, filings: view as FilingsView }, made.now()).filter(({ target }) => target?.startsWith("chain:"));
}
