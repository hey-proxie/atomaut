/**
 * HEY-104, STEP 2: THE BOARD KEEPS THE LIAISON SEAT OF ITS HOST, WITH OR WITHOUT A PROJECT.
 *
 * Each case drives the seat's sweep over `fake-herdr.ts`, which records every call, with a host file on disk that a test changes between sweeps: the seat is read from the host file each time, never cached.
 * `host` is the host file's `tickets.messaging`; `session` is `tickets.herdrSession`.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { RECIPIENT } from "../../messaging/converse.ts";
import { SPOKEN_PERSONA } from "../../messaging/answers/spoken.ts";
import { startRefusal } from "../../mcp/server.ts";
import { MCP_SERVER_NAME, MCP_TOOL_NAMES } from "../../mcp/tool-names.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { boardSeat, createOf, logged, projectBoard, SESSION, startOf, VOICE, writesOf } from "./seat.test.support.ts";
import { ASSISTANT_TOOLS_FIRST, ASSISTANT_WRITES_ASK_FIRST, TERMINAL_LINE_BYTES, isLiaisonAssistant, keepLiaisonSeat, LIAISON_ASSISTANT_BRIEF, liaisonMcpConfig, liaisonTierOf, liaisonPaneEnvironment, liaisonSeatSettled, LIAISON_EVERY_MS, LIAISON_ROSTER, LIAISON_SEAT } from "./seat.ts";
import type { AsyncBody, BriefTools, HostShape, ShippedRoster } from "./seat.types.ts";
import { until } from "../pool-settle/pool-settled-fixture.ts";
const BRIEF = fileURLToPath(new URL("./brief.md", import.meta.url));

/**
 * The order of two strings by their code units, which is the order a plain `sort()` gives them.
 * @param left the first string
 * @param right the second string
 */
const compareCodeUnits = (left: string, right: string): number => {
  if (left === right) return 0;
  return left < right ? -1 : 1;
};

/**
 * Sweep a board whose liaison reads `status` and say what it wrote.
 * @param status the status herdr lists the liaison with
 */
async function writesWhenListed(status: string): Promise<string[]> {
  const board = boardSeat();
  board.status.set(LIAISON_SEAT, status);
  await board.sweep();
  return writesOf(board.calls());
}

/**
 * Sweep a board whose host file has the given shape and say what it wrote.
 * @param shape the host file's shape
 */
async function writesWhenHostIs(shape: HostShape): Promise<string[]> {
  const board = boardSeat({ shape });
  await board.sweep();
  return writesOf(board.calls());
}

/**
 * Sweep a board whose project sets `messaging` and say what it wrote.
 * @param messaging the project's messaging key
 */
async function writesWhenProjectSets(messaging: unknown): Promise<string[]> {
  const board = projectBoard({ messaging });
  await board.sweep();
  return writesOf(board.calls());
}

/**
 * Switch messaging off while the seat reads `status`, and check that the seat is closed, said once, and not started again.
 * @param status the status the seat reads when messaging is switched off
 */
async function assertClosedWhenOff(status: string): Promise<void> {
  const { board, said } = await switchedOffWhile(status);
  assert.deepEqual(writesOf(board.calls()).slice(-1), ["workspace close"], status);
  assert.deepEqual(said, [`liaison: closed workspace w1 (session ${SESSION}, it was ${status}): messaging is off`]);
  board.status.delete(LIAISON_SEAT);
  board.advance(LIAISON_EVERY_MS);
  const before = board.calls().length;
  await board.sweep();
  assert.equal(board.calls().length, before, "off stays off");
}

/**
 * Start the seat, let it read `status`, switch messaging off, and sweep a minute later: what the log said, and the board.
 * @param status the status the seat reads when messaging is switched off
 */
async function switchedOffWhile(status: string) {
  const board = boardSeat();
  await board.sweep();
  board.status.set(LIAISON_SEAT, status);
  board.setHost({ messaging: { provider: "voice", enabled: false } });
  board.advance(LIAISON_EVERY_MS);
  return { board, said: await logged(board.sweep) };
}

/**
 * The `--env` pairs of a `workspace create` call.
 * @param create its argv
 */
const environmentOf = (create: readonly string[]): Record<string, string> => Object.fromEntries(create.flatMap((argument, at) => (create[at - 1] === "--env" ? [[argument.slice(0, argument.indexOf("=")), argument.slice(argument.indexOf("=") + 1)]] : [])));

