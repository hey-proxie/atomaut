// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the real `claude` talks to a server this test runs on 127.0.0.1, with a made-up key and a home of its own
/** HEY-430: how Claude Code itself loads the script a worker's SessionStart hook adds. A stand-in for the Messages API asks for one Bash command and reads back what it printed. Skipped where `claude` is not installed. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { workerSettings } from "./worker-files.ts";
import type { ClosingSettings } from "./closed-input.e2e.types.ts";
import type { EngineCase, MessagesRequest, ReplyBlock, StandIn } from "./closed-input-engine.e2e.types.ts";

const SETTINGS = workerSettings({ model: "sonnet", ticketDir: "/d", readDirs: [], hook: { node: "node", bin: "bin" } }) as ClosingSettings;
const CLOSING = SETTINGS.hooks.SessionStart[0]!.hooks[0]!;
const SCRIPT = CLOSING.args.at(-1)!;

/** HEY-429's shape: a `cat` nobody feeds, beside a heredoc, which is what left the input open. */
const COMMAND = `echo "input=$(readlink /proc/$$/fd/0)"; timeout 3 cat > nothing; echo "cat=$?"; echo "hook=\${FROM_HOOK-unset}"\ncat <<'X'\nheredoc intact\nX`;

/** What the command prints when its input is closed, and when it is left as the Bash tool gives it. */
const CLOSED = "input=/dev/null\ncat=0\nhook=unset\nheredoc intact";
const AS_TODAY = "input=socket\ncat=124\nhook=unset\nheredoc intact";

const skip = process.platform === "linux" && spawnSync("claude", ["--version"]).status === 0 ? false : "`claude` is not installed here, or this is not Linux";

test("Claude Code runs the script before a command, so a `cat` nothing feeds ends and the input is `/dev/null`", { skip }, async () => {
  assert.equal(await session({}), AS_TODAY, "POSITIVE CONTROL: with no script the input is open and `cat` waits");
  assert.equal(await session({ script: SCRIPT }), CLOSED);
});

test("a script that is missing leaves the command running as today", { skip }, async () => {
  const folder = temporaryDirectory("closed-input-scripts-");
  assert.equal(await session({ script: join(folder, "cleaned-away.sh") }), AS_TODAY);
});

test("a script that cannot be read leaves the command running as today", { skip: skip || (process.getuid?.() === 0 && "root can read any file") }, async () => {
  const unreadable = scriptHolding("exec < /dev/null\n");
  chmodSync(unreadable, 0o000);
  assert.equal(await session({ script: unreadable }), AS_TODAY);
});

test("a SessionStart hook's variable and the closed input both take effect", { skip }, async () => {
  assert.equal(await session({ script: SCRIPT, hasSessionStartHook: true }), CLOSED.replace("hook=unset", "hook=yes"));
});

test("a `CLAUDE_ENV_FILE` of the starting environment keeps working, and the input is closed", { skip }, async () => {
  assert.equal(await session({ script: SCRIPT, inherited: scriptHolding("export FROM_HOOK=inherited\n") }), CLOSED.replace("hook=unset", "hook=inherited"));
});

test("a `CLAUDE_ENV_FILE` of the person's settings keeps working, and the input is closed", { skip }, async () => {
  assert.equal(await session({ script: SCRIPT, persons: scriptHolding("export FROM_HOOK=persons\n") }), CLOSED.replace("hook=unset", "hook=persons"));
});

/**
 * A script of the test's own, in a folder of its own.
 * @param text what it holds
 */
function scriptHolding(text: string): string {
  const path = join(temporaryDirectory("closed-input-scripts-"), "script.sh");
  writeFileSync(path, text);
  return path;
}

/**
 * What the command printed in one session of the real `claude`, with the socket's number left out.
 * @param given the session's case
 * @param given.script the script the closing hook adds
 * @param given.inherited a `CLAUDE_ENV_FILE` of the starting environment
 * @param given.persons a `CLAUDE_ENV_FILE` of the person's settings
 * @param given.hasSessionStartHook whether another SessionStart hook exports a variable
 */
