// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure checks over values in memory
/** HEY-30: a draw report is a page name, a kind, a time and a flag, and nothing else. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { pageDrawOf, parseDraws } from "./page-draws.ts";

const draw = { page: "Plugins", kind: "first-load", ms: 640, skeleton: true };

test("HEY-30: a report of the shape is taken, at both ends of the time's range and for both kinds", () => {
  for (const given of [draw, { ...draw, ms: 0 }, { ...draw, ms: 30_000 }, { ...draw, kind: "navigation", skeleton: false }]) assert.deepEqual(pageDrawOf(given), given);
});

test("HEY-30: a report holds views, not data: any other key is refused, by name", () => {
  for (const key of ["ticket", "queue", "key", "connection", "at"]) {
    assert.equal(pageDrawOf({ ...draw, [key]: "x" }), `a draw report holds page, kind, ms, skeleton and no other key (it has "${key}")`);
  }
});

test("HEY-30: a value of the wrong type or out of range is refused, and so is a missing one", () => {
  const wrong = { page: ["Sidebar", 1, undefined], kind: ["reload", undefined], ms: [-1, 30_001, 1.5, "640", null, undefined], skeleton: ["false", 0, undefined] };
  for (const [key, values] of Object.entries(wrong)) {
    for (const value of values) assert.equal(typeof pageDrawOf({ ...draw, [key]: value }), "string", `${key}: ${String(value)}`);
  }
  for (const json of [null, [], "draw", 640]) assert.equal(pageDrawOf(json), "a draw report is an object");
});

test("HEY-30: the file's lines are read one by one, and a line that is not a stored draw is skipped", () => {
  const stored = { ...draw, at: 5 };
  const lines = [JSON.stringify(stored), "{ not json", "", JSON.stringify(draw), JSON.stringify({ ...stored, ms: "1" }), JSON.stringify({ ...stored, ticket: "x" }), JSON.stringify({ ...stored, at: 6 })];
  assert.deepEqual(parseDraws(lines.join("\n")), [stored, { ...stored, at: 6 }]);
});
