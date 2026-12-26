// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- starts `atomaut mcp` as a child process against a fake board on 127.0.0.1; no real instance, key or network is reached
/** The one real start of `atomaut mcp`: through `bin.ts`, reading its stdin. The rest is in `server.test.ts`, run in process. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { withoutKeys } from "../lib/values/without-keys.ts";
import { boardKey, boardKeyPath } from "../ticket-mode/remote-access/board-key.ts";
import { A11_256_ASK, healthOf, NOW, queueOf, REAL_CASES } from "./board/board-cases.test.support.ts";
import { serveFakeBoard } from "./board/fake-board.test.support.ts";
import { closingAfter, hostFileOn, rpc } from "./server.test.support.ts";
import { MCP_TOOL_NAMES } from "./tool-names.ts";
import type { McpOutcome, McpReply, NamedTool, ServerInfo, TextBlock } from "./server.e2e.types.ts";

const BIN = fileURLToPath(new URL("../bin.ts", import.meta.url));

/**
 * Run `atomaut mcp`, write `lines` to it, close its stdin, and answer what it printed and how it ended.
 * @param environment the environment the server starts with
 * @param lines the JSON-RPC messages written to its stdin, one per line
 */
function runMcp(environment: NodeJS.ProcessEnv, lines: readonly unknown[]): Promise<McpOutcome> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [BIN, "mcp"], { env: environment, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString("utf8"); });
    child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });
    child.on("error", fail);
    child.on("close", (code) => done({ code, stdout, stderr }));
    child.stdin.end(lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
  });
}

/** The environment the child runs in: the test's own, without a ticket run's mark, and with `ATOMAUT_HOST` naming `host`. */
function childEnvironment(host: string): NodeJS.ProcessEnv {
  const environment = withoutKeys(process.env, "ATOMAUT_TICKET");
  return { ...environment, ATOMAUT_HOST: host };
}

test("atomaut mcp starts, lists its tools, and answers board_status and needs_attention from the board, sending the key", async () => {
  const routes = { "GET /api/queue": queueOf(REAL_CASES), "GET /api/config": { choice: { model: "sonnet", effort: "high" }, version: "v0.360.0" },
    "GET /api/health": healthOf({}), "GET /api/session-asks": { at: NOW, asks: [A11_256_ASK] }, "GET /api/board-signals": { at: NOW, signals: [] },
    "GET /api/filings?state=held": { at: NOW, state: "held", groups: [] } };
  const stateDirectory = temporaryDirectory("mcp-key-");
  const key = boardKey(boardKeyPath(stateDirectory));
  const board = await serveFakeBoard(routes, key);
  const { code, stdout, stderr } = await closingAfter(board, () => runMcp(childEnvironment(hostFileOn(board.port, stateDirectory)), [
    rpc(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } }),
    { jsonrpc: "2.0", method: "notifications/initialized" },
    rpc(2, "tools/list"),
    rpc(3, "tools/call", { name: "board_status", arguments: {} }),
    rpc(4, "tools/call", { name: "needs_attention", arguments: {} }),
  ]));
  assert.equal(code, 0, stderr);
  const replies = new Map(stdout.trim().split("\n").map((line) => JSON.parse(line) as McpReply).map((reply) => [reply.id, reply.result]));
  assert.equal(replies.size, 4, "one reply per request, none for the notification");
  assert.equal(replies.get(1)?.protocolVersion, "2025-06-18");
  assert.deepEqual((replies.get(1)?.serverInfo as ServerInfo).name, "atomaut");
  assert.deepEqual((replies.get(2)?.tools as NamedTool[]).map(({ name }) => name), [...MCP_TOOL_NAMES]);
  const textOf = (id: number) => ((replies.get(id)?.content as TextBlock[])[0]).text;
  assert.match(textOf(3), /^Board: active, version v0.360.0, not paused\n/);
  assert.match(textOf(4), /^needs you: 1 · findings waiting: 0 · watching: 2 · health: 0\nNeeds you \(1\):\n- \[session-ask\] A11-256/);
  assert.ok(board.calls.length > 0 && board.calls.every(({ path }) => path.startsWith("/api/")), "every answer came from the board's API");
});
