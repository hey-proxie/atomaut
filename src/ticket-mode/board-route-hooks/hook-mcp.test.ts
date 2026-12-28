/** The server refuses to start under ATOMAUT_TICKET (`src/mcp/server.test.ts`), so the hook's refusal of `atomaut mcp` is a second lock. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../../lib/test-each.ts";
import { threadCpuMs } from "../../lib/thread-cpu-fixture.ts";
import type { Work } from "../../lib/thread-cpu-fixture.types.ts";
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
  { name: "behind time -p", command: "time -p atomaut mcp" },
  { name: "behind time --", command: "time -- atomaut mcp" },
  { name: "behind time -f", command: "time -f %e atomaut mcp" },
  { name: "behind time -o", command: "time -o log atomaut mcp" },
  { name: "behind time --format", command: "time --format %e atomaut mcp" },
  { name: "behind time --output", command: "time --output log atomaut mcp" },
  { name: "behind a quoted value", command: "time -f \"%e %U\" atomaut mcp" },
  { name: "behind a quoted value after =", command: "time --format=\"%e %U\" atomaut mcp" },
  { name: "behind env -a", command: "env -a n atomaut mcp" },
  { name: "behind env -ia", command: "env -ia n atomaut mcp" },
  { name: "behind env --argv0", command: "env --argv0 n atomaut mcp" },
  { name: "behind env -C", command: "env -C /tmp atomaut mcp" },
  { name: "behind env --chdir", command: "env --chdir /tmp atomaut mcp" },
  { name: "behind env -P", command: "env -P /bin atomaut mcp" },
  { name: "behind env --unset", command: "env --unset X atomaut mcp" },
  { name: "behind env with a lone dash", command: "env - atomaut mcp" },
  { name: "behind env -a with a quoted value", command: "env -a 'my name' atomaut mcp" },
  { name: "behind env with options then an assignment", command: "env -i A=b atomaut mcp" },
  { name: "behind exec -a", command: "exec -a n atomaut mcp" },
  { name: "behind exec -c", command: "exec -c atomaut mcp" },
  { name: "behind exec --", command: "exec -- atomaut mcp" },
  { name: "behind command -p", command: "command -p atomaut mcp" },
  { name: "behind timeout -k", command: "timeout -k 5 10 atomaut mcp" },
  { name: "behind timeout -s", command: "timeout -s KILL 10 atomaut mcp" },
  { name: "behind timeout --kill-after", command: "timeout --kill-after 5 10 atomaut mcp" },
  { name: "behind timeout --signal", command: "timeout --signal KILL 10 atomaut mcp" },
  { name: "behind timeout --foreground", command: "timeout --foreground 10 atomaut mcp" },
  { name: "behind npx -y", command: "npx -y atomaut mcp" },
  { name: "behind npx -p", command: "npx -p pkg atomaut mcp" },
  { name: "behind npx --package", command: "npx --package pkg atomaut mcp" },
  { name: "behind time by its path", command: "/usr/bin/time -v atomaut mcp" },
  { name: "behind env by its path", command: "/usr/bin/env atomaut mcp" },
  { name: "behind timeout by its path", command: "/usr/bin/timeout 5 atomaut mcp" },
  { name: "behind nohup by its path", command: "/usr/bin/nohup atomaut mcp" },
  { name: "behind npx by its path", command: "/usr/bin/npx atomaut mcp" },
  { name: "behind a chain of wrappers", command: "time -p env -a n timeout -k 1 5 atomaut mcp" },
  { name: "behind env -S, whose value is the command", command: "env -S atomaut mcp" },
  { name: "behind an escaped quote in a value", command: String.raw`env -u a\"b atomaut mcp` },
  { name: "behind an escaped quote in a quoted value", command: String.raw`env -u "a\"b c" atomaut mcp` },
  { name: "behind an escaped space in a value", command: String.raw`env -a my\ name atomaut mcp` },
  { name: "behind npx -w", command: "npx -w pkg atomaut mcp" },
  { name: "behind npx --workspace", command: "npx --workspace pkg atomaut mcp" },
  { name: "behind npx --prefix", command: "npx --prefix dir atomaut mcp" },
  { name: "behind npx --registry", command: "npx --registry url atomaut mcp" },
  { name: "behind npx --cache", command: "npx --cache dir atomaut mcp" },
  { name: "behind npx --loglevel", command: "npx --loglevel silent atomaut mcp" },
  { name: "behind pnpm exec by its path", command: "/usr/bin/pnpm exec atomaut mcp" },
  { name: "over ssh named by its path", command: "/usr/bin/ssh agents-ts atomaut mcp" },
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
  { name: "time -p grep atomaut mcp", command: "time -p grep atomaut mcp" },
  { name: "env -a n grep -rn 'atomaut mcp' src", command: "env -a n grep -rn 'atomaut mcp' src" },
  { name: "env -a atomaut mcp", command: "env -a atomaut mcp" },
  { name: "time -o atomaut mcp", command: "time -o atomaut mcp" },
  { name: "exec -a atomaut mcp", command: "exec -a atomaut mcp" },
  { name: "timeout -k atomaut mcp", command: "timeout -k atomaut mcp" },
  { name: "npx -p atomaut mcp", command: "npx -p atomaut mcp" },
  { name: "command -v atomaut mcp", command: "command -v atomaut mcp" },
  { name: "command -V atomaut mcp", command: "command -V atomaut mcp" },
  { name: "time -p atomaut mcp-check", command: "time -p atomaut mcp-check" },
  { name: "time -p npx eslint src/mcp/server.ts", command: "time -p npx eslint src/mcp/server.ts" },
  { name: "a grep after an option that ends its command", command: "time -p;grep atomaut mcp f" },
  { name: "a grep after a value that is piped", command: "time -o x|grep atomaut mcp" },
  { name: "an echo after a value that ends its command", command: "time -f %e&echo atomaut mcp" },
  { name: "npx -w atomaut mcp", command: "npx -w atomaut mcp" },
  { name: "npx --workspace atomaut mcp", command: "npx --workspace atomaut mcp" },
  { name: "npx --prefix atomaut mcp", command: "npx --prefix atomaut mcp" },
  { name: "npx --registry atomaut mcp", command: "npx --registry atomaut mcp" },
  { name: "npx --cache atomaut mcp", command: "npx --cache atomaut mcp" },
  { name: "npx --loglevel atomaut mcp", command: "npx --loglevel atomaut mcp" },
], ({ command }) => {
  assert.deepEqual(toolVerdict("Bash", { command }), { code: 0, say: [] });
});

/** The least CPU this thread spends on `run` in three tries, in ms. */
function leastCpuMs(run: Work): number {
  return Math.min(...[1, 2, 3].map(() => threadCpuMs(run)));
}