test("scenario 1: a ticket-only host with messaging on gets a liaison, started in the host's herdr session beside the runs that are there", async () => {
  const board = boardSeat();
  board.status.set("NBF-1", "working");
  const said = await logged(board.sweep);
  const [create, start] = [createOf(board.calls()), startOf(board.calls())];
  assert.deepEqual(create.slice(0, 6), ["--session", SESSION, "workspace", "create", "--label", LIAISON_SEAT]);
  assert.equal(create[create.indexOf("--cwd") + 1], board.folder, "it works in its own folder");
  assert.deepEqual(start.slice(0, 10), ["--session", SESSION, "agent", "start", LIAISON_SEAT, "--kind", "claude", "--pane", "w1:p1", "--"]);
  assert.ok(start.some((argument) => argument.includes(BRIEF)), "its first prompt names the shipped brief by its path");
  assert.ok(board.calls().every((commandArguments) => commandArguments[1] === SESSION), "every call names the host's session, never org");
  assert.deepEqual(said, [`liaison: started in workspace w1 (session ${SESSION})`]);
  assert.deepEqual(board.trusted, [board.folder], "its folder is trusted before Claude starts there");
});

test("scenario 1: a seat that died is closed and started again at the next sweep, a minute later, and each is one log line", async () => {
  const board = boardSeat();
  await logged(board.sweep);
  board.status.set(LIAISON_SEAT, "unknown");
  board.agentless.add(LIAISON_SEAT);
  const before = board.calls().length;
  board.advance(LIAISON_EVERY_MS);
  const said = await logged(board.sweep);
  const after = board.calls().slice(before);
  assert.deepEqual(writesOf(after), ["workspace close", "workspace create", "agent start"]);
  assert.deepEqual(after[0].slice(0, 5), ["--session", SESSION, "workspace", "close", "w1"]);
  assert.deepEqual(said, ["liaison: closed workspace w1 (session board-x, it was unknown): it has no agent", `liaison: started again in workspace w2 (session ${SESSION})`]);
});

test("a seat started again after its first conversation continues that conversation, and one with a style skill has the style note in its folder", async () => {
  const config = temporaryDirectory("seat-config-");
  await withConfigDirectory(config, async () => {
    const board = boardSeat();
    const host = JSON.parse(readFileSync(board.hostFile, "utf8"));
    writeFileSync(board.hostFile, JSON.stringify({ ...host, tickets: { ...host.tickets, liaison: { styleSkill: "human-writing" } } }));
    await logged(board.sweep);
    assert.equal(startOf(board.calls()).includes("--continue"), false, "a first start has nothing to continue");
    assert.match(readFileSync(join(board.folder, "CLAUDE.md"), "utf8"), /`human-writing` skill/);
    const conversations = join(config, "projects", board.folder.replaceAll(/[^a-zA-Z0-9]/g, "-"));
    mkdirSync(conversations, { recursive: true });
    writeFileSync(join(conversations, "first.jsonl"), "{}\n");
    board.status.set(LIAISON_SEAT, "unknown");
    board.agentless.add(LIAISON_SEAT);
    const before = board.calls().length;
    board.advance(LIAISON_EVERY_MS);
    await logged(board.sweep);
    assert.equal(startOf(board.calls().slice(before)).includes("--continue"), true, "the restart continues the last conversation");
  });
});

/**
 * Run `body` with `CLAUDE_CONFIG_DIR` set to `directory`, and put it back after.
 * @param directory the config folder Claude Code is to use
 * @param body what runs with it
 */
async function withConfigDirectory(directory: string, body: AsyncBody): Promise<void> {
  const saved = process.env.CLAUDE_CONFIG_DIR;
  try {
    process.env.CLAUDE_CONFIG_DIR = directory;
    await body();
  } finally {
    restoreConfigDirectory(saved);
  }
}

/**
 * Put `CLAUDE_CONFIG_DIR` back as it was.
 * @param saved its value before, or undefined when it was not set
 */
function restoreConfigDirectory(saved: string | undefined): void {
  if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = saved;
}

test("scenario 1: a sweep that finds the liaison listed makes no write, whatever its status", async () => {
  for (const status of ["idle", "working", "blocked", "done"]) assert.deepEqual(await writesWhenListed(status), [], status);
});

