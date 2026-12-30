/**
 * HEY-469: runs never call the check_now route or tool: the hook refuses the route in a Bash command and the tool under any server name
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../../lib/test-each.ts";
import { toolVerdict } from "../hook.ts";

const ROUTE = ["", "api", "after-merge"].join("/");

testEach("HEY-469: a run may not call the check_now route from Bash", [
  { name: "at the board's port", command: `curl -s -X POST localhost:4747${ROUTE}/HEY-33/1/check-now -d '{"confirm":true}'` },
  { name: "with a key and place in variables", command: `curl -s -X POST "http://127.0.0.1:\${PORT}${ROUTE}/$KEY/$N/check-now"` },
], ({ command }) => {
  const verdict = toolVerdict("Bash", { command });
  assert.equal(verdict.code, 2, command);
  assert.match(verdict.say[0], /the check_now route of an After-merge check/);
});

testEach("HEY-469: a file path that only resembles the route is let through", [
  { name: "a source file under api", command: "cat src/api/after-merge/check/check-now.ts" },
  { name: "this repository's module", command: "git add src/ticket-mode/after-merge/due/check-now.ts" },
], ({ command }) => {
  assert.deepEqual(toolVerdict("Bash", { command }), { code: 0, say: [] });
});

test("HEY-469: a run may not call check_now under any server name", () => {
  for (const server of ["atomaut", "board"]) assert.equal(toolVerdict(`mcp__${server}__check_now`, {}, { connectors: [/^mcp__.*/] }).code, 2, server);
});
