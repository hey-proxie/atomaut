import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";

import { COMMANDS } from "../commands.ts";
import { present } from "../lib/present.ts";
import { exitCodeOf } from "../lib/processes/command-end.ts";
import { asProgram, inProcess } from "../lib/stand-ins/in-process-command.test.support.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { repositoryPathKey } from "../plugins/fakes/repository/code-host-repository-path.ts";
import { mcpRoutes } from "../ticket-mode/board-routes/mcp-routes.ts";
import { boardKey, boardKeyPath } from "../ticket-mode/remote-access/board-key.ts";
import { NOW } from "./board/board-cases.test.support.ts";
import { fakeBoard, serveFakeBoard } from "./board/fake-board.test.support.ts";
import type { InputSchemaRequired } from "./board/fake-board.test.support.types.ts";
import { replyTo } from "./protocol.ts";
import { closingAfter, hostFileOn, rpc } from "./server.test.support.ts";
import { boardTools, serveFromCommandLine, startRefusal } from "./server.ts";
import type { HostAndKey, RpcToolResult, ToolReply } from "./server.types.ts";
import { MCP_TOOL_NAMES, OWN_TOOL_NAMES } from "./tool-names.ts";

const SERVER = new URL("../commands/mcp/server-cli.ts", import.meta.url);

/** A host file naming a board on `port`, with its key made in the state directory as the instance makes it. */
function hostOn(): HostAndKey {
  const stateDirectory = temporaryDirectory("mcp-server-");
  return { host: hostFileOn(1, stateDirectory), key: boardKey(boardKeyPath(stateDirectory)) };
}

/**
 * One tool called through `atomaut mcp` against the board `host` names: its result, from a server that exited 0.
 * @param host the ATOMAUT_HOST value that names the board
 * @param name the tool to call
 * @param arguments_ the tool arguments
 */
async function callTool(host: string, name: string, arguments_: Record<string, unknown> = {}): Promise<ToolReply> {
  const { status, stdout, stderr } = await runMcp(serverEnvironment(host), [rpc(1, "tools/call", { name, arguments: arguments_ })]);
  assert.equal(status, 0, stderr);
  return (JSON.parse(stdout.trim()) as RpcToolResult).result;
}

/**
 * `atomaut mcp` in this process: `lines` as its stdin, and what it printed and how it ended. The real program is started once, in `server.e2e.test.ts`.
 * @param environment the variables the server runs with, laid over this process's
 * @param lines the JSON-RPC messages it reads, one per line
 */
function runMcp(environment: Record<string, string | undefined>, lines: readonly unknown[]) {
  const input = Readable.from(lines.map((line) => `${JSON.stringify(line)}\n`));
  return inProcess(asProgram(SERVER, [], () => exitCodeOf(() => serveFromCommandLine(input))), environment);
}

/** The variables the server runs with: no ticket run's mark unless `ticket` names one, and `ATOMAUT_HOST` naming `host`. */
const serverEnvironment = (host: string, ticket?: string): Record<string, string | undefined> => ({ ATOMAUT_HOST: host, ATOMAUT_TICKET: ticket });

test("A11-480: atomaut mcp's pair_code reads the page's address from the board and mints the code on the page's own port, both with the key", async () => {
  const stateDirectory = temporaryDirectory("mcp-pair-");
  const key = boardKey(boardKeyPath(stateDirectory));
  const board = await serveFakeBoard({ "GET /api/page-address": { page: "https://agents.tail1234.ts.net:9443/", reach: "tailnet" } }, key);
  const page = await serveFakeBoard({ "POST /api/pair-code": { code: "483920", minutes: 10 } }, key);
  const bothServers = { close: async () => { await Promise.all([board.close(), page.close()]); } };
  const result = await closingAfter(bothServers, () => callTool(hostFileOn(board.port, stateDirectory, page.port), "pair_code"));
  assert.equal(result.isError, false);
  assert.match(result.content[0].text, /^483920\nType it into https:\/\/agents\.tail1234\.ts\.net:9443\/ within 10 minutes\./);
  assert.deepEqual(board.calls.map(({ method, path }) => `${method} ${path}`), ["GET /api/page-address"]);
  assert.deepEqual(page.calls.map(({ method, path }) => `${method} ${path}`), ["POST /api/pair-code"]);
});