test("scenario 1: a workspace that reads unknown with an agent in it is a seat that is running, and one whose pane is gone is not", async () => {
  const running = boardSeat();
  running.status.set(LIAISON_SEAT, "unknown");
  await running.sweep();
  assert.deepEqual(running.calls(), [], "herdr lists an agent in the workspace");
  const gone = boardSeat();
  gone.status.set(LIAISON_SEAT, "unknown");
  const first = gone.herdr.run;
  gone.herdr.run = (commandArguments: string[]) => {
    if (commandArguments.includes("pane") && commandArguments.includes("read")) throw Object.assign(new Error("herdr exited 1"), { stderr: "pane_not_found" });
    return first(commandArguments);
  };
  await gone.sweep();
  assert.deepEqual(writesOf(gone.calls()).slice(0, 1), ["workspace close"]);
});

test("scenario 1: a listing herdr could not give starts nothing, at the first reading and at the second", async () => {
  const first = boardSeat();
  first.failing.listings = [1];
  const said = await logged(first.sweep);
  assert.deepEqual(first.calls(), []);
  assert.deepEqual(said, ["liaison: not checked: herdr could not be asked, so the seat was neither started nor closed"]);
  const second = boardSeat();
  second.failing.listings = [2];
  const again = await logged(second.sweep);
  assert.deepEqual(second.calls(), []);
  assert.deepEqual(again, ["liaison: not started: herdr's listing could not be confirmed at the moment of the start, so it was left for the next sweep"]);
});

test("scenario 1: a start herdr refuses closes the workspace it opened, and the next sweep tries again", async () => {
  const board = boardSeat();
  const refusing = board.herdr.run;
  let isRefuse = true;
  board.herdr.run = (commandArguments: string[]) => {
    if (isRefuse && commandArguments.includes("agent") && commandArguments.includes("start")) board.herdr.calls.push(commandArguments);
    if (isRefuse && commandArguments.includes("agent") && commandArguments.includes("start")) throw Object.assign(new Error("herdr exited 1"), { stdout: JSON.stringify({ error: { message: "no such kind" } }) });
    return refusing(commandArguments);
  };
  const said = await logged(board.sweep);
  assert.deepEqual(writesOf(board.calls()), ["workspace create", "agent start", "workspace close"]);
  assert.match(said[0], /^liaison: not started: herdr refused to start it \(no such kind\) -- the workspace it opened \(w1\) was closed$/);
  isRefuse = false;
  board.advance(LIAISON_EVERY_MS);
  await board.sweep();
  assert.deepEqual(writesOf(board.calls()).slice(-2), ["workspace create", "agent start"]);
});

test("scenario 1: a dead seat's workspace herdr will not close is not followed by a second workspace under the label", async () => {
  const board = boardSeat();
  board.status.set(LIAISON_SEAT, "unknown");
  board.agentless.add(LIAISON_SEAT);
  board.closing.refusal = "pane is busy";
  const said = await logged(board.sweep);
  assert.deepEqual(writesOf(board.calls()), ["workspace close"]);
  assert.equal(said.length, 1);
  assert.match(said[0], /^liaison: could not close workspace \S+: /);
});

test("scenario 1: sweeps are a minute apart", async () => {
  const board = boardSeat();
  await board.sweep();
  const asked = board.herdr.calls.length;
  board.advance(LIAISON_EVERY_MS - 1);
  await board.sweep();
  assert.equal(board.herdr.calls.length, asked, "a second inside the minute asks herdr nothing");
});

test("scenario 1: a pass that finds a sweep still out begins none, so the seat is not started twice", async () => {
  const held: PromiseWithResolvers<void> = Promise.withResolvers();
  const board = boardSeat({ holding: held.promise });
  keepLiaisonSeat(board.ctx);
  board.advance(LIAISON_EVERY_MS);
  keepLiaisonSeat(board.ctx);
  held.resolve();
  await liaisonSeatSettled(board.ctx);
  assert.deepEqual(writesOf(board.calls()), ["workspace create", "agent start"]);
});

test("scenario 1: the pool's pass starts the seat, beside the pass and not awaited by it", async () => {
  const board = boardSeat();
  const pool = board.restart({ hostFile: board.hostFile, trustDirs: () => {} });
  await pool.tick();
  await until(() => startOf(board.calls()).length > 0, "the start of the seat");
  assert.deepEqual(startOf(board.calls()).slice(0, 5), ["--session", SESSION, "agent", "start", LIAISON_SEAT]);
});

