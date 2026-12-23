// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the tracker is the fake; nothing is sent
/** HEY-324: a security or data-loss finding keeps today's way, whatever its descent. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadSignals } from "../../board-signals/store.ts";
import { loadMarks, saveMarks, withReleased } from "../marks.ts";
import { loadHeld } from "../held.ts";
import { findingKeys, parkedKeys } from "./chains.ts";
import { isExempt } from "./exempt.ts";
import { placementOf } from "./placement.ts";
import { foundByLine } from "./line.ts";
import { chainBoard, IN_HEAD, WRONG_NAME, NO_MORE_DECISION } from "./chain.test.support.ts";

const SECURITY = { title: "blankComments lets an injection through a comment", description: "In `src/lib/blank-comments.ts`." };
const LOSS = { title: "blankComments can corrupt the file it writes back", description: "In `src/lib/blank-comments.ts`." };

test("HEY-324: a third-generation security finding and a data-loss one are filed, not parked, declined or ordered last, and one that names access is held as before", async () => {
  const made = chainBoard();
  const [second] = await made.run("HEY-257", [IN_HEAD]);
  const [third] = await made.run(second, [WRONG_NAME]);
  made.tracker.seed({ ...made.tracker.ticketOf(third)!, description: `${made.tracker.ticketOf(third)!.description}\n\n${NO_MORE_DECISION}` });
  const access = { ...SECURITY, title: "blankComments token handling", escalation: "access" };
  const filed = await made.run(third, [SECURITY, LOSS, access]);
  assert.equal(filed.length, 2, made.said.join("\n"));
  assert.deepEqual(filed.map((key) => [made.descentOf(key)?.parked, made.descentOf(key)?.exempt, made.descentOf(key)?.line.length]), [[false, true, 3], [false, true, 3]]);
  assert.deepEqual(filed.filter((key) => parkedKeys(made.stateDir).has(key) || findingKeys(made.stateDir, []).has(key)), []);
  assert.equal(loadSignals(made.stateDir).filter(({ kind }) => kind === "filing-held").length, 1);
  saveMarks(made.stateDir, withReleased(loadMarks(made.stateDir), loadHeld(made.stateDir)[0].id, made.now()));
  const [released] = await made.run("HEY-999", []);
  assert.deepEqual([made.descentOf(released)?.parked, made.descentOf(released)?.exempt], [false, true]);
});

test("HEY-324: the plain ways of saying security or data loss are read, and an ordinary defect is not", () => {
  const titles = ["The board deletes a worker's uncommitted changes", "A retry overwrites the person's file", "The log leaks the API key", "Data is lost on restart", "The hook lets a run read the token"];
  assert.deepEqual(titles.filter((title) => !isExempt({ title, description: "", escalation: null })), []);
  assert.equal(isExempt({ title: "blankComments is quadratic on deep nesting", description: "", escalation: null }), false);
});

test("HEY-324: a finding filed before its line was recorded is still told as one, unless it speaks of security", () => {
  const { stateDir } = chainBoard();
  const ticket = (key: string, title: string, description = foundByLine("HEY-257")) => ({ ticket: { key, title, description } });
  const entries = [ticket("OLD-1", "A comment is misread"), ticket("OLD-2", "The log leaks the API key"), ticket("OWN-1", "Somebody's own ticket", "Text.")];
  assert.deepEqual([...findingKeys(stateDir, entries)], ["OLD-1"]);
});

test("HEY-324: a security finding is filed though its finder's ticket cannot be read, and another waits", async () => {
  const reads = { descent: {}, read: async () => { throw new Error("Linear answered 503"); } };
  const finding = { title: "The log leaks the API key", description: "", runKey: "A-2", exempt: true, released: false };
  assert.deepEqual(await placementOf(reads, [finding]), { line: ["A-2"], parked: false, exempt: true });
  await assert.rejects(placementOf(reads, [{ ...finding, exempt: false }]));
});