/**
 * How often each shape repeats when it is first judged. The steps of the word reader are counted in `shell-handoffs.test.ts`; a pattern's cannot be, so one that reads a word two ways, whose time multiplies several
 * times with each two repeats, must be over the bound here, where it fails the test and does not hang it (HEY-539).
 */
const SMALL = 24;
const LONG = 1000;

testEach("a long run of wrapper words that leads to no refused command does not stall the hook", [
  { name: "env -u over and over", command: (times: number) => `env${" -u".repeat(times)} true` },
  { name: "env and an assignment over and over", command: (times: number) => `${"env A=1 ".repeat(times)}true` },
  { name: "assignments that end in a wrapper's path", command: (times: number) => `${"A=/bin/env ".repeat(times)}true` },
  { name: "options that look like a wrapper's path", command: (times: number) => `env${" -/env".repeat(times)} true` },
  { name: "env and its option's value over and over", command: (times: number) => `${"env -a x ".repeat(times / 2)}true` },
], ({ command }) => {
  const judged = (times: number): void => assert.deepEqual(toolVerdict("Bash", { command: command(times) }), { code: 0, say: [] });
  const cpuMs = leastCpuMs(() => judged(SMALL));
  assert.ok(cpuMs < 100, `${SMALL} repeats took ${cpuMs} ms of CPU`);
  judged(LONG);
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
