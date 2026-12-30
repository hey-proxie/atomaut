/** HEY-489: the worker's own faults are checked as a whole, and every wrong entry is named */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Fault } from "../index.types.ts";
import type { CheckoutFacts } from "../index/fault-making.types.ts";
import { ownFaultsOf } from "./own-faults.ts";

const facts: CheckoutFacts = {
  read: async (path) => (path === "a.py" ? { text: "one\ntwo two\naaa\n" } : { why: `${path} is not there` }),
  parses: async (_path, text) => !text.includes("((("),
};
const entry = (name: string, old: string, text: string): object => ({ name, path: "a.py", old, new: text });
const at = (path: string, name: string): object => ({ name, path, old: "one", new: "1" });
const of = (entries: unknown): Promise<Fault[] | string> => ownFaultsOf(JSON.stringify(entries), facts);

test("HEY-489: a fault is placed where its old text is, and one whose text does not parse is not to be run", async () => {
  assert.deepEqual(await of([at("./a.py", "first"), entry("broken", "one", "(((")]), [
    { file: "a.py", line: 1, words: "first", start: 0, end: 3, text: "1" },
    { file: "a.py", line: 1, words: "broken", start: 0, end: 3, text: "(((", unrunnable: "the faulty text does not parse" },
  ]);
});

test("HEY-489: every wrong entry is named at once", async () => {
  const wrong = await of([
    { name: "short" }, entry("", "one", "1"), entry("empty", "", "1"), entry("same", "one", "one"), at("../a.py", "out"), at("/a.py", "root"),
    at("b.py", "gone"), entry("twice", "two", "2"), entry("never", "nine", "9"), entry("overlaps", "aa", "b"), entry("right", "one", "1"),
  ]);
  assert.equal(wrong, [
    "fault 1: it is not the four texts name, path, old and new",
    "fault 2: its name is empty",
    'fault "empty": old is empty',
    'fault "same": old and new are the same',
    'fault "out": ../a.py is outside the checkout',
    'fault "root": /a.py is outside the checkout',
    'fault "gone": b.py is not there',
    'fault "twice": old occurs 2 times in a.py, and it must occur exactly once',
    'fault "never": old occurs 0 times in a.py, and it must occur exactly once',
    'fault "overlaps": old occurs 2 times in a.py, and it must occur exactly once',
  ].join("\n"));
});

test("HEY-489: a file that is no JSON array is refused", async () => {
  for (const source of ["{", "{}"]) assert.equal(await ownFaultsOf(source, facts), "the faults file is not a JSON array of { name, path, old, new }");
});