async function session({ script, inherited, persons, hasSessionStartHook }: EngineCase): Promise<string> {
  const home = temporaryDirectory("closed-input-engine-");
  const config = join(home, "config");
  mkdirSync(config);
  writeFileSync(join(config, "settings.json"), JSON.stringify(persons === undefined ? {} : { env: { CLAUDE_ENV_FILE: persons } }));
  const hooks = [
    ...(script === undefined ? [] : [{ ...CLOSING, args: [...CLOSING.args.slice(0, -1), script] }]),
    ...(hasSessionStartHook ? [{ type: "command", command: `echo 'export FROM_HOOK=yes' >> "$CLAUDE_ENV_FILE"` }] : []),
  ];
  writeFileSync(join(home, "settings.json"), JSON.stringify({ hooks: { SessionStart: [{ hooks }] } }));
  const api = await standIn();
  const environment = { PATH: process.env.PATH ?? "", HOME: home, CLAUDE_CONFIG_DIR: config, ANTHROPIC_BASE_URL: api.url, ANTHROPIC_API_KEY: "made-up", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", ...(inherited === undefined ? {} : { CLAUDE_ENV_FILE: inherited }) };
  return printedBy(api, home, environment);
}

/**
 * What the command of one session printed. The stand-in is closed however the session ends.
 * @param api the stand-in the session talks to
 * @param home its home
 * @param environment all the variables it starts with
 */
async function printedBy(api: StandIn, home: string, environment: Record<string, string>): Promise<string> {
  try {
    await claude(home, environment);
    return api.printed().replace(/socket:\[\d+\]/, "socket").trim();
  } finally {
    api.close();
  }
}

/**
 * One headless session of the real `claude`, which must end well.
 * @param home its home, which holds its settings
 * @param environment all the variables it starts with
 */
async function claude(home: string, environment: Record<string, string>): Promise<void> {
  const child = spawn("claude", ["-p", "go", "--model", "sonnet", "--settings", join(home, "settings.json"), "--allowedTools", "Bash"], { cwd: home, env: environment, stdio: "ignore", timeout: 120_000 });
  const code = await new Promise((resolve, reject) => { child.on("error", reject); child.on("close", resolve); });
  assert.equal(code, 0, `claude ended with ${String(code)}`);
}

/** A stand-in that answers the first request with the Bash call and the next with text, and keeps what the command printed. */
async function standIn(): Promise<StandIn> {
  let printed = "";
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => { body += String(chunk); });
    request.on("end", () => {
      const asked = (request.url?.startsWith("/v1/messages?") || request.url === "/v1/messages") ? JSON.parse(body) as MessagesRequest : undefined;
      if (!asked?.stream) { response.writeHead(404).end(); return; }
      const result = toolResult(asked);
      printed ||= result ?? "";
      reply(response, result === undefined ? { type: "tool_use", id: "toolu_1", name: "Bash", input: { command: COMMAND } } : { type: "text", text: "done" });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, printed: () => printed, close: () => { server.closeAllConnections(); server.close(); } };
}

/**
 * The stream of events of one reply that holds `block`.
 * @param response where it is written
 * @param block the content block of the reply
 */
function reply(response: ServerResponse, block: ReplyBlock): void {
  const isTool = block.type === "tool_use";
  const started = isTool ? { ...block, input: {} } : { ...block, text: "" };
  const delta = isTool ? { type: "input_json_delta", partial_json: JSON.stringify(block.input) } : { type: "text_delta", text: block.text };
  const usage = { input_tokens: 1, output_tokens: 1 };
  const events = [
    { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "stand-in", content: [], stop_reason: null, stop_sequence: null, usage } },
    { type: "content_block_start", index: 0, content_block: started },
    { type: "content_block_delta", index: 0, delta },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: isTool ? "tool_use" : "end_turn", stop_sequence: null }, usage },
    { type: "message_stop" },
  ];
  response.writeHead(200, { "content-type": "text/event-stream" });
  response.end(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""));
}

/**
 * The text of the tool result a request carries, or nothing before the command has run.
 * @param request the request's body
 */
function toolResult(request: MessagesRequest): string | undefined {
  const blocks = (request.messages ?? []).flatMap((message) => typeof message.content === "string" ? [] : message.content);
  const content = blocks.find((block) => block.type === "tool_result")?.content;
  return typeof content === "string" || content === undefined ? content : content.map((part) => part.text ?? "").join("");
}
