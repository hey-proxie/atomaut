/** no-token: gh -- pure functions over names and inputs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { judgedName, renamedToolsRefusal } from "./renamed-tools.ts";

test("HEY-285: an entry's `only` needs every value the input holds there to be allowed", () => {
  const renamed = { mcp__x__New: { as: "mcp__x__old", only: { "items.kind": ["a"] } } };
  assert.deepEqual(judgedName("mcp__x__New", { items: [{ kind: "a" }] }, renamed), { name: "mcp__x__old" });
  assert.ok("refusal" in judgedName("mcp__x__New", { items: [{ kind: "a" }, { kind: "b" }] }, renamed));
  assert.deepEqual(judgedName("mcp__x__Other", {}, renamed), { name: "mcp__x__Other" });
});

test("HEY-285: a table may not carry a grant to another server, and a malformed entry is refused by name", () => {
  assert.equal(renamedToolsRefusal({ mcp__x__New: { as: "mcp__x__old", only: { "a.b": ["c"] } } }), null);
  for (const entry of [{ as: "mcp__y__old" }, { as: "Bash" }, {}, { as: "mcp__x__old", only: { a: "c" } }]) {
    assert.match(String(renamedToolsRefusal({ mcp__x__New: entry })), /renamedTools\.mcp__x__New/, JSON.stringify(entry));
  }
  assert.match(String(renamedToolsRefusal([])), /must be an object/);
});