test("scenario 4: with messaging absent, or switched off, no seat is started and nothing is written", async () => {
  for (const shape of [{}, { messaging: { provider: "voice", enabled: false } }]) assert.deepEqual(await writesWhenHostIs(shape), [], JSON.stringify(shape));
});

test("scenario 4: messaging switched off closes the seat the board started, working or not, and nothing starts it again", async () => {
  for (const status of ["idle", "working"]) await assertClosedWhenOff(status);
});

test("scenario 4: turning messaging on again without restarting the board starts the seat", async () => {
  const board = boardSeat({ shape: {} });
  await board.sweep();
  assert.deepEqual(board.calls(), []);
  board.setHost({ messaging: VOICE });
  board.advance(LIAISON_EVERY_MS);
  await board.sweep();
  assert.deepEqual(writesOf(board.calls()), ["workspace create", "agent start"]);
});

test("scenario 4: a messaging key its reader refuses is off, said once", async () => {
  const board = boardSeat({ shape: { messaging: { provider: 7 } } });
  const said = await logged(async () => { await board.sweep(); board.advance(LIAISON_EVERY_MS); await board.sweep(); });
  assert.deepEqual(board.calls(), []);
  assert.equal(said.length, 1);
  assert.match(said[0], /^liaison: messaging is off, because its setting is refused: .*tickets\.messaging/);
});

test("scenario 4: a host file that cannot be read leaves the seat alone", async () => {
  const unreadable = boardSeat();
  writeFileSync(unreadable.hostFile, "{ not json");
  unreadable.status.set(LIAISON_SEAT, "idle");
  await unreadable.sweep();
  assert.deepEqual(unreadable.herdr.calls, []);
});

test("a host with a project has a liaison when its project.json has chat on, and none when it is absent or switched off", async () => {
  assert.deepEqual(await writesWhenProjectSets(VOICE), ["workspace create", "agent start"]);
  assert.deepEqual(await writesWhenProjectSets(undefined), []);
  assert.deepEqual(await writesWhenProjectSets({ ...VOICE, enabled: false }), []);
});

test("switching chat off in a project closes its liaison, and a project file that cannot be read leaves it running", async () => {
  const board = projectBoard({ messaging: VOICE });
  await board.sweep();
  board.status.set(LIAISON_SEAT, "idle");
  const started = board.calls().length;
  writeFileSync(board.projectFile, "{ half writ");
  board.advance(LIAISON_EVERY_MS);
  await board.sweep();
  assert.equal(board.calls().length, started, "a file being written is not chat switched off");
  board.setProject({ messaging: { ...VOICE, enabled: false } });
  board.advance(LIAISON_EVERY_MS);
  await board.sweep();
  assert.deepEqual(writesOf(board.calls()).slice(-1), ["workspace close"]);
});

test("scenario 5: the seat is started with the board's tools: an `atomaut` server for this host, passed with --mcp-config, and --disallowedTools last", async () => {
  const board = boardSeat();
  await board.sweep();
  const mcp = join(board.folder, "mcp.json");
  assert.deepEqual(JSON.parse(readFileSync(mcp, "utf8")), { mcpServers: { atomaut: { command: "atomaut", args: ["mcp"], env: { ATOMAUT_HOST: board.hostFile } } } });
  assert.equal(MCP_SERVER_NAME, "atomaut");
  const start = startOf(board.calls());
  const tail = start.slice(start.indexOf("--") + 1);
  assert.equal(tail[tail.indexOf("--mcp-config") + 1], mcp);
  assert.ok(tail.indexOf("--mcp-config") > 0 && tail.indexOf("--mcp-config") < tail.indexOf("--model"), "the prompt, then --mcp-config, then the seat's flags");
  assert.deepEqual(tail.slice(-2), ["--disallowedTools", "AskUserQuestion"]);
  assert.deepEqual(tail.slice(tail.indexOf("--model"), tail.indexOf("--model") + 4), ["--model", "sonnet", "--effort", "medium"], "the seat's defaults: the shipped roster sets no model");
});

test("scenario 5: the mcp.json is written again at each start, naming the host file in force", async () => {
  const board = boardSeat();
  await board.sweep();
  mkdirSync(board.folder, { recursive: true });
  writeFileSync(join(board.folder, "mcp.json"), "stale");
  board.status.set(LIAISON_SEAT, "unknown");
  board.agentless.add(LIAISON_SEAT);
  board.advance(LIAISON_EVERY_MS);
  await board.sweep();
  const written: unknown = JSON.parse(readFileSync(join(board.folder, "mcp.json"), "utf8"));
  assert.deepEqual(written, liaisonMcpConfig(board.hostFile));
});

