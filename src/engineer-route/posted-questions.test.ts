import assert from "node:assert/strict";
import { test } from "node:test";

import { violation } from "./engineer-route-fixture.ts";

const ask = (type: string, criteria: unknown) => violation({ questions: { q: { type, instructions: "?", criteria } } });

test("CONTROLS for the schema check: a description that is a number, or a score level that is null, is the API's refusal -- so passing it is not vacuous (#4752)", () => {
  assert.equal(ask("choice", { yes: { what: "x", not_for: "y", examples: ["z"] }, no: null }), null, "structure, and a choice's null, are what the API takes");
  assert.equal(ask("score", [{ summary: "a", signals: ["b"] }, "c"]), null);
  assert.match(ask("choice", { yes: 3, no: "n" })!, /^q\.criteria\.yes: number is none of string, object, array, null$/);
  assert.match(ask("score", [{ summary: "a" }, null])!, /^q\.criteria\[1\]: null is none of string, object, array$/);
  assert.match(ask("score", [])!, /^q\.criteria: needs at least 1 items$/);
  assert.match(ask("score", { a: "b" })!, /^q\.criteria: object is not array$/);
});
