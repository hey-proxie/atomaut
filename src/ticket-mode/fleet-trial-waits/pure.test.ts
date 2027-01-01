/** module: HEY-558 -- which runs wait for boxes, what they are registered with, and what of the client's answer is used */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { answerOf, waitAnswerOf } from "./answer.ts";
import { boxWaiters } from "./waiting.ts";

const note = (over: object = {}) => ({ reason: "waiting", at: 1, waits: [{ kind: "fleetFree", boxes: 2 }], ...over });
const entry = (key: string, over: object = {}): Entry => ({ ticket: { key }, phase: "running", working: note(), ...over }) as unknown as Entry;

test("HEY-558: only a running run whose box wait is still read waits", () => {
  const waiters = boxWaiters([
    entry("NBF-1"),
    entry("NBF-2", { phase: "queued" }),
    entry("NBF-3", { working: note({ woke: { at: 2, why: "finished" } }) }),
    entry("NBF-4", { working: note({ waits: [{ kind: "fleetFree" }] }) }),
    entry("NBF-5", { working: note({ waits: [{ kind: "fleetJob", id: "fj-1" }] }) }),
    entry("NBF-6", { working: undefined }),
    entry("NBF-7", { working: note({ waits: [{ kind: "fleetJob", id: "fj-1" }, { kind: "fleetFree", boxes: ["a", "b"] }] }) }),
  ]);
  assert.deepEqual(waiters, [{ key: "NBF-1", want: ["--boxes", "2"] }, { key: "NBF-7", want: ["--box", "a,b"] }]);
});

test("HEY-558: a run that plans several tickets waits once, under its first ticket", () => {
  const waiters = boxWaiters([entry("NBF-1", { batch: "plan-1" }), entry("NBF-2", { batch: "plan-1" }), entry("NBF-3", { batch: "plan-2" })]);
  assert.deepEqual(waiters.map(({ key }) => key), ["NBF-1", "NBF-3"]);
});

const ASK = { id: "ta-1", holder: "A11-1050", text: "a box is idle" };

test("HEY-558: an answer is read past a banner, and says why the fleet was not read", () => {
  assert.deepEqual(waitAnswerOf(`> fleet\n\n${JSON.stringify({ asks: [ASK], unread: null })}`), { asks: [ASK], skipped: 0, unread: null });
  assert.deepEqual(waitAnswerOf(JSON.stringify({ asks: [], unread: "no ledger" })), { asks: [], skipped: 0, unread: "no ledger" });
  assert.equal(waitAnswerOf("fleet is down"), undefined);
  assert.equal(waitAnswerOf("{}"), undefined);
});

test("HEY-558: an ask that could be read as an option, has no ticket, or is not one line is left out", () => {
  const bad = [{ ...ASK, id: "--stop" }, { ...ASK, id: "" }, { ...ASK, id: 7 }, { ...ASK, holder: "not a key" }, { ...ASK, holder: 3 }, { ...ASK, text: " " }, { ...ASK, text: "one\ntwo" }, { ...ASK, text: "one\rtwo" }, { ...ASK, text: null }, null];
  assert.deepEqual(waitAnswerOf(JSON.stringify({ asks: [...bad, ASK] })), { asks: [ASK], skipped: bad.length, unread: null });
});

test("HEY-673: an output that holds no answer is an error that names the subcommand", () => {
  assert.throws(() => answerOf("notices", "nonsense"), { message: "fleet trial notices printed no answer" });
});
