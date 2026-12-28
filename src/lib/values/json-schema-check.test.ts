/** THE SCHEMA CHECK: every keyword it reads has a value that passes and one that fails with its exact problem, so none of the checks is vacuous. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../test-each.ts";
import { checkAgainstSchema } from "./json-schema-check.ts";
import type { Case, JsonSchema } from "./json-schema-check.types.ts";


const ANSWER: JsonSchema = {
  type: "object", required: ["answer", "reason"], additionalProperties: false,
  properties: { answer: { type: "string", enum: ["merge", "hold"] }, reason: { type: "string" } },
};

const CASES: readonly Case[] = [
  { name: "type", schema: { type: "string" }, passes: "a", fails: 1, problem: "$: expected string" },
  { name: "type integer", schema: { type: "integer" }, passes: 2, fails: 2.5, problem: "$: expected integer" },
  { name: "type integer, past what a number holds exactly", schema: { type: "integer" }, passes: Number.MAX_SAFE_INTEGER, fails: Number.MAX_SAFE_INTEGER + 1, problem: "$: expected integer" },
  { name: "type number", schema: { type: "number" }, passes: 2.5, fails: NaN, problem: "$: expected number" },
  { name: "type boolean", schema: { type: "boolean" }, passes: false, fails: 0, problem: "$: expected boolean" },
  { name: "type array", schema: { type: "array" }, passes: [], fails: {}, problem: "$: expected array" },
  { name: "type object", schema: { type: "object" }, passes: {}, fails: [], problem: "$: expected object" },
  { name: "a list of types", schema: { type: ["string", "null"] }, passes: null, fails: 1, problem: "$: expected string|null" },
  { name: "enum", schema: ANSWER, passes: { answer: "merge", reason: "r" }, fails: { answer: "nope", reason: "r" }, problem: "$.answer: not one of the allowed values" },
  { name: "const", schema: { const: { a: 1 } }, passes: { a: 1 }, fails: { a: 2 }, problem: "$: not the const value" },
  { name: "required", schema: ANSWER, passes: { answer: "hold", reason: "r" }, fails: { answer: "hold" }, problem: "$.reason: required and missing" },
  { name: "properties", schema: ANSWER, passes: { answer: "hold", reason: "" }, fails: { answer: "hold", reason: 1 }, problem: "$.reason: expected string" },
  { name: "items", schema: { items: { type: "string" } }, passes: ["a", "b"], fails: ["a", 2], problem: "$[1]: expected string" },
  { name: "additionalProperties false", schema: ANSWER, passes: { answer: "hold", reason: "r" }, fails: { answer: "hold", reason: "r", extra: 1 }, problem: "$.extra: not an allowed property" },
  { name: "type comes before enum", schema: { type: "string", enum: ["a"] }, passes: "a", fails: 2, problem: "$: expected string" },
  { name: "enum comes before const", schema: { enum: ["a"], const: "a" }, passes: "a", fails: "b", problem: "$: not one of the allowed values" },
  { name: "const comes before the keys", schema: { const: { a: 1 }, required: ["a"] }, passes: { a: 1 }, fails: { b: 1 }, problem: "$: not the const value" },
  { name: "required comes before properties", schema: ANSWER, passes: { answer: "hold", reason: "r" }, fails: { answer: 1 }, problem: "$.reason: required and missing" },
  { name: "properties come before extra keys", schema: ANSWER, passes: { answer: "hold", reason: "r" }, fails: { extra: 1, answer: 1, reason: "r" }, problem: "$.answer: expected string" },
];

testEach("checkAgainstSchema", CASES, ({ schema, passes, fails, problem }) => {
  assert.equal(checkAgainstSchema(schema, passes), null);
  assert.equal(checkAgainstSchema(schema, fails), problem);
});

test("checkAgainstSchema: a type name it does not know is satisfied by nothing", () => {
  assert.equal(checkAgainstSchema({ type: "text" }, "a"), "$: expected text");
});

test("checkAgainstSchema: a schema that is not an object constrains nothing", () => {
  assert.equal(checkAgainstSchema(true, 1), null);
});