test("scenario 5: the pane carries the host file and no ticket variable, so `atomaut mcp` starts there; it works outside every ticket worktree", async () => {
  const board = boardSeat();
  await board.sweep();
  const create = createOf(board.calls());
  const environment = environmentOf(create);
  assert.equal(environment.ATOMAUT_HOST, board.hostFile);
  assert.equal(environment.ATOMAUT_TICKET, undefined);
  assert.equal(environment.ATOMAUT_TICKET_HOST, undefined);
  assert.equal(environment.DBUS_SESSION_BUS_ADDRESS, "disabled:", "what the liaison starts stays in its scope (HEY-294)");
  assert.equal(startRefusal(environment), null);
  const cwd = create[create.indexOf("--cwd") + 1];
  assert.ok(!cwd.startsWith(`${board.settings.worktreeRoot}/`) && !cwd.startsWith(join(board.settings.stateDir, "tickets")), `${cwd} is not under a ticket's worktree`);
  assert.deepEqual(liaisonPaneEnvironment("/h/host.json", { GH_CONFIG_DIR: "/gh" }), { ATOMAUT_HOST: "/h/host.json", GH_CONFIG_DIR: "/gh" }, "the board's GitHub account goes with it, which `chairman:reply` asks for");
  assert.deepEqual(liaisonPaneEnvironment("/h/host.json", {}), { ATOMAUT_HOST: "/h/host.json" });
});

/** The backticked names that begin each bullet of the brief's read list, and those in its list of the tools that change something. */
function briefTools(): BriefTools {
  const text = readFileSync(BRIEF, "utf8");
  const reads = text.matchAll(/^- `([a-z_]+)`:/gm).map((match) => match[1]).toArray();
  const sentence = /The tools that change something are (.*?)\. When you are not sure/s.exec(text)?.[1] ?? "";
  return { reads, changes: sentence.matchAll(/`([a-z_]+)`/g).map((match) => match[1]).toArray() };
}

test("scenario 5: the brief names every tool of the board's server exactly once, by its name in tool-names.ts, as one that reads or one that changes", () => {
  const { reads, changes } = briefTools();
  assert.deepEqual([...reads, ...changes].toSorted(compareCodeUnits), [...MCP_TOOL_NAMES].toSorted(compareCodeUnits));
  for (const name of ["board_status", "needs_attention", "board_log", "ticket", "pr"]) assert.ok(reads.includes(name), `${name} is a read the liaison answers from`);
});

