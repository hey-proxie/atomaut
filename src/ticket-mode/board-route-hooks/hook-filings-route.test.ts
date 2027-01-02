/**
 * HEY-160: runs never call the held filings routes or write the held filings and the person's marks: the hook refuses the routes in a Bash command and the files by name, and the four tools under any server name
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../../lib/test-each.ts";
import { toolVerdict } from "../hook.ts";

testEach("a run may not call a held filings route from Bash", [
  { name: "the list at the board's port", command: "curl -s localhost:4747/api/filings -H 'x-ticket-token: k'" },
  { name: "the list with a state", command: "curl -s 'http://127.0.0.1:4747/api/filings?state=all'" },
  { name: "a release", command: "curl -s -X POST http://127.0.0.1:4747/api/filings/release -d '{\"id\":\"found:HEY-1:aa\"}'" },
  { name: "a dismissal at a port in a variable", command: "curl -s -X POST \"http://127.0.0.1:${PORT}/api/filings/dismiss\" -d '{}'" },
  { name: "a merge at the line's end", command: "curl -s -X POST http://localhost:4747/api/filings/merge" },
  { name: "a reopening", command: "curl -s -X POST http://localhost:4747/api/filings/reopen -d '{}'" },
], ({ command }) => {
  const verdict = toolVerdict("Bash", { command });
  assert.equal(verdict.code, 2, command);
  assert.match(verdict.say[0], /the board's held filings routes are the person's/);
});

testEach("a run may not name the files the pass and the routes keep the held filings and the marks in", [
  { name: "the marks", command: "echo '{\"dismissed\":{}}' > ~/.local/state/atomaut/filing-marks.json" },
  { name: "the held filings", command: "echo '[]' > /home/ai/.local/state/atomaut/held-filings.json" },
], ({ command }) => {
  const verdict = toolVerdict("Bash", { command });
  assert.equal(verdict.code, 2, command);
  assert.match(verdict.say[0], /board-filing\.json, held-filings\.json, filing-marks\.json, .*are the board's to write/);
});

testEach("a repository's own api/filings file, and a command that only names the route, are let through", [
  { name: "api/filings.ts", command: "cat src/api/filings.ts" },
  { name: "a read of the held filings", command: "cat /home/ai/.local/state/atomaut/held-filings.json" },
  { name: "this repository's route module", command: "git add src/ticket-mode/board-filing/route.ts" },
  { name: "a commit message that names the route", command: "git commit -m \"feat(mcp): filings reads GET /api/filings\"" },
], ({ command }) => {
  assert.deepEqual(toolVerdict("Bash", { command }), { code: 0, say: [] });
});

test("HEY-160: a run may not call filing_release, filing_dismiss or filing_merge, under the atomaut server or under another server's name, nor filings under the atomaut server", () => {
  for (const tool of ["filings", "filing_release", "filing_dismiss", "filing_merge"]) assert.equal(toolVerdict(`mcp__atomaut__${tool}`, {}, { connectors: [/^mcp__.*/] }).code, 2, tool);
  for (const tool of ["filing_release", "filing_dismiss", "filing_merge", "filing_reopen"]) assert.equal(toolVerdict(`mcp__board__${tool}`, {}, { connectors: [/^mcp__.*/] }).code, 2, tool);
});

test("HEY-160: filings is a generic name, so another server's tool of that name is let through, as another server's close is", () => {
  assert.equal(toolVerdict("mcp__repo-docs__filings", {}, { connectors: [/^mcp__.*/] }).code, 0);
});