test("atomaut mcp refuses to start in a ticket run, saying why, and answers nothing", async () => {
  const { host } = hostOn();
  const { status, stdout, stderr } = await runMcp(serverEnvironment(host, "A11-467"), [rpc(1, "initialize")]);
  assert.equal(status, 1);
  assert.equal(stdout, "");
  assert.match(stderr, /^atomaut mcp: refused: atomaut mcp acts with the person's board key, and this is the run of ticket A11-467 \(ATOMAUT_TICKET is set\): a run never drives the board\n$/);
});

test("atomaut mcp refuses to start without a board key, with the key reader's own sentence", async () => {
  const stateDirectory = temporaryDirectory("mcp-nokey-");
  const host = join(stateDirectory, "host.json");
  writeFileSync(host, JSON.stringify({ clones: { "agent-org": "/r/agent-org" }, stateDir: stateDirectory, tickets: { port: 1 } }));
  const { status, stderr } = await runMcp(serverEnvironment(host), []);
  assert.equal(status, 1);
  assert.match(stderr, /does not exist: start the instance once with atomaut ticket:serve, which makes it/);
});

test("a tool called on a board that is not running answers why, through the server", async () => {
  const { host } = hostOn();
  const { stdout } = await runMcp(serverEnvironment(host), [rpc(1, "tools/call", { name: "needs_attention", arguments: {} })]);
  const reply = JSON.parse(stdout.trim()) as RpcToolResult;
  assert.equal(reply.result.isError, true);
  assert.match(reply.result.content[0].text, /^the board at http:\/\/127\.0\.0\.1:1 is not answering \(.+\): is atomaut ticket:serve running\?$/);
});

test("startRefusal refuses only where ATOMAUT_TICKET names a run", () => {
  assert.equal(startRefusal({}), null);
  assert.equal(startRefusal({ ATOMAUT_TICKET: "" }), null);
  assert.match(startRefusal({ ATOMAUT_TICKET: "A11-1" }) ?? "", /this is the run of ticket A11-1/);
});

test("the command table runs the server as atomaut mcp, and every tool it offers is a name the hook refuses", () => {
  assert.equal(COMMANDS.mcp, "commands/mcp/server-cli.ts");
  assert.deepEqual(boardTools(fakeBoard({})).map(({ name }) => name), [...MCP_TOOL_NAMES]);
});

test("HEY-5: the only tool that types into a pane is pane_input, which needs confirm and is this server's under any name; close, a generic name, is this server's under atomaut", () => {
  const tools = boardTools(fakeBoard({}));
  const writers = tools.filter(({ name }) => /send|type|keys|press|pane_input|answer_prompt|trust/.test(name));
  assert.deepEqual(writers.map(({ name }) => name), ["pane_input"]);
  assert.ok((writers[0].inputSchema as InputSchemaRequired).required.includes("confirm"));
  assert.ok(OWN_TOOL_NAMES.includes("pane_input") && !OWN_TOOL_NAMES.includes("close"));
  assert.ok(tools.some(({ name }) => name === "close"));
});

test("A11-504: config and doctor are offered among the read tools and restart_board after the board's actions; restart_board is this server's under any name", () => {
  const names = boardTools(fakeBoard({})).map(({ name }) => name);
  assert.deepEqual(names.slice(names.indexOf("pane"), names.indexOf("pane") + 4), ["pane", "config", "doctor", "answer_session_ask"]);
  assert.deepEqual(names.slice(names.indexOf("add_decision"), names.indexOf("add_decision") + 5), ["add_decision", "start_anyway", "restart_board", "set_max", "file_ticket"]);
  assert.ok(OWN_TOOL_NAMES.includes("start_anyway"));
  assert.ok(OWN_TOOL_NAMES.includes("restart_board"));
  assert.ok(!OWN_TOOL_NAMES.includes("config") && !OWN_TOOL_NAMES.includes("doctor"), "generic names are refused only under the atomaut server");
});

test("HEY-440, HEY-592: errors, monitoring and retro are offered in that order", () => {
  const names = boardTools(fakeBoard({})).map(({ name }) => name);
  assert.deepEqual(names.slice(names.indexOf("errors"), names.indexOf("errors") + 4), ["errors", "monitoring", "retro", "budget"]);
});

test("A11-504: atomaut mcp's config reads a setting from the board with the key, and its answer names restart_board", async () => {
  const stateDirectory = temporaryDirectory("mcp-config-");
  const key = boardKey(boardKeyPath(stateDirectory));
  const row = { key: "tickets.providers.tracker.ticketLabel", file: "host.json", value: "Ticket mode", source: "host.json", state: "enabled", masked: false, applies: "board", inForce: null, why: null };
  const board = await serveFakeBoard({ "GET /api/settings/keys?path=tickets.providers.tracker.ticketLabel": { path: row.key, near: [], rows: [row] } }, key);
  const result = await closingAfter(board, () => callTool(hostFileOn(board.port, stateDirectory), "config", { path: row.key }));
  assert.equal(result.isError, false);
  assert.equal(result.content[0].text, "1 setting at tickets.providers.tracker.ticketLabel:\ntickets.providers.tracker.ticketLabel = Ticket mode (host.json)\nread only when the board starts: restart_board puts a change in force");
});

test("A11-505: repo_file is offered after the pull request tools and is this server's under any name", () => {
  const names = boardTools(fakeBoard({})).map(({ name }) => name);
  assert.deepEqual(names.slice(names.indexOf("pr"), names.indexOf("pr") + 9), ["pr", "review", "close_pr", "arm", "disarm", "hold_pr", "release_pr", "repo_file", "pair_code"]);
  assert.ok(OWN_TOOL_NAMES.includes("repo_file"));
});

test("HEY-5: review needs confirm, is offered and listed, and, a generic name, is refused to a run only under atomaut", () => {
  const review = boardTools(fakeBoard({})).find(({ name }) => name === "review");
  assert.ok((review?.inputSchema as InputSchemaRequired).required.includes("confirm"));
  assert.ok(MCP_TOOL_NAMES.includes("review"));
  assert.ok(!OWN_TOOL_NAMES.includes("review"));
});

test("A11-506: arm is offered and listed, and, a generic name, is refused to a run only under atomaut", () => {
  assert.ok(boardTools(fakeBoard({})).some(({ name }) => name === "arm"));
  assert.ok(MCP_TOOL_NAMES.includes("arm"));
  assert.ok(!OWN_TOOL_NAMES.includes("arm"));
});

test("HEY-368: disarm is offered and listed, and, a generic name, is refused to a run only under atomaut", () => {
  assert.ok(boardTools(fakeBoard({})).some(({ name }) => name === "disarm"));
  assert.ok(MCP_TOOL_NAMES.includes("disarm"));
  assert.ok(!OWN_TOOL_NAMES.includes("disarm"));
});

test("HEY-561: hold_pr and release_pr are offered, need confirm, and are this server's under any name, so no run calls them", () => {
  const offered = boardTools(fakeBoard({})).filter(({ name }) => name === "hold_pr" || name === "release_pr");
  assert.deepEqual(offered.map(({ inputSchema }) => (inputSchema as InputSchemaRequired).required.includes("confirm")), [true, true]);
  for (const name of ["hold_pr", "release_pr"] as const) assert.ok(MCP_TOOL_NAMES.includes(name) && OWN_TOOL_NAMES.includes(name), name);
});

test("A11-555: rerun_checks and ask_rebase are offered, are listed, and, generic names, are refused to a run only under atomaut", () => {
  const names = boardTools(fakeBoard({})).map(({ name }) => name);
  assert.deepEqual(names.slice(-8, -6), ["rerun_checks", "ask_rebase"]);
  assert.deepEqual(MCP_TOOL_NAMES.slice(-8, -6), ["rerun_checks", "ask_rebase"]);
  assert.ok(!OWN_TOOL_NAMES.includes("rerun_checks" as never) && !OWN_TOOL_NAMES.includes("ask_rebase" as never));
});

test("HEY-143: budget is offered before the pane tools, is listed, and, a generic name, is refused to a run only under atomaut", () => {
  const names = boardTools(fakeBoard({})).map(({ name }) => name);
  assert.equal(names[names.indexOf("pane") - 1], "budget");
  assert.ok(MCP_TOOL_NAMES.includes("budget"));
  assert.ok(!OWN_TOOL_NAMES.includes("budget"));
});

test("HEY-109: release_repo is offered, is listed, needs confirm, and, a name no other server is likely to use, is refused to a run under any server name", () => {
  const tools = boardTools(fakeBoard({}));
  const release = tools.find(({ name }) => name === "release_repo");
  assert.equal(tools.at(-6), release);
  assert.equal(MCP_TOOL_NAMES.at(-6), "release_repo");
  assert.ok(OWN_TOOL_NAMES.includes("release_repo"));
  assert.ok((release?.inputSchema as InputSchemaRequired).required.includes("confirm"));
});

test("HEY-160: the five held-filing tools are offered last, are listed, and all but the generic `filings` are refused to a run under any server name", () => {
  const names = ["filings", "filing_release", "filing_dismiss", "filing_merge", "filing_reopen"] as const;
  assert.deepEqual(boardTools(fakeBoard({})).slice(-5).map(({ name }) => name), names);
  assert.deepEqual(MCP_TOOL_NAMES.slice(-5), names);
  for (const name of names.slice(1)) assert.ok(OWN_TOOL_NAMES.includes(name), name);
  assert.ok(!OWN_TOOL_NAMES.includes("filings"), "filings is a generic name, refused under atomaut only");
});

test("A11-505: the Done-when's call, repo_file {repo: \"agent-org\", path: \"docs/human-waits.md\"}, through atomaut mcp returns the file from the board's route over the code host", async () => {
  const stateDirectory = temporaryDirectory("mcp-repo-file-");
  const text = "# Human waits\n\nA11-462's follow-ups.\n";
  const codeHost = createFakeCodeHost();
  codeHost.repoPaths.answers.set(repositoryPathKey("a11ign/agent-org", "docs/human-waits.md"), { repository: "a11ign/agent-org", path: "docs/human-waits.md", ref: null, kind: "file", sha: "f".repeat(40), size: Buffer.byteLength(text), text });
  const dependencies = { source: {} as never, now: () => NOW, codeHost, repositories: async () => ["a11ign/agent-org", "a11ign/lab"] };
  const query = new URLSearchParams({ repo: "agent-org", path: "docs/human-waits.md" });
  const board = await serveFakeBoard({ [`GET /api/repo-file?${query.toString()}`]: async () => present(await mcpRoutes(dependencies, { method: "GET", path: "/api/repo-file", body: {}, query }), "the repo-file answer of the MCP routes") }, boardKey(boardKeyPath(stateDirectory)));
  const result = await closingAfter(board, () => callTool(hostFileOn(board.port, stateDirectory), "repo_file", { repo: "agent-org", path: "docs/human-waits.md" }));
  assert.equal(result.isError, false);
  assert.equal(result.content[0].text, `a11ign/agent-org:docs/human-waits.md at the default branch (fffffff): lines 1-3 of 3, ${Buffer.byteLength(text)} bytes\n# Human waits\n\nA11-462's follow-ups.`);
  assert.deepEqual(codeHost.repoPaths.asked, [{ repository: "a11ign/agent-org", path: "docs/human-waits.md", ref: undefined }]);
});

test("HEY-161: write_tickets is offered after the tracker's tools, needs confirm, is listed, and is refused to a run under any server name", () => {
  const tools = boardTools(fakeBoard({}));
  const names = tools.map(({ name }) => name);
  assert.equal(names[names.indexOf("unlink") + 1], "write_tickets");
  assert.equal(MCP_TOOL_NAMES[MCP_TOOL_NAMES.indexOf("unlink") + 1], "write_tickets");
  assert.ok(OWN_TOOL_NAMES.includes("write_tickets"));
  assert.ok((tools.find(({ name }) => name === "write_tickets")?.inputSchema as InputSchemaRequired).required.includes("confirm"));
});

test("HEY-297: every tool refuses an argument it does not know, and sends the board nothing", async () => {
  const board = fakeBoard({});
  const tools = boardTools(board);
  for (const { name } of tools) {
    const reply = await replyTo(rpc(1, "tools/call", { name, arguments: { nobody_knows_this: 1 } }), tools, { name: "atomaut", version: "test" });
    assert.match(JSON.stringify(reply), new RegExp(`refused: ${name} does not know nobody_knows_this`), name);
  }
  assert.deepEqual(board.calls, []);
});

test("HEY-469: check_now is offered after write_tickets, needs confirm, and is refused to a run under any server name", () => {
  const tools = boardTools(fakeBoard({}));
  const names = tools.map(({ name }) => name);
  assert.equal(names[names.indexOf("write_tickets") + 1], "check_now");
  assert.equal(MCP_TOOL_NAMES[MCP_TOOL_NAMES.indexOf("write_tickets") + 1], "check_now");
  assert.ok(OWN_TOOL_NAMES.includes("check_now"));
  assert.ok((tools.find(({ name }) => name === "check_now")?.inputSchema as InputSchemaRequired).required.includes("confirm"));
});

test("HEY-491: record_check is offered after check_now, needs confirm, and is refused to a run under any server name", () => {
  const tools = boardTools(fakeBoard({}));
  const names = tools.map(({ name }) => name);
  assert.equal(names[names.indexOf("check_now") + 1], "record_check");
  assert.equal(MCP_TOOL_NAMES[MCP_TOOL_NAMES.indexOf("check_now") + 1], "record_check");
  assert.ok(OWN_TOOL_NAMES.includes("record_check"));
  assert.ok((tools.find(({ name }) => name === "record_check")?.inputSchema as InputSchemaRequired).required.includes("confirm"));
});