test("scenario 5: the brief quotes the spoken persona word for word, and says what to do before an action and when stopped", () => {
  const text = readFileSync(BRIEF, "utf8");
  assert.ok(text.includes(SPOKEN_PERSONA.join("\n")), "the persona is the constant's, not a copy that drifts");
  assert.match(text, /Before you call any tool that changes something, say back in a reply what you will do/);
  assert.match(text, /Act only on the person's yes in a later message/);
  assert.match(text, /atomaut chairman:reply --to <ref>/);
  assert.match(text, /Put what you read from the board after a line that starts `My read:`/);
  assert.match(text, /do not resume it unless the next message asks you to/);
});

test("the seat is the recipient the converse queue addresses, and the shipped roster names it a persistent seat with a brief that exists", () => {
  assert.equal(LIAISON_SEAT, RECIPIENT);
  const roster = JSON.parse(readFileSync(LIAISON_ROSTER, "utf8")) as ShippedRoster;
  assert.deepEqual(roster.live.map(({ name, persistent }) => [name, persistent]), [[LIAISON_SEAT, true]]);
  assert.equal(existsSync(join(LIAISON_ROSTER, "..", roster.live[0].brief ?? "")), true);
});

test("tickets.liaison names the seat's model and effort, and a value that is not a plain word is ignored", async () => {
  const board = boardSeat();
  const host = JSON.parse(readFileSync(board.hostFile, "utf8"));
  writeFileSync(board.hostFile, JSON.stringify({ ...host, tickets: { ...host.tickets, liaison: { model: "haiku", effort: "low" } } }));
  await board.sweep();
  const start = startOf(board.calls());
  const tail = start.slice(start.indexOf("--") + 1);
  assert.deepEqual(tail.slice(tail.indexOf("--model"), tail.indexOf("--model") + 4), ["--model", "haiku", "--effort", "low"]);
  assert.deepEqual(liaisonTierOf({ tickets: { liaison: { model: "haiku --dangerously-load", effort: 3 } } }), {});
  assert.deepEqual(liaisonTierOf(null), {});
});

test("tickets.liaison.assistant starts the seat with --chrome before its own flags, and tells it to read the assistant brief and load its common tools before its first reply", async () => {
  const board = boardSeat();
  const host = JSON.parse(readFileSync(board.hostFile, "utf8"));
  writeFileSync(board.hostFile, JSON.stringify({ ...host, tickets: { ...host.tickets, liaison: { assistant: true } } }));
  await board.sweep();
  const start = startOf(board.calls());
  const tail = start.slice(start.indexOf("--") + 1);
  assert.equal(tail.indexOf("--chrome") > tail.indexOf("--mcp-config"), true);
  assert.equal(tail.indexOf("--chrome") < tail.indexOf("--model"), true);
  assert.match(tail[0], /Then read `[^`]*assistant\.md`/);
  assert.match(tail[0], /its step before your first reply, hold from your first message\.$/, "the seat is started told its brief's first step holds from the start");
  assert.ok(readFileSync(LIAISON_ASSISTANT_BRIEF, "utf8").includes(`\n${ASSISTANT_TOOLS_FIRST}\n`), "the brief says to load its common tools before its first reply, word for word");
  assert.match(ASSISTANT_TOOLS_FIRST, /^Before your first reply, load in one ToolSearch call .*Linear issues .*Slack channels, threads and search, and the Claude in Chrome tools/);
  assert.equal(existsSync(LIAISON_ASSISTANT_BRIEF), true);
});

test("without tickets.liaison.assistant, or with it anything but true, the seat has no --chrome and no assistant brief", async () => {
  const board = boardSeat();
  await board.sweep();
  const tail = startOf(board.calls()).slice(1);
  assert.equal(tail.includes("--chrome"), false);
  assert.doesNotMatch(tail.join(" "), /assistant\.md/);
  assert.doesNotMatch(tail.join(" "), /ToolSearch/, "a board-only seat is not told to load the assistant's tools");
  assert.equal(isLiaisonAssistant({ tickets: { liaison: { assistant: "yes" } } }), false);
  assert.equal(isLiaisonAssistant(null), false);
});

test("an assistant seat is started told that a write the person asked for is their yes, to ask only for writes it proposes, to answer a spoken message in one written line, and that push, merge and secrets stay barred; a board-only seat is not", async () => {
  const assistant = boardSeat();
  const host = JSON.parse(readFileSync(assistant.hostFile, "utf8"));
  writeFileSync(assistant.hostFile, JSON.stringify({ ...host, tickets: { ...host.tickets, liaison: { assistant: true } } }));
  await assistant.sweep();
  const prompt = startOf(assistant.calls()).slice(startOf(assistant.calls()).indexOf("--") + 1)[0];
  assert.match(prompt, /Its write rule, and its step before your first reply, hold from your first message\./, prompt);
  const rule = readFileSync(LIAISON_ASSISTANT_BRIEF, "utf8");
  assert.match(ASSISTANT_WRITES_ASK_FIRST, /A write the person asked for .* is already their yes: do it, then say in one line what you did\./);
  assert.match(ASSISTANT_WRITES_ASK_FIRST, /Ask first, saying exactly what you will do and where, only for a write they did not ask for/);
  assert.match(ASSISTANT_WRITES_ASK_FIRST, /your written answer after the spoken reply is one short line/);
  assert.match(rule, /read out a message to someone else before sending it, unless they gave you its words/);
  assert.match(rule, /once they have said what to do with one item and you have done it, open the next and tell them about it, without asking whether to/);
  assert.match(ASSISTANT_WRITES_ASK_FIRST, /Telling them about an item is not doing it: then wait for their call, however long they take, and never move on by yourself\./, "an item read out is not done (2026-12-17: it moved on in silence after reading one out)");
  assert.match(ASSISTANT_WRITES_ASK_FIRST, /Never push, merge or reveal a secret\.$/);
  assert.doesNotMatch(ASSISTANT_WRITES_ASK_FIRST, /next message says yes to it; anything else, or silence, means no/, "the request is not read back for a second yes");
  const boardOnly = boardSeat();
  await boardOnly.sweep();
  assert.equal(startOf(boardOnly.calls()).join(" ").includes(ASSISTANT_WRITES_ASK_FIRST), false);
});

test("an assistant seat's whole start command fits on one terminal line, so herdr can type it into the pane's shell", async () => {
  const assistant = boardSeat();
  const host = JSON.parse(readFileSync(assistant.hostFile, "utf8"));
  writeFileSync(assistant.hostFile, JSON.stringify({ ...host, tickets: { ...host.tickets, liaison: { assistant: true } } }));
  await assistant.sweep();
  const start = startOf(assistant.calls());
  const line = ["claude", ...start.slice(start.indexOf("--") + 1)].map((argument) => `'${argument.replaceAll("'", String.raw`'\''`)}'`).join(" ");
  assert.ok(Buffer.byteLength(line) < TERMINAL_LINE_BYTES, `${Buffer.byteLength(line)} bytes`);
});

test("an assistant seat that is started is pointed at a brief beside its own that says to wait for the person's call before the next item", async () => {
  const assistant = boardSeat();
  const host = JSON.parse(readFileSync(assistant.hostFile, "utf8"));
  writeFileSync(assistant.hostFile, JSON.stringify({ ...host, tickets: { ...host.tickets, liaison: { assistant: true } } }));
  await assistant.sweep();
  const prompt = startOf(assistant.calls()).slice(startOf(assistant.calls()).indexOf("--") + 1)[0];
  const ownBrief = /read your brief, `([^`]+)`/.exec(prompt)?.[1] ?? "";
  const named = /Then read `([^`]+)` beside it/.exec(prompt)?.[1] ?? "";
  const read = readFileSync(join(dirname(ownBrief), named), "utf8");
  assert.match(read, /Telling them about an item is not doing it: then wait for their call, however long they take, and never move on by yourself\./);
  assert.doesNotMatch(read, /once one item is done, open the next, start on it/, "the rule that let it move on after reading an item out is gone");
});

test("an assistant seat that is started is pointed at a brief that says to edit its own comment rather than post another", async () => {
  const assistant = boardSeat();
  const host = JSON.parse(readFileSync(assistant.hostFile, "utf8"));
  writeFileSync(assistant.hostFile, JSON.stringify({ ...host, tickets: { ...host.tickets, liaison: { assistant: true } } }));
  await assistant.sweep();
  const prompt = startOf(assistant.calls()).slice(startOf(assistant.calls()).indexOf("--") + 1)[0];
  const ownBrief = /read your brief, `([^`]+)`/.exec(prompt)?.[1] ?? "";
  const named = /Then read `([^`]+)` beside it/.exec(prompt)?.[1] ?? "";
  const read = readFileSync(join(dirname(ownBrief), named), "utf8");
  assert.match(read, /edit that comment or message rather than posting another/, "seen 2026-12-17: three comments on one ticket where the person wanted the first one edited");
  assert.match(read, /Post a new one only when the person asks for a new one, or when something has happened since/);
});

test("the assistant brief quotes the start prompt's write rule word for word, so the two cannot drift apart: a requested write is the yes, the list is kept going, and a spoken message gets one written line", () => {
  const brief = readFileSync(LIAISON_ASSISTANT_BRIEF, "utf8");
  assert.ok(brief.includes(`\n${ASSISTANT_WRITES_ASK_FIRST}\n`), "the rule is the constant's, on a line of its own, not a copy that drifts");
  assert.doesNotMatch(brief, /next message says yes to it|Do not read it back and wait/, "no second rule beside it asks for a yes the request already gave");
});

test("HEY-487: the liaison's pane gets its memory folder and the preload", async () => {
  const board = boardSeat();
  const base = temporaryDirectory("liaison-memory-");
  Object.assign(board.ctx, { runTmpBase: temporaryDirectory("liaison-tmp-"), memory: { base, preload: "/state/preloads/memory-folder-1.cjs" } });
  await logged(board.sweep);
  const environment = environmentOf(createOf(board.calls()));
  assert.equal(environment.ATOMAUT_MEMORY_FOLDER, join(base, `run-t-${LIAISON_SEAT}`));
  assert.match(environment.NODE_OPTIONS ?? "", /--require=\/state\/preloads\/memory-folder-1\.cjs/);
});
