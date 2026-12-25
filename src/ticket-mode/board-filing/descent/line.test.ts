// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the tracker is the fake and the board a fake over fixture reads; nothing is sent
/** HEY-324: a filed finding's line of descent. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeTicket } from "../../../plugins/fakes/tracker.ts";
import { loadLedger } from "../ledger.ts";
import { chainBoard, IN_HEAD } from "./chain.test.support.ts";
import { foundByLine, lineOf, parentIn, withLine } from "./line.ts";

const reader = (tickets: Readonly<Record<string, string>>) => async (key: string) => (Object.hasOwn(tickets, key) ? { description: tickets[key] } : null);

test("HEY-324: the ledger's line is taken as it is, and the walk stops there", async () => {
  const descent = { "A-3": { line: ["A-2", "A-1"], title: "t", at: 0, parked: false } };
  const reads = { descent, read: reader({ "A-4": foundByLine("A-3") }) };
  assert.deepEqual(await lineOf(reads, "A-4"), ["A-4", "A-3", "A-2", "A-1"]);
});

test("HEY-324: with no ledger entry the line is read from the descriptions, up to a ticket no run found, or one the tracker does not have", async () => {
  const chain = { descent: {}, read: reader({ "A-3": foundByLine("A-2"), "A-2": foundByLine("A-1"), "A-1": "Somebody's ticket." }) };
  assert.deepEqual(await lineOf(chain, "A-3"), ["A-3", "A-2", "A-1"]);
  const unknown = { descent: {}, read: reader({ "A-3": foundByLine("B-9") }) };
  assert.deepEqual(await lineOf(unknown, "A-3"), ["A-3", "B-9"]);
});

test("HEY-324: a loop ends the walk, and the last such sentence of a description is the board's", async () => {
  const loop = { descent: {}, read: reader({ "A-1": foundByLine("A-2"), "A-2": foundByLine("A-1") }) };
  assert.deepEqual(await lineOf(loop, "A-1"), ["A-1", "A-2"]);
  assert.equal(parentIn(`${foundByLine("A-7")} is quoted.\n${foundByLine("A-8")}`), "A-8");
});

test("HEY-324: a read that fails files nothing, holds the finding, and files it once the tracker answers", async () => {
  let isDown = true;
  const made = chainBoard((tracker) => ({ read: async (key) => { if (isDown) throw new Error("503"); return tracker.read(key); } }));
  assert.deepEqual(await made.run("HEY-257", [IN_HEAD]), []);
  assert.match(made.said.join("\n"), /waits: its line of descent could not be read: 503/);
  isDown = false;
  const filed = await made.run("HEY-999", []);
  assert.equal(filed.length, 1);
});

test("HEY-324: a finding joined to an existing ticket gets no line", async () => {
  const made = chainBoard();
  made.tracker.seed(fakeTicket("HEY-300", { title: IN_HEAD.title }));
  await made.run("HEY-257", [IN_HEAD]);
  assert.deepEqual(loadLedger(made.stateDir).descent ?? {}, {});
});

test("HEY-324: the line is written though it is another member's than the run the description names", () => {
  assert.equal(withLine(`Text.\n\n${foundByLine("A-5")}\n`, ["B-1"]), `Text.\n\n${foundByLine("A-5")}\n\nLine of descent: B-1\n`);
});
