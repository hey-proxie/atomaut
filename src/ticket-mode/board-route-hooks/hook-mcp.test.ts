// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the hook's verdict is pure; nothing is run
/** The server refuses to start under ATOMAUT_TICKET (`src/mcp/server.test.ts`), so the hook's refusal of `atomaut mcp` is a second lock. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { testEach } from "../../lib/test-each.ts";
import { MCP_TOOL_NAMES, OWN_TOOL_NAMES } from "../../mcp/tool-names.ts";
import { toolVerdict } from "../hook.ts";

const EVERY_CONNECTOR = [/^mcp__.*/];

testEach("a run may not start atomaut mcp from Bash, however it is spelled", [
  { name: "the launcher", command: "atomaut mcp" },
  { name: "the launcher by its path", command: "/home/agent/.local/bin/atomaut mcp" },
  { name: "through env, unsetting the run's mark", command: "env -u ATOMAUT_TICKET atomaut mcp" },
  { name: "over ssh", command: "ssh agents-ts atomaut mcp" },
  { name: "through pnpm exec", command: "pnpm exec atomaut mcp" },
  { name: "bin.ts", command: "node /home/agent/.agent-org/tool/versions/v0.360.0/src/bin.ts mcp" },
  { name: "its file, run with node", command: "node src/commands/mcp/server-cli.ts" },
  { name: "the file it had before, run with node", command: "node src/mcp/server.ts" },
  { name: "piped a request", command: "echo '{}' | atomaut mcp" },
  { name: "after another command", command: "cd /tmp && atomaut mcp" },
  { name: "on a later line", command: "true\natomaut mcp" },
  { name: "through ssh with options", command: "ssh -o BatchMode=yes agents-ts atomaut mcp" },
  { name: "node by its full path", command: "/home/agent/.local/opt/node-v24.21.0-linux-x64/bin/node src/bin.ts mcp" },
  { name: "tsx on its file", command: "npx tsx src/mcp/server.ts" },
  { name: "bin.ts run directly", command: "./src/bin.ts mcp" },
  { name: "the agent-org launcher", command: "agent-org mcp" },
  { name: "behind a bare assignment", command: "A=b atomaut mcp" },
], ({ command }) => {
  const verdict = toolVerdict("Bash", { command });
  assert.equal(verdict.code, 2, command);
  assert.match(verdict.say[0], /atomaut mcp acts with the person's board key, so a run never starts it or calls its tools/);
});

testEach("a command that only names the server's files or another mcp command is let through", [
  { name: "a test run of its files", command: "node_modules/.bin/rstest run src/mcp/server.test.ts" },
  { name: "git add of its source", command: "git add src/mcp/server.ts src/mcp/protocol.ts" },
  { name: "another program's mcp subcommand", command: "claude mcp list" },
  { name: "another atomaut command", command: "atomaut ticket:worktree agent-org" },
  { name: "a commit message that names it", command: "git commit -m \"feat: atomaut mcp server\"" },
  { name: "a pull request title that names it", command: "gh pr create --draft --title \"A11-467: atomaut mcp, a stdio server\" --body-file body.md" },
  { name: "a grep of the README for it", command: "grep -rn \"atomaut mcp\" README.md docs" },
  { name: "a grep of its file for node: imports", command: "grep -n \"node:\" src/mcp/server.ts" },
  { name: "eslint through a node install's npx", command: "/home/agent/.nvm/versions/node/v24/bin/npx eslint src/mcp/server.ts" },
  { name: "a diff of bin.ts and the mcp folder", command: "git diff -- bin.ts mcp/" },
  { name: "a workspace filter named agent-org", command: "pnpm --filter atomaut mcp" },
  { name: "a script with a longer name", command: "atomaut mcp-check" },
], ({ command }) => {
  assert.deepEqual(toolVerdict("Bash", { command }), { code: 0, say: [] });
});

testEach("every tool of the server, registered as atomaut, is refused to a run whatever tickets.connectors allows", MCP_TOOL_NAMES.map((tool) => ({ name: tool, toolName: `mcp__atomaut__${tool}` })), ({ toolName }) => {
  const verdict = toolVerdict(toolName, {}, { connectors: EVERY_CONNECTOR, publish: EVERY_CONNECTOR });
  assert.equal(verdict.code, 2, toolName);
  assert.equal(verdict.say[0], `ticket-mode: ${toolName} is refused: atomaut mcp acts with the person's board key, so a run never starts it or calls its tools`);
});

testEach("the tools only this server offers are refused under any server name", OWN_TOOL_NAMES.map((tool) => ({ name: tool, toolName: `mcp__board__${tool}` })), ({ toolName }) => {
  assert.equal(toolVerdict(toolName, {}, { connectors: EVERY_CONNECTOR }).code, 2, toolName);
});

testEach("another server's tool with one of the server's generic names stays the connector allow-list's to decide", [
  { name: "a container's stop", toolName: "mcp__docker__stop" },
  { name: "a help desk's search_tickets", toolName: "mcp__zendesk__search_tickets" },
  { name: "a CI's retry", toolName: "mcp__ci__retry" },
], ({ toolName }) => {
  assert.deepEqual(toolVerdict(toolName, {}, { connectors: EVERY_CONNECTOR }), { code: 0, say: [] });
  assert.equal(toolVerdict(toolName, {}, { connectors: [] }).code, 2, "and refused where the machine allows no such connector");
});

test("a tool of a server registered as atomaut is refused even when its name is not one of the server's", () => {
  assert.equal(toolVerdict("mcp__atomaut__anything_new", {}, { connectors: EVERY_CONNECTOR }).code, 2);
});

test("the refusal holds for a new-ticket run too, which reads connectors the machine allows", () => {
  assert.equal(toolVerdict("mcp__atomaut__search_tickets", {}, { connectors: EVERY_CONNECTOR, writer: true }).code, 2);
});

test("a run may not write a decision into a ticket through the board's decision route, which add_decision calls", () => {
  const verdict = toolVerdict("Bash", { command: "curl -X POST http://127.0.0.1:7317/api/queue/A11-467/decision -d '{\"text\":\"yes\"}'" });
  assert.equal(verdict.code, 2);
  assert.match(verdict.say[0], /the answer and decision routes alone write a ticket's Decisions/);
  assert.equal(toolVerdict("mcp__atomaut__add_decision", {}, { connectors: EVERY_CONNECTOR }).code, 2, "nor through the tool");
});

test("another connector the machine allows is still let through", () => {
  assert.deepEqual(toolVerdict("mcp__linear__get_issue", {}, { connectors: [/^mcp__linear__(get|list|search|extract)_/] }), { code: 0, say: [] });
});

test("HEY-161: a run may not call write_tickets under any server name: it writes writer-request.json, and the board hands the request over", () => {
  for (const toolName of ["mcp__atomaut__write_tickets", "mcp__anything__write_tickets"]) assert.equal(toolVerdict(toolName, {}, { connectors: EVERY_CONNECTOR }).code, 2, toolName);
  assert.deepEqual(toolVerdict("Write", { file_path: "/home/ai/.local/state/atomaut/tickets/HEY-9/writer-request.json" }), { code: 0, say: [] }, "the file is the run's to write, beside outcome.json");
});
