import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../lib/present.ts";
import { violation } from "./engineer-route-fixture.ts";

const ask = (type: string, criteria: unknown) => violation({ questions: { q: { type, instructions: "?", criteria } } });

test("CONTROLS for the schema check: a description that is a number, or a score level that is null, is the API's refusal -- so passing it is not vacuous (#4752)", () => {
  assert.equal(ask("choice", { yes: { what: "x", not_for: "y", examples: ["z"] }, no: null }), null, "structure, and a choice's null, are what the API takes");
  assert.equal(ask("score", [{ summary: "a", signals: ["b"] }, "c"]), null);
  assert.match(present(ask("choice", { yes: 3, no: "n" }), "the schema error for a numeric choice description"), /^q\.criteria\.yes: number is none of string, object, array, null$/);
  assert.match(present(ask("score", [{ summary: "a" }, null]), "the schema error for a null score level"), /^q\.criteria\[1\]: null is none of string, object, array$/);
  assert.match(present(ask("score", []), "the schema error for an empty score list"), /^q\.criteria: needs at least 1 items$/);
  assert.match(present(ask("score", { a: "b" }), "the schema error for an object score"), /^q\.criteria: object is not array$/);
});
